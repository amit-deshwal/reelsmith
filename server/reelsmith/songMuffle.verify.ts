import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from '../media-binaries.ts';
import { muffle, muffledSong } from './songMuffle.ts';

const RATE = 48_000;
const rms = (x: ArrayLike<number>, from: number, to: number) => { let s = 0; for (let i = Math.round(from * RATE) * 2; i < Math.round(to * RATE) * 2; i++) s += x[i]! ** 2; return Math.sqrt(s / ((to - from) * RATE * 2)); };
const tone = (hz: number) => Int16Array.from({ length: 4 * RATE * 2 }, (_, i) => Math.round(9000 * Math.sin((2 * Math.PI * hz * Math.floor(i / 2)) / RATE)));

// a high tone goes under, a bass tone stays, and outside the stretch nothing changes
for (const [hz, keeps] of [[4000, false], [80, true]] as const) {
  const before = tone(hz), x = tone(hz);
  muffle(x, 1, 2);
  for (const [from, to] of [[0, 1], [2, 4]] as const) for (let i = from * RATE * 2; i < to * RATE * 2; i++) if (x[i] !== before[i]) assert.fail(`${hz} Hz changed at ${i / 2 / RATE}`);
  const left = rms(x, 1.75, 1.95) / rms(before, 1.75, 1.95);
  assert.ok(keeps ? left > 0.9 : left < 0.02, `${hz} Hz: ${left}`);
  // no click: no step much bigger than the tone's own (the filter turns the phase a little across the crossfade)
  const step = (a: Int16Array) => { let m = 0; for (let i = 2; i < a.length; i += 2) m = Math.max(m, Math.abs(a[i]! - a[i - 2]!)); return m; };
  assert.ok(step(x) <= step(before) * 1.3, `${hz} Hz steps ${step(x)} over ${step(before)}`);
}
// a stretch from the very start
{ const x = tone(4000); muffle(x, 0, 1); assert.ok(x.every(Number.isFinite)); }

const dir = mkdtempSync(join(tmpdir(), 'rs-muffle-verify-'));
try {
  const song = join(dir, 'song.wav');
  execFileSync(ffmpegBin(), ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=4000:duration=4:sample_rate=48000', '-ac', '2', song]);
  const r = await muffledSong(song, 1, 2, dir, 'song.wav');
  assert.deepEqual(r, { name: 'song.muffle-1000-2000.wav', cached: false });
  assert.equal((await muffledSong(song, 1, 2, dir, 'song.wav')).cached, true);
  // it decodes as 4 s of 48 kHz stereo
  execFileSync(ffmpegBin(), ['-v', 'error', '-y', '-i', join(dir, r.name), '-f', 's16le', join(dir, 'x.raw')]);
  assert.equal(readFileSync(join(dir, 'x.raw')).length, 4 * RATE * 4);
  await assert.rejects(muffledSong(song, 3, 2, dir, 'song.wav'));
  await assert.rejects(muffledSong(song, 5, 6, dir, 'song.wav'), /past the end/);
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log('songMuffle: ok');
