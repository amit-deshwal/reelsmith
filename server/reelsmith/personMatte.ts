// RS-1274: person mattes of a video made ahead with Apple Vision (the rs-matte helper, personMatteHelper.ts) and saved
// beside the source in chunks (shared/reelsmith/personMatte.ts). ffmpeg decodes the frames upright and in SDR at the
// matte rate, the helper segments them on the Neural Engine (about 10 ms a frame), and each chunk is saved as one grey
// atlas. A chunk is made once per source and reused by every clip of that source; a changed source makes them again.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { ffmpegBin } from '../media-binaries.ts';
import { HDR_TO_SDR_FILTERS, probeVideo } from '../media-normalization.ts';
import {
  CHUNK, CHUNK_COLS, CHUNK_ROWS, chunksFor, MATTE_RULE, matteChunkName, matteFrameCount, matteIndexName, matteRate,
  matteTileSize, parsePersonMatteMeta, type PersonMatteMeta,
} from '../../shared/reelsmith/personMatte.ts';
import { loadSharp } from './depthMap.ts';
import { personMatteHelper } from './personMatteHelper.ts';

/** Vision's quality: balanced finds groups and keeps hair soft at about 10 ms a frame (accurate is 3.5x slower). */
export const MATTE_QUALITY = 'balanced';
/** Long edge of the picture handed to Vision (it works at 512 in balanced; more only costs decoding). */
const INPUT_EDGE = 1280;

export interface PersonMatte { name: string; meta: PersonMatteMeta; made: number[]; ms: number }

const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

