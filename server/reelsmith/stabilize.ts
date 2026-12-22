// RS-1286: a shaky clip from another phone (iPhones steady their own video) is steadied once with ffmpeg's vidstab, two
// passes: vidstabdetect reads the camera's path, vidstabtransform takes the jitter out of it and zooms in just enough to
// hide the moving edges. Only the span the reel plays (plus a second either side, so the path is known at its ends) is
// steadied, into a file in the uploads folder next to the clip's other copies; the clip then plays that file.
// Speed (2026-11-30: a build spent 76 s here and each fix round 30 s more, re-steadying spans a frame apart): a clip up to
// WHOLE_CLIP_SEC is steadied whole, once, whatever span is asked (a longer one on whole seconds), so every rebuild finds
// the copy; the shake before and after is kept beside it; up to STEADY_JOBS run side by side (vidstabdetect uses one
// core); the clip analysis starts a shaky clip's copy in the background (presteadyClip), so a build usually finds it made.
// RS-1308: a finished copy is also kept by the clip's content, so another project of the same clip gets it at once.
// (vidstabdetect's lighter accuracy/stepsize settings write a path this ffmpeg cannot read back: not used.)
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { promisify } from 'node:util';
import { ffmpegBin } from '../media-binaries.ts';
import { HDR_TO_SDR_FILTERS, probeVideo } from '../media-normalization.ts';
import { contentKey } from './featureDiskCache.ts';
import { measureShake } from './footageFlaws.ts';
import { binaryVersion, codeVersion, keep, keptKey, keptMediaDir, takeKept } from './keptMedia.ts';

const run = promisify(execFile);

/** Longest span steadied at once (seconds); a shot in a reel is a few seconds. */
export const MAX_STABILIZE_SEC = 60;
/** A clip this long or shorter is steadied whole (one copy serves every span of it). */
export const WHOLE_CLIP_SEC = 30;
/** Steadying jobs at once. */
const STEADY_JOBS = 3;
/** vidstab's smoothing: frames either side of each frame the path is averaged over (about half a second at 30 fps). */
const SMOOTHING = 15;

export interface Steadied { name: string; width: number; height: number; frames: number; fps: number; hasAudio: boolean; cached: boolean; /** where the copy starts in the source (s) */ startSec: number }

/** The stretch of a `duration` s source steadied for an asked span: the whole clip when it is short, else the span
 *  widened to whole seconds (so spans a frame apart share a copy). */
export function steadyRange(duration: number, startSec: number, seconds: number): { startSec: number; seconds: number } {
  if (duration > 0 && duration <= WHOLE_CLIP_SEC) return { startSec: 0, seconds: duration };
  const from = Math.max(0, Math.floor(startSec));
  const to = Math.ceil(startSec + seconds);
  return { startSec: from, seconds: Math.max(1, (duration > 0 ? Math.min(to, duration) : to) - from) };
}

/** File name of a steadied span: start and length in ms, so one span is made once. */
export function stabilizeName(sourceName: string, startSec: number, seconds: number): string {
  return `${basename(sourceName, extname(sourceName))}.steady-${Math.max(0, Math.round(startSec * 1000))}-${Math.round(seconds * 1000)}.mp4`;
}

let available: Promise<boolean> | null = null;
/** Is vidstab in this ffmpeg? (The bundled one has it; some builds do not.) */
export function hasVidstab(): Promise<boolean> {
  available ??= run(ffmpegBin(), ['-hide_banner', '-filters'], { timeout: 15_000, maxBuffer: 4 << 20 })
    .then(({ stdout }) => /vidstabdetect/.test(stdout) && /vidstabtransform/.test(stdout)).catch(() => false);
  return available;
}

let running = 0;
const waiting: Array<() => void> = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= STEADY_JOBS) await new Promise<void>((resolve) => waiting.push(resolve));
  running += 1;
  try { return await work(); } finally { running -= 1; waiting.shift()?.(); }
}
/** The key of a steadied stretch, kept between projects; null when nothing is kept or the clip cannot be read. */
async function steadyKey(file: string, startSec: number, frames: number, fps: number): Promise<string | null> {
  if (!keptMediaDir()) return null;
  try {
    return keptKey('steady', [await contentKey(file), startSec, frames, fps, codeVersion(['stabilize.ts', 'footageFlaws.ts', '../media-normalization.ts']), await binaryVersion(ffmpegBin())]);
  } catch { return null; }
}
const shakePath = (out: string) => `${out}.shake.json`;

/** Copies being made, by output path: a second ask for the same copy waits for the first. */
const making = new Map<string, Promise<Steadied | null>>();

/**
 * Steady the part of `file` that covers `seconds` from `startSec` (see steadyRange) into the uploads folder. The copy keeps
 * the source's frame rate and the span's sound; the clip plays it at its own speed from (its old start - result.startSec).
 * Null when vidstab is missing.
 */
