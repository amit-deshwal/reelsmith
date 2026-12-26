// One heavy job at a time on this machine: a test run, a headless render or a local model. On 2026-12-22 five agents ran
// theirs side by side on a 24 GB Mac: load 23, up to 29 GB of swap. A rule in their instructions did not hold; this does.
//
// The lock is the kernel's (macOS open with O_EXLOCK) on ~/.reelsmith/locks/heavy.lock, so it is free as soon as its holder
// is gone, however it ended. Elsewhere there is no lock. Work started inside a holder joins it: in the same async call
// chain, in a process that holds it for its lifetime (holdHeavyLock), and in that process's children (HELD_ENV).
//
// Plain .mjs: the test runners in scripts/ load it without tsx.
import { AsyncLocalStorage } from 'node:async_hooks';
import { closeSync, constants, ftruncateSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const HELD_ENV = 'REELSMITH_HEAVY_HELD';
const POLL_MS = 500;
const SAY_EVERY_MS = 30_000;
const O_EXLOCK = 0x20; // macOS: not in node's constants
const lockFile = (name) => join(process.env.REELSMITH_LOCK_DIR || join(homedir(), '.reelsmith', 'locks'), `${name}.lock`);
const holding = new AsyncLocalStorage();

export const givenUp = () => new DOMException('the request was given up', 'AbortError');
const pause = (ms, signal) => new Promise((resolve) => {
  const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
  const timer = setTimeout(done, ms);
  signal?.addEventListener('abort', done, { once: true });
});

/** The lock's open file, or null while someone else has it. macOS only. */
export function tryLock(name) {
  mkdirSync(join(lockFile(name), '..'), { recursive: true });
  try { return openSync(lockFile(name), constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | O_EXLOCK, 0o600); } catch (e) {
    if (e.code === 'EAGAIN') return null;
    throw e;
  }
}

/** Waits for the lock; undefined where there is none (not macOS). `onWait` is called while waiting, at once and then every 30 s. */
export async function waitForLock(name, { signal, onWait } = {}) {
  if (signal?.aborted) throw givenUp();
  if (process.platform !== 'darwin') return undefined;
  let said = -Infinity;
  for (;;) {
    const fd = tryLock(name);
    if (fd !== null) return fd;
    if (onWait && Date.now() - said >= SAY_EVERY_MS) { said = Date.now(); onWait(); }
    await pause(POLL_MS, signal);
    if (signal?.aborted) throw givenUp();
  }
}

function signLock(fd, what) {
  try { ftruncateSync(fd, 0); writeSync(fd, `${what} (pid ${process.pid})`, 0); } catch { /* only a note for whoever waits */ }
}
const holder = () => { try { return readFileSync(lockFile('heavy'), 'utf8') || 'another job'; } catch { return 'another job'; } };
const joined = () => process.env[HELD_ENV] === '1' || holding.getStore() === true;

/**
 * Runs `work` as the machine's one heavy job. With `wait: false` it never waits: it takes the lock if it is free (so others
 * wait for it) and runs regardless. That is for work the user is watching, like the app's export.
 */
export async function withHeavyLock(what, work, { signal, wait = true } = {}) {
  if (joined()) return work();
  const fd = wait ? await waitForLock('heavy', { signal }) : (process.platform === 'darwin' ? tryLock('heavy') : undefined);
  if (typeof fd !== 'number') return work();
  signLock(fd, what);
  try { return await holding.run(true, work); } finally { closeSync(fd); }
}

/** For a command-line job: waits its turn, saying so, then holds the lock until this process ends. */
export async function holdHeavyLock(what) {
  if (joined()) return;
  const fd = await waitForLock('heavy', { onWait: () => console.log(`waiting for another heavy job to finish: ${holder()}`) });
  if (fd !== undefined) signLock(fd, what);
  process.env[HELD_ENV] = '1';
}