/** `count` mattes (each `tw` x `th` grey) of a source from frame `first` at `rate`, in order. */
function segmentFrames(bin: string, file: string, hdr: boolean, rate: number, first: number, count: number, width: number, height: number, tw: number, th: number): Promise<Uint8Array[]> {
  const s = INPUT_EDGE / Math.max(width, height, INPUT_EDGE);
  const iw = even(width * s), ih = even(height * s);
  const filters = [...(hdr ? HDR_TO_SDR_FILTERS : []), `fps=${rate}`, `scale=${iw}:${ih}:flags=area`, 'format=bgra'];
  const args = ['-v', 'error', '-ss', (first / rate).toFixed(6), '-i', file, '-an', '-sn', '-dn', '-vf', filters.join(','), '-frames:v', String(count), '-f', 'rawvideo', 'pipe:1'];
  return new Promise((resolve, reject) => {
    const decoder = spawn(ffmpegBin(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const helper = spawn(bin, [String(iw), String(ih), String(tw), String(th), MATTE_QUALITY], { stdio: ['pipe', 'pipe', 'pipe'] });
    decoder.stdout.pipe(helper.stdin);
    // the helper may stop reading (a failure): the decoder's broken pipe is reported by the helper's own exit
    helper.stdin.on('error', () => {});
    const chunks: Buffer[] = [];
    let decodeErr = '', helperErr = '';
    let pending = 2, failed: Error | null = null;
    const done = () => {
      if (--pending > 0) return;
      if (failed) { reject(failed); return; }
      const all = Buffer.concat(chunks);
      const size = tw * th;
      const out: Uint8Array[] = [];
      for (let o = 0; o + size <= all.length; o += size) out.push(new Uint8Array(all.buffer, all.byteOffset + o, size));
      if (!out.length) { reject(new Error(`person matte: no frames (${decodeErr.trim().slice(-300)})`)); return; }
      // the last frames of a source can come out short: repeat the last matte
      while (out.length < count) out.push(out[out.length - 1]!);
      resolve(out.slice(0, count));
    };
    helper.stdout.on('data', (c: Buffer) => chunks.push(c));
    decoder.stderr.on('data', (c: Buffer) => { decodeErr += c.toString(); });
    helper.stderr.on('data', (c: Buffer) => { helperErr += c.toString(); });
    decoder.on('error', (e) => { failed ??= e; });
    helper.on('error', (e) => { failed ??= e; });
    decoder.on('close', (code) => { if (code !== 0) failed ??= new Error(`person matte decode failed: ${decodeErr.trim().slice(-300)}`); done(); });
    helper.on('close', (code) => { if (code !== 0) failed ??= new Error(helperErr.trim().split('\n').slice(-2).join(' ') || `rs-matte exited with ${code}`); done(); });
  });
}

/** One chunk's mattes laid out as its atlas (grey). */
export function chunkAtlas(mattes: Uint8Array[], tw: number, th: number): { data: Buffer; width: number; height: number } {
  const width = CHUNK_COLS * tw, height = CHUNK_ROWS * th;
  const data = Buffer.alloc(width * height);
  mattes.forEach((m, i) => {
    const ox = (i % CHUNK_COLS) * tw, oy = Math.floor(i / CHUNK_COLS) * th;
    for (let y = 0; y < th; y++) data.set(m.subarray(y * tw, (y + 1) * tw), (oy + y) * width + ox);
  });
  return { data, width, height };
}

// one Vision job at a time (the Neural Engine is one), and one writer per index
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(work: () => Promise<T>): Promise<T> => {
  const next = queue.then(work, work);
  queue = next.catch(() => {});
  return next;
};

/**
 * The person mattes of a video covering `fromSec` to `toSec` (source seconds) at `rate` a second (capped at the source's
 * own rate), made where missing. `outputDir`/`sourceName`: where a referenced import's mattes go and the upload name they
 * are named after. Returns why there are none when the helper is missing.
 */
export async function personMatteFor(file: string, fromSec: number, toSec: number, rate: number, outputDir = dirname(file), sourceName = basename(file)): Promise<PersonMatte | { error: string }> {
  const helper = await personMatteHelper();
  if ('error' in helper) return helper;
  const started = performance.now();
  const probe = await probeVideo(file);
  const r = matteRate(rate, probe.avgFrameRate ?? probe.nominalFrameRate);
  const name = matteIndexName(sourceName, r);
  const index = join(outputDir, name);
  return serial(async () => {
    const source = await stat(file);
    const { tileWidth, tileHeight } = matteTileSize(probe.width, probe.height);
    const fresh: PersonMatteMeta = {
      version: 1, rule: MATTE_RULE, rate: r, frames: matteFrameCount(probe.duration, r), tileWidth, tileHeight, cols: CHUNK_COLS, rows: CHUNK_ROWS,
      chunks: [], sourceSize: source.size, sourceMtimeMs: Math.round(source.mtimeMs),
    };
    let meta = existsSync(index) ? parsePersonMatteMeta(JSON.parse(await readFile(index, 'utf8').catch(() => 'null'))) : null;
    if (!meta || meta.rule !== MATTE_RULE || meta.sourceSize !== fresh.sourceSize || meta.sourceMtimeMs !== fresh.sourceMtimeMs
      || meta.tileWidth !== tileWidth || meta.tileHeight !== tileHeight || meta.frames !== fresh.frames) meta = fresh;
    const missing = chunksFor(meta, fromSec, toSec).filter((c) => !meta!.chunks.includes(c) || !existsSync(matteChunkName(index, c)));
    if (!missing.length) return { name, meta, made: [], ms: Math.round(performance.now() - started) };
    const sharp = await loadSharp();
    // runs of neighbouring chunks are decoded and segmented in one pass (the matte follows the frames before it)
    const runs: number[][] = [];
    for (const c of missing) { const last = runs.at(-1); if (last && last.at(-1) === c - 1) last.push(c); else runs.push([c]); }
    for (const run of runs) {
      const first = run[0]! * CHUNK;
      const count = Math.min(meta.frames, (run.at(-1)! + 1) * CHUNK) - first;
      const mattes = await segmentFrames(helper.bin, file, probe.hdr === true, r, first, count, probe.width, probe.height, tileWidth, tileHeight);
      for (const c of run) {
        const atlas = chunkAtlas(mattes.slice(c * CHUNK - first, (c + 1) * CHUNK - first), tileWidth, tileHeight);
        const out = matteChunkName(index, c);
        const temp = `${out}.${process.pid}.tmp.png`;
        await sharp(atlas.data, { raw: { width: atlas.width, height: atlas.height, channels: 1 } }).png().toFile(temp);
        await rename(temp, out);
      }
    }
    meta = { ...meta, chunks: [...new Set([...meta.chunks, ...missing])].sort((a, b) => a - b) };
    const temp = `${index}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(meta));
    await rename(temp, index);
    return { name, meta, made: missing, ms: Math.round(performance.now() - started) };
  });
}
