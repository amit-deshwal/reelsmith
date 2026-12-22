// The local Python models (the song model, the voice model, Demucs) hold up to 12 GB each. On 2026-12-22 three of them ran
// at once from three processes on a 24 GB Mac, which went 29 GB into swap. So a model runs under a lock shared by every
// Reelsmith process of this user (dev servers, the desktop app, the headless runner, the tests), one at a time.
//
// On macOS the lock is the kernel's own (open with O_EXLOCK) on a file under ~/.reelsmith/locks, and the model process
// is handed the open file too: the lock is free only when the server let go AND the model is gone, however either ended,
// so there is no stale lock to clean up. Elsewhere the queue covers this process only.
//
// A model process ends with its server (orphanGuard, its whole process group) and when the request it runs for is given up.
import { spawn } from 'node:child_process';
import { closeSync, constants, mkdirSync, openSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { killWithOwner } from './orphanGuard.ts';

/** `big`: the song model and the voice model; `split`: Demucs on one clip, much smaller, not held up by those. */
export type ModelLock = 'big' | 'split';

const POLL_MS = 500;
const O_EXLOCK = 0x20; // macOS: not in node's constants
const lockDir = () => process.env.REELSMITH_LOCK_DIR || join(homedir(), '.reelsmith', 'locks');

const givenUp = () => new DOMException('the request was given up', 'AbortError');
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
  const timer = setTimeout(done, ms);
  signal?.addEventListener('abort', done, { once: true });
});

/** The lock's open file, or null while another process has it. */
function tryLock(name: ModelLock): number | null {
  mkdirSync(lockDir(), { recursive: true });
  try { return openSync(join(lockDir(), `${name}.lock`), constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | O_EXLOCK, 0o600); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EAGAIN') return null;
    throw e;
  }
}

const queues = new Map<ModelLock, Promise<unknown>>();

/** Runs `work` when no other model of this kind runs; `fd` is for `runModel`, so the lock lasts as long as the model does. */
export function withModelLock<T>(name: ModelLock, work: (fd: number | undefined) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const turn = async () => {
    let fd: number | null | undefined;
    if (process.platform === 'darwin') {
      while (!signal?.aborted && (fd = tryLock(name)) === null) await pause(POLL_MS, signal);
    }
    try {
      if (signal?.aborted) throw givenUp();
      return await work(fd ?? undefined);
    } finally { if (typeof fd === 'number') closeSync(fd); }
  };
  const next = (queues.get(name) ?? Promise.resolve()).then(turn, turn);
  queues.set(name, next.catch(() => undefined));
  return next;
}

export interface ModelRun { env?: NodeJS.ProcessEnv; cwd?: string; input?: string; timeoutMs: number; signal?: AbortSignal; fd?: number }

/** One model process: its output, or an error with the end of what it said. Ended (with its own children) on a timeout, when given up, or with this process. */
export function runModel(cmd: string, args: readonly string[], o: ModelRun): Promise<string> {
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) { reject(givenUp()); return; }
    const group = process.platform !== 'win32';
    const child = spawn(cmd, args, { env: o.env ?? process.env, cwd: o.cwd, detached: group, stdio: ['pipe', 'pipe', 'pipe', ...(o.fd === undefined ? [] : [o.fd])] });
    killWithOwner(child.pid, process.pid, group);
    let out = '', err = '', why: Error | undefined;
    const kill = () => { try { if (group && child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* already gone */ } };
    const stop = (e: Error) => { why ??= e; kill(); };
    const abort = () => stop(givenUp());
    const timer = setTimeout(() => stop(new Error(`${basename(cmd)} took over ${Math.round(o.timeoutMs / 1000)} s`)), o.timeoutMs);
    process.once('exit', kill);
    o.signal?.addEventListener('abort', abort, { once: true });
    child.stdout!.on('data', (c: Buffer) => { out += c.toString(); });
    child.stderr!.on('data', (c: Buffer) => { err = (err + c.toString()).slice(-20_000); });
    child.stdin!.on('error', () => { /* it ended before reading */ });
    child.stdin!.end(o.input ?? '');
    child.once('error', (e) => { why ??= e; });
    child.once('close', (code) => {
      clearTimeout(timer);
      process.off('exit', kill);
      o.signal?.removeEventListener('abort', abort);
      if (why) reject(why);
      else if (code === 0) resolve(out);
      else reject(new Error(`${basename(cmd)} failed: ${(err.trim() || `exit ${code}`).split('\n').filter((l) => !/warn/i.test(l)).slice(-3).join(' ')}`));
    });
  });
}