export async function stabilizeSpan(file: string, startSec: number, seconds: number, outputDir = dirname(file), sourceName = file): Promise<Steadied | null> {
  if (!(startSec >= 0) || !(seconds > 0)) throw new Error('stabilize needs startSec >= 0 and seconds > 0');
  if (!await hasVidstab()) return null;
  const meta = await probeVideo(file);
  const range = steadyRange(meta.duration, startSec, seconds);
  if (range.seconds > MAX_STABILIZE_SEC) throw new Error(`stabilize at most ${MAX_STABILIZE_SEC} s of a clip at once`);
  const fps = Math.round((meta.avgFrameRate || meta.nominalFrameRate || 30) * 1000) / 1000;
  const span = Math.min(range.seconds, Math.max(0.1, meta.duration - range.startSec));
  const name = stabilizeName(sourceName, range.startSec, span);
  const out = join(outputDir, name);
  const frames = Math.max(1, Math.round(span * fps));
  const result = { name, width: meta.width, height: meta.height, frames, fps, hasAudio: meta.hasAudio, startSec: range.startSec };
  const fresh = async () => existsSync(out) && (await stat(out)).mtimeMs >= (await stat(file)).mtimeMs;
  if (await fresh()) return { ...result, cached: true };
  const pending = making.get(out);
  if (pending) return pending.then((r) => (r ? { ...r, cached: true } : r));
  const work = slot(async (): Promise<Steadied | null> => {
    if (await fresh()) return { ...result, cached: true };
    const key = await steadyKey(file, range.startSec, frames, fps);
    const kept = key ? await takeKept(key, out) : null;
    if (kept) {
      if (kept.note) await writeFile(shakePath(out), JSON.stringify(kept.note)).catch(() => {});
      return { ...result, cached: true };
    }
    const tmp = await mkdtemp(join(tmpdir(), 'rs-steady-'));
    try {
      const trf = join(tmp, 'path.trf');
      const pre = [...(meta.hdr ? HDR_TO_SDR_FILTERS : []), `fps=fps=${fps}:round=near`];
      const input = [...(range.startSec > 0 ? ['-ss', String(range.startSec)] : []), '-t', String(span), '-i', file];
      // vidstab writes its path file where it is told; ffmpeg's filter option parser needs ':' and '\' escaped
      const trfArg = trf.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
      await run(ffmpegBin(), ['-v', 'error', '-y', ...input, '-an', '-vf', [...pre, `vidstabdetect=shakiness=6:accuracy=15:result=${trfArg}`].join(','), '-f', 'null', '-'], { timeout: 600_000 });
      const temp = join(tmp, 'steady.mp4');
      await run(ffmpegBin(), [
        '-v', 'error', '-y', ...input,
        '-vf', [...pre, `vidstabtransform=input=${trfArg}:smoothing=${SMOOTHING}:optzoom=1:interpol=bicubic`, 'unsharp=5:5:0.6:3:3:0.3', 'format=yuv420p'].join(','),
        ...(meta.hasAudio ? ['-map', '0:v:0', '-map', '0:a:0', '-c:a', 'aac', '-b:a', '192k'] : ['-an']),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-profile:v', 'high', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
        '-r', String(fps), '-fps_mode', 'cfr', '-frames:v', String(frames), '-movflags', '+faststart', temp,
      ], { timeout: 900_000 });
      await rename(temp, out).catch(async () => {
        await run(ffmpegBin(), ['-v', 'error', '-y', '-i', temp, '-c', 'copy', '-movflags', '+faststart', out], { timeout: 120_000 });
      });
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
    return { ...result, cached: false };
  });
  making.set(out, work);
  try { return await work; } finally { making.delete(out); }
}

export interface SteadiedShake extends Steadied { before?: number; after?: number }

/** A steadied copy with the shake of the source stretch and of the copy (% of the width), kept beside the copy. */
export async function steadyWithShake(file: string, startSec: number, seconds: number, outputDir = dirname(file), sourceName = file): Promise<SteadiedShake | null> {
  const r = await stabilizeSpan(file, startSec, seconds, outputDir, sourceName);
  if (!r) return null;
  const out = join(outputDir, r.name);
  const side = shakePath(out);
  const kept = await readFile(side, 'utf8').then((s) => JSON.parse(s) as { before?: number; after?: number }).catch(() => null);
  if (kept && r.cached) return { ...r, ...kept };
  const [before, after] = await Promise.all([
    measureShake(file, r.startSec, r.frames / r.fps).catch(() => undefined),
    measureShake(out).catch(() => undefined),
  ]);
  const shake = { ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) };
  await writeFile(side, JSON.stringify(shake)).catch(() => {});
  const key = r.cached ? null : await steadyKey(file, r.startSec, r.frames, r.fps);
  if (key) await keep(key, out, { note: before !== undefined && after !== undefined ? shake : undefined });
  return { ...r, ...shake };
}

/** Start steadying a short shaky clip in the background (the clip analysis found the shake), so a build finds the copy. */
export function presteadyClip(file: string, outputDir: string, sourceName: string): void {
  void probeVideo(file)
    .then((meta) => (meta.duration > 0 && meta.duration <= WHOLE_CLIP_SEC ? steadyWithShake(file, 0, meta.duration, outputDir, sourceName) : null))
    .catch(() => undefined);
}
