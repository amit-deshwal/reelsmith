// RS-1300: a copy of a song with one stretch muffled: a low-pass that closes from open to about 350 Hz over the first 70%
// of the stretch, holds, and opens at its end (the drop). Everything outside the stretch is the song sample for sample.
// WAV, so the copy starts exactly where the decoded song does (no encoder delay to shift the beats).
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { promisify } from 'node:util';
import { ffmpegBin } from '../media-binaries.ts';

const run = promisify(execFile);
const RATE = 48_000;
const CHANNELS = 2;
const OPEN_HZ = 18_000;
const CLOSED_HZ = 350;
const CLOSE_BY = 0.7;
/** Crossfades into and out of the filtered sound, so neither end clicks; the one out ends on the drop. */
const FADE_IN_SEC = 0.03;
const FADE_OUT_SEC = 0.012;
/** The longest song copied (a WAV is about 11 MB a minute). */
const MAX_SEC = 12 * 60;

/** Filter interleaved 16-bit stereo in place from `fromSec` to `toSec`. */
export function muffle(pcm: Int16Array, fromSec: number, toSec: number): void {
  const a = Math.max(0, Math.round(fromSec * RATE));
  const b = Math.min(Math.floor(pcm.length / CHANNELS), Math.round(toSec * RATE));
  const n = b - a;
  if (n <= 0) return;
  const fadeIn = Math.max(1, Math.round(FADE_IN_SEC * RATE)), fadeOut = Math.max(1, Math.round(FADE_OUT_SEC * RATE));
  for (let c = 0; c < CHANNELS; c += 1) {
    // two state-variable low-passes in a row (24 dB an octave): stable while the cutoff moves
    const s = [0, 0, 0, 0];
    let g = 0, h = 0;
    const R = Math.SQRT1_2 * 2;
    // run in over the half second before, so the filter's state is the song's by the time it is heard
    for (let i = -Math.min(a, RATE / 2); i < n; i += 1) {
      if (i % 32 === 0) {
        const p = Math.min(1, Math.max(0, i / (n * CLOSE_BY)));
        g = Math.tan((Math.PI * OPEN_HZ * (CLOSED_HZ / OPEN_HZ) ** p) / RATE);
        h = 1 / (1 + R * g + g * g);
      }
      const at = (a + i) * CHANNELS + c;
      const dry = pcm[at]!;
      let x = dry;
      for (let k = 0; k < 4; k += 2) {
        const hp = (x - (R + g) * s[k]! - s[k + 1]!) * h;
        const bp = g * hp + s[k]!;
        s[k] = g * hp + bp;
        const lp = g * bp + s[k + 1]!;
        s[k + 1] = g * bp + lp;
        x = lp;
      }
      if (i < 0) continue;
      const w = Math.min(1, i / fadeIn, (n - i) / fadeOut);
      pcm[at] = Math.max(-32768, Math.min(32767, Math.round(dry + (x - dry) * w)));
    }
  }
}

function wavHeader(bytes: number): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + bytes, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20);
  h.writeUInt16LE(CHANNELS, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * CHANNELS * 2, 28); h.writeUInt16LE(CHANNELS * 2, 32);
  h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(bytes, 40);
  return h;
}

const jobs = new Map<string, Promise<{ name: string; cached: boolean }>>();

/** The muffled copy of `file` in `outDir`, made once for each stretch. */
export function muffledSong(file: string, fromSec: number, toSec: number, outDir: string, sourceName: string): Promise<{ name: string; cached: boolean }> {
  if (!(fromSec >= 0) || !(toSec > fromSec) || toSec - fromSec > 10) return Promise.reject(new Error('fromSec and toSec must be a stretch of the song, 10 s at most'));
  const name = `${basename(sourceName, extname(sourceName))}.muffle-${Math.round(fromSec * 1000)}-${Math.round(toSec * 1000)}.wav`;
  const out = join(outDir, name);
  const busy = jobs.get(out);
  if (busy) return busy;
  const job = (async () => {
    if (existsSync(out)) return { name, cached: true };
    const work = await mkdtemp(join(tmpdir(), 'rs-muffle-'));
    try {
      const raw = join(work, 'song.raw');
      await run(ffmpegBin(), ['-v', 'error', '-y', '-i', file, '-map', '0:a:0', '-vn', '-t', String(MAX_SEC), '-ar', String(RATE), '-ac', String(CHANNELS), '-f', 's16le', raw], { timeout: 2 * 60_000 });
      const buf = await readFile(raw);
      const pcm = new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + (buf.length & ~3)));
      if (toSec > pcm.length / CHANNELS / RATE) throw new Error('the stretch is past the end of the song');
      muffle(pcm, fromSec, toSec);
      const tmp = `${out}.${process.pid}.tmp`;
      await writeFile(tmp, Buffer.concat([wavHeader(pcm.byteLength), Buffer.from(pcm.buffer)]));
      await rename(tmp, out);
      return { name, cached: false };
    } finally { await rm(work, { recursive: true, force: true }); }
  })().finally(() => jobs.delete(out));
  jobs.set(out, job);
  return job;
}
