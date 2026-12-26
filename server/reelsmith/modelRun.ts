// The local Python models (the song model, the voice model, Demucs) hold up to 12 GB each. On 2026-12-22 three of them ran
// at once from three processes on a 24 GB Mac, which went 29 GB into swap. So a model runs under a lock shared by every
// Reelsmith process of this user (dev servers, the desktop app, the headless runner, the tests), one at a time.
//
// On macOS the lock is the kernel's own (open with O_EXLOCK) on a file under ~/.reelsmith/locks, and the model process
// is handed the open file too: the lock is free only when the server let go AND the model is gone, however either ended,
// so there is no stale lock to clean up. Elsewhere the queue covers this process only.
//
// A model process ends with its server (orphanGuard, its whole process group) and when the request it runs for is given up.
//
// All models share the one lock (the voice model and Demucs or the object finder used to overlap), and a model is a heavy
// job like a test run or a headless render, so it waits for those too (heavyLock.mjs). The heavy lock is always taken
// first: suites of one test run share it and still take turns here.
import { spawn } from 'node:child_process';
import { closeSync } from 'node:fs';
import { basename } from 'node:path';
import { givenUp, waitForLock, withHeavyLock } from './heavyLock.mjs';
import { killWithOwner } from './orphanGuard.ts';

let queue: Promise<unknown> = Promise.resolve();

/** Runs `work` when no other model runs; `fd` is for `runModel`, so the lock lasts as long as the model does. */
export function withModelLock<T>(work: (fd: number | undefined) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const turn = () => withHeavyLock('a local model', async () => {
    const fd = await waitForLock('model', { signal });
    try { return await work(fd); } finally { if (fd !== undefined) closeSync(fd); }
  }, { signal });
  const next = queue.then(turn, turn);
  queue = next.catch(() => undefined);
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
