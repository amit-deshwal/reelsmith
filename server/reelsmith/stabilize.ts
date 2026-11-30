// RS-1286: a shaky clip from another phone (iPhones steady their own video) is steadied once with ffmpeg's vidstab, two
// passes: vidstabdetect reads the camera's path, vidstabtransform takes the jitter out of it and zooms in just enough to
// hide the moving edges. Only the span the reel plays (plus a second either side, so the path is known at its ends) is
// steadied, into a file in the uploads folder next to the clip's other copies; the clip then plays that file.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { promisify } from 'node:util';
import { ffmpegBin } from '../media-binaries.ts';
import { HDR_TO_SDR_FILTERS, probeVideo } from '../media-normalization.ts';

const run = promisify(execFile);

/** Longest span steadied at once (seconds); a shot in a reel is a few seconds. */
export const MAX_STABILIZE_SEC = 60;
/** vidstab's smoothing: frames either side of each frame the path is averaged over (about half a second at 30 fps). */
const SMOOTHING = 15;

export interface Steadied { name: string; width: number; height: number; frames: number; fps: number; hasAudio: boolean; cached: boolean }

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

let queue: Promise<unknown> = Promise.resolve();

/**
 * Steady `seconds` of `file` from `startSec` into the uploads folder. The copy keeps the source's frame rate and the
 * span's sound, so the clip plays it at its own speed from (its old start - startSec). Null when vidstab is missing.
 */
export function stabilizeSpan(file: string, startSec: number, seconds: number, outputDir = dirname(file), sourceName = file): Promise<Steadied | null> {
  const work = async (): Promise<Steadied | null> => {
    if (!(startSec >= 0) || !(seconds > 0)) throw new Error('stabilize needs startSec >= 0 and seconds > 0');
    if (seconds > MAX_STABILIZE_SEC) throw new Error(`stabilize at most ${MAX_STABILIZE_SEC} s of a clip at once`);
    if (!await hasVidstab()) return null;
    const meta = await probeVideo(file);
    const fps = Math.round((meta.avgFrameRate || meta.nominalFrameRate || 30) * 1000) / 1000;
    const span = Math.min(seconds, Math.max(0.1, meta.duration - startSec));
    const name = stabilizeName(sourceName, startSec, span);
    const out = join(outputDir, name);
    const frames = Math.max(1, Math.round(span * fps));
    const result = { name, width: meta.width, height: meta.height, frames, fps, hasAudio: meta.hasAudio };
    if (existsSync(out) && (await stat(out)).mtimeMs >= (await stat(file)).mtimeMs) return { ...result, cached: true };
    const tmp = await mkdtemp(join(tmpdir(), 'rs-steady-'));
    try {
      const trf = join(tmp, 'path.trf');
      const pre = [...(meta.hdr ? HDR_TO_SDR_FILTERS : []), `fps=fps=${fps}:round=near`];
      const input = ['-ss', String(startSec), '-t', String(span), '-i', file];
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
  };
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}
