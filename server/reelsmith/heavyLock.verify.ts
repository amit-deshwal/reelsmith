// One heavy job at a time on this Mac: separate processes take turns, work inside a holder joins it, the app's export never
// waits, and a killed holder frees the lock.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (process.platform !== 'darwin') {
  console.log('heavyLock.verify: skipped (the lock is macOS only)');
  process.exit(0);
}
const root = mkdtempSync(join(tmpdir(), 'rs-heavy-lock-'));
process.env.REELSMITH_LOCK_DIR = root;
delete process.env.REELSMITH_HEAVY_HELD; // set when a test runner started this suite
const { holdHeavyLock, tryLock, withHeavyLock } = await import('./heavyLock.mjs');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const url = JSON.stringify(new URL('./heavyLock.mjs', import.meta.url).href);
const job = (code: string) => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `const m = await import(${url}); ${code}`], { stdio: ['ignore', 'pipe', 'inherit'], env: process.env });
  let out = '';
  child.stdout.on('data', (c: Buffer) => { out += c.toString(); });
  return { child, out: () => out, ended: new Promise<void>((r) => child.once('close', () => r())) };
};
const says = async (j: ReturnType<typeof job>, text: string) => { for (const end = Date.now() + 10_000; !j.out().includes(text);) { assert.ok(Date.now() < end, `never said ${text}`); await wait(25); } };

try {
  // a command-line job holds it for its lifetime; its children join it
  const first = job(`await m.holdHeavyLock('first'); console.log('has it', process.env[m.HELD_ENV]); setTimeout(() => {}, 60000);`);
  await says(first, 'has it 1');
  assert.match(readFileSync(join(root, 'heavy.lock'), 'utf8'), /^first \(pid \d+\)$/);

  // a second one waits and says for whom; an export runs regardless; a given-up wait never runs
  const second = job(`await m.holdHeavyLock('second'); console.log('second runs');`);
  await says(second, 'waiting for another heavy job to finish: first (pid');
  assert.equal(await withHeavyLock('an export', async () => 'exported', { wait: false }), 'exported');
  const stop = new AbortController();
  let ran = false;
  const late = withHeavyLock('late', async () => { ran = true; }, { signal: stop.signal });
  stop.abort();
  await assert.rejects(late, /given up/);
  assert.equal(ran, false);
  assert.ok(!second.out().includes('second runs'));

  // killed outright: free at once
  first.child.kill('SIGKILL');
  await second.ended;
  assert.match(second.out(), /second runs/);

  // in one process: work inside a holder joins it, work beside it takes turns
  const log: string[] = [];
  const one = (n: string) => withHeavyLock(n, async () => {
    log.push(`${n} start`);
    await withHeavyLock('inner', () => wait(50));
    log.push(`${n} end`);
  });
  await Promise.all([one('a'), one('b')]);
  assert.deepEqual(log.map((l) => l.split(' ')[1]), ['start', 'end', 'start', 'end']);

  // an export that found it free holds it, and a failure lets go
  await withHeavyLock('an export', async () => assert.equal(tryLock('heavy'), null), { wait: false });
  await assert.rejects(withHeavyLock('bad', async () => { throw new Error('broke'); }), /broke/);
  await holdHeavyLock('this');
  assert.equal(await withHeavyLock('joined', async () => 1), 1);
} finally { rmSync(root, { recursive: true, force: true }); }
console.log('heavyLock.verify: ok');
