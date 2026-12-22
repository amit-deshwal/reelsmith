// The Python models never run two at a time, from however many servers, and never outlive what they run for. The "model"
// here is a shell script that notes when it starts and ends; the servers are separate node processes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from '../media-binaries.ts';

if (process.platform !== 'darwin') {
  console.log('modelRun.verify: skipped (the lock across processes is macOS only)');
  process.exit(0);
}
const root = mkdtempSync(join(tmpdir(), 'rs-model-run-'));
process.env.REELSMITH_LOCK_DIR = join(root, 'locks');
const { runModel, withModelLock } = await import('./modelRun.ts');
const { analyzeSongStructure, cachedStructure, songModelDirs, structureCacheFile, warmSongStructure } = await import('./songStructure.ts');
const { execFileSync } = await import('node:child_process');

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (what: string, ok: () => boolean, ms = 15_000) => { for (const end = Date.now() + ms; !ok();) { assert.ok(Date.now() < end, `timed out: ${what}`); await wait(50); } };
const script = (path: string, text: string) => { writeFileSync(path, `#!/bin/sh\n${text}\n`); chmodSync(path, 0o755); return path; };
/** a server of its own: runs `code` with the module folder's imports */
const server = (code: string) => {
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'], env: process.env });
  let out = '';
  child.stdout.on('data', (c: Buffer) => { out += c.toString(); });
  return { child, out: () => out, ended: new Promise<void>((r) => child.once('close', () => r())) };
};
const mod = (f: string) => JSON.stringify(new URL(f, import.meta.url).href);

