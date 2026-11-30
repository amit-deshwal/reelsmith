// RS-1290: follow a thing through a video. ffmpeg decodes the span small (shorter side 360 px, ~15 a second, HDR tone
// mapped, upright) straight into the rs-track helper, once forwards from the chosen frame and once backwards (ffmpeg's
// reverse filter), and the two sides are joined and cut where the track was lost (shared/reelsmith/pointTrack.ts).
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { ffmpegBin } from '../media-binaries.ts';
import { HDR_TO_SDR_FILTERS, probeVideo } from '../media-normalization.ts';
import { joinSides, type NormBox, type PointTrack, type TrackSample } from '../../shared/reelsmith/pointTrack.ts';
import { trackHelper } from './pointTrackHelper.ts';

export const TRACK_RATE = 15;
export const MAX_TRACK_SPAN_SEC = 20;
const SHORT_SIDE = 360;

export interface TrackRequest {
  file: string;
  /** source second the box was chosen on */
  atSec: number;
  /** span to follow, source seconds (clamped to the clip and to MAX_TRACK_SPAN_SEC) */
  fromSec: number;
  toSec: number;
  /** the thing, 0..1 of the (upright) source frame */
  box: NormBox;
}

/** One direction: frames from `atSec` towards `toSec` (backwards when toSec < atSec), tracked from `box`. */
async function trackSide(bin: string, file: string, atSec: number, toSec: number, box: NormBox, w: number, h: number, hdr: boolean): Promise<TrackSample[]> {
  const back = toSec < atSec;
  const span = Math.abs(toSec - atSec);
  // whole steps covering the span (the last one may reach a little past it)
  const count = Math.max(1, Math.ceil(span * TRACK_RATE - 1e-6) + 1);
  // backwards: decode whole steps up to atSec, so the reversed run starts on the chosen frame
  const from = back ? Math.max(0, atSec - (count - 1) / TRACK_RATE) : atSec;
  const filters = [`fps=${TRACK_RATE}:round=near`, `scale=${w}:${h}:flags=area`, ...(hdr ? HDR_TO_SDR_FILTERS : []), ...(back ? ['reverse'] : []), 'format=bgra'];
  const ff = spawn(ffmpegBin(), // -t on the input: the reverse filter holds everything it is given until the input ends
    ['-v', 'error', '-ss', String(Math.max(0, from)), '-t', String((count - 1) / TRACK_RATE + 0.5 / TRACK_RATE), '-i', file, '-an',
    '-vf', filters.join(','), '-frames:v', String(count), '-f', 'rawvideo', '-pix_fmt', 'bgra', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const px = { x: box.x * w, y: box.y * h, w: box.w * w, h: box.h * h };
  const helper = spawn(bin, [String(w), String(h), px.x.toFixed(1), px.y.toFixed(1), px.w.toFixed(1), px.h.toFixed(1)], { stdio: ['pipe', 'pipe', 'pipe'] });
  let err = '';
  ff.stderr.on('data', (c: Buffer) => { err += c.toString(); });
  helper.stderr.on('data', (c: Buffer) => { err += c.toString(); });
  ff.stdout.pipe(helper.stdin);
  helper.stdin.on('error', () => { /* the helper may exit first on bad input; its own exit code says so */ });
  const lines: string[] = [];
  const rl = createInterface({ input: helper.stdout });
  rl.on('line', (l) => lines.push(l));
  const exit = (p: ReturnType<typeof spawn>) => new Promise<number>((resolve, reject) => { p.on('error', reject); p.on('close', (code) => resolve(code ?? 1)); });
  const [fc, hc] = await Promise.all([exit(ff), exit(helper)]);
  if (fc !== 0 || hc !== 0) throw new Error(`tracking failed: ${err.trim().slice(-400) || `exit ${fc}/${hc}`}`);
  const step = 1 / TRACK_RATE;
  return lines.map((l, i) => {
    const r = JSON.parse(l) as { box?: [number, number, number, number]; c?: number; lost?: boolean };
    const t = back ? atSec - i * step : atSec + i * step;
    return r.lost || !r.box
      ? { t, c: 0 }
      : { t, c: r.c ?? 0, box: { x: r.box[0] / w, y: r.box[1] / h, w: r.box[2] / w, h: r.box[3] / h } };
  });
}

/** Even frame sizes with the shorter side SHORT_SIDE (never larger than the source). */
export function trackSize(width: number, height: number): { w: number; h: number } {
  const k = Math.min(1, SHORT_SIDE / Math.min(width, height));
  const even = (v: number) => Math.max(2, Math.round(v * k / 2) * 2);
  return { w: even(width), h: even(height) };
}

export async function trackPoint(req: TrackRequest): Promise<PointTrack & { ms: number; size: { w: number; h: number } }> {
  const helper = await trackHelper();
  if ('error' in helper) throw new Error(helper.error);
  const t0 = Date.now();
  const probe = await probeVideo(req.file);
  const dur = probe.duration > 0 ? probe.duration : Infinity;
  const atSec = Math.max(0, Math.min(req.atSec, dur - 1 / TRACK_RATE));
  let fromSec = Math.max(0, Math.min(req.fromSec, atSec));
  let toSec = Math.min(dur, Math.max(req.toSec, atSec));
  if (toSec - fromSec > MAX_TRACK_SPAN_SEC) {
    // keep the chosen frame inside, shrinking the longer side first
    const half = MAX_TRACK_SPAN_SEC / 2;
    fromSec = Math.max(fromSec, atSec - Math.max(half, MAX_TRACK_SPAN_SEC - (toSec - atSec)));
    toSec = Math.min(toSec, fromSec + MAX_TRACK_SPAN_SEC);
  }
  const size = trackSize(probe.width, probe.height);
  const box: NormBox = {
    x: Math.max(0, Math.min(1, req.box.x)), y: Math.max(0, Math.min(1, req.box.y)),
    w: Math.max(0.01, Math.min(1, req.box.w)), h: Math.max(0.01, Math.min(1, req.box.h)),
  };
  const hdr = probe.hdr === true;
  const [forward, backward] = await Promise.all([
    toSec - atSec >= 1 / TRACK_RATE ? trackSide(helper.bin, req.file, atSec, toSec, box, size.w, size.h, hdr) : Promise.resolve([{ t: atSec, c: 1, box }]),
    atSec - fromSec >= 1 / TRACK_RATE ? trackSide(helper.bin, req.file, atSec, fromSec, box, size.w, size.h, hdr) : Promise.resolve([{ t: atSec, c: 1, box }]),
  ]);
  return { ...joinSides(atSec, backward, forward), ms: Date.now() - t0, size };
}