try {
  // three servers and this process, five runs: never two at once
  const log = join(root, 'log');
  const model = script(join(root, 'model'), `echo start >> '${log}'; sleep 0.4; echo end >> '${log}'; cat; echo done`);
  const one = `const m = await import(${mod('./modelRun.ts')}); await m.withModelLock('big', (fd) => m.runModel(${JSON.stringify(model)}, [], { timeoutMs: 20000, fd }));`;
  const others = [server(one), server(one), server(one)];
  const mine = await Promise.all([1, 2].map((n) => withModelLock('big', (fd) => runModel(model, [], { timeoutMs: 20_000, fd, input: `said ${n}\n` }))));
  assert.deepEqual(mine, ['said 1\ndone\n', 'said 2\ndone\n']);
  await Promise.all(others.map((o) => o.ended));
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), Array.from({ length: 5 }, () => ['start', 'end']).flat());

  // a server killed outright: its model (and the model's own worker) end, and only then is the lock free
  const pids = join(root, 'pids');
  const long = script(join(root, 'long'), `sleep 60 & echo $$ $! > '${pids}'; wait`);
  const holder = server(`const m = await import(${mod('./modelRun.ts')}); await m.withModelLock('big', (fd) => m.runModel(${JSON.stringify(long)}, [], { timeoutMs: 60000, fd }));`);
  await until('the model to start', () => existsSync(pids) && readFileSync(pids, 'utf8').trim().split(' ').length === 2);
  const [parent, worker] = readFileSync(pids, 'utf8').trim().split(' ').map(Number) as [number, number];
  holder.child.kill('SIGKILL');
  await holder.ended;
  let modelWasAlive: boolean | undefined;
  await withModelLock('big', async () => { modelWasAlive = alive(parent); });
  assert.equal(modelWasAlive, false, 'the lock is not free while the dead server\'s model still runs');
  await until('the worker to end', () => !alive(worker));

  // given up: while running, its processes end at once; while waiting for the lock, it never starts
  rmSync(pids);
  const stop = new AbortController();
  const running = withModelLock('big', (fd) => runModel(long, [], { timeoutMs: 60_000, fd, signal: stop.signal }), stop.signal);
  await until('the model to start', () => existsSync(pids) && readFileSync(pids, 'utf8').trim().split(' ').length === 2);
  const [p2, w2] = readFileSync(pids, 'utf8').trim().split(' ').map(Number) as [number, number];
  let started = false;
  const late = new AbortController();
  const waiting = withModelLock('big', async () => { started = true; }, late.signal);
  late.abort(); stop.abort();
  await assert.rejects(running, /given up/);
  await assert.rejects(waiting, /given up/);
  assert.equal(started, false);
  await until('both processes to end', () => !alive(p2) && !alive(w2), 3000);

  // a run past its time, and one that fails, say so and free the lock
  await assert.rejects(withModelLock('big', (fd) => runModel(long, [], { timeoutMs: 200, fd })), /took over/);
  await assert.rejects(withModelLock('big', (fd) => runModel(script(join(root, 'bad'), 'echo "no such song" >&2; exit 3'), [], { timeoutMs: 5000, fd })), /no such song/);
  await assert.rejects(runModel(join(root, 'missing'), [], { timeoutMs: 5000 }), /ENOENT/);

  // ---- songs: a fake song model (counts its runs) in its own folder ----
  const d = songModelDirs(join(root, 'structure'));
  mkdirSync(join(d.venv, 'bin'), { recursive: true });
  writeFileSync(join(d.root, 'installed.json'), '{}');
  const runs = join(root, 'runs');
  const count = () => (existsSync(runs) ? readFileSync(runs, 'utf8').trim().split('\n').length : 0);
  // args: -m allin1_infer.cli <wav> -o <out> …
  const fake = (body: string) => script(d.python, `echo run >> '${runs}'; mkdir -p "$5"; ${body}`);
  const answer = (segments: unknown[]) => `sleep 0.5; echo '${JSON.stringify({ bpm: 120, beats: [0.5, 1], downbeats: [0.5], segments })}' > "$5/song.json"`;
  const song = (name: string, hz: number) => { const f = join(root, name); execFileSync(ffmpegBin(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=1`, f]); return f; };
  const a = song('a.wav', 440), copy = join(root, 'copy.wav'), b = song('b.wav', 500), c = song('c.wav', 600), e = song('e.wav', 700);
  writeFileSync(copy, readFileSync(a));

  // the same song from two other servers and twice here, under two names: analysed once
  fake(answer([{ start: 0, end: 30, label: 'intro' }]));
  const ask = `const m = await import(${mod('./songStructure.ts')}); const s = await m.analyzeSongStructure(${JSON.stringify(copy)}, m.songModelDirs(${JSON.stringify(d.root)})); console.log(s?.segments[0]?.label);`;
  const two = [server(ask), server(ask)];
  const here = await Promise.all([analyzeSongStructure(a, d), analyzeSongStructure(copy, d)]);
  await Promise.all(two.map((s) => s.ended));
  assert.deepEqual(here.map((s) => s?.segments[0]?.label), ['intro', 'intro']);
  for (const s of two) assert.match(s.out(), /^intro$/m);
  assert.equal(count(), 1, 'one analysis for four askers in three processes');
  assert.ok(!readdirSync(d.cache).some((f) => f.endsWith('.tmp')));

  // no sections in it: remembered, not run again for every stage 1
  fake(answer([]));
  assert.equal(await analyzeSongStructure(b, d), null);
  assert.equal(await analyzeSongStructure(b, d), null);
  assert.equal(count(), 2);
  // it failed: not tried again straight away
  fake('exit 1');
  const quiet = console.warn; console.warn = () => {};
  assert.equal(await analyzeSongStructure(c, d), null);
  warmSongStructure(c, d);
  assert.equal(await analyzeSongStructure(c, d), null);
  console.warn = quiet;
  assert.equal(count(), 3);

  // every asker gave up: the analysis ends; one that is also warming up goes on
  fake(`echo $$ > '${pids}'; sleep 60`);
  rmSync(pids);
  const [x, y] = [new AbortController(), new AbortController()];
  const both = [analyzeSongStructure(e, d, x.signal), analyzeSongStructure(e, d, y.signal)];
  await until('the song model to start', () => existsSync(pids) && readFileSync(pids, 'utf8').trim() !== '');
  const songPid = Number(readFileSync(pids, 'utf8'));
  x.abort(); await wait(200);
  assert.ok(alive(songPid), 'one asker is still waiting');
  y.abort();
  assert.deepEqual(await Promise.all(both), [null, null]);
  await until('the song model to end', () => !alive(songPid), 3000);
  fake(answer([{ start: 0, end: 30, label: 'verse' }]));
  const z = new AbortController();
  const asked = analyzeSongStructure(e, d, z.signal);
  warmSongStructure(e, d);
  z.abort();
  assert.equal((await asked)?.segments[0]?.label, 'verse', 'giving up is not a failure: it can be asked for again');
  assert.ok(existsSync(structureCacheFile(e, d)) && cachedStructure(e, d));
} finally { rmSync(root, { recursive: true, force: true }); }
console.log('modelRun.verify: ok');
