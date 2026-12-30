// RS-1332: does a clip really show this? The shot search matches stills, and a still of friends standing in a pool matches
// "jumping into the pool". A small local vision model (Qwen3.5 4B, 4-bit, on the Mac's GPU) looks at frames in order and
// answers yes or no (server/reelsmith/clipCheck.ts).

export interface ClipCheckAsk {
  src: string;
  phrase: string;
  /** where the search found it, seconds into the clip */
  atSec: number;
  /** an action over in a moment: look along the clip for it, not only around atSec */
  scan?: boolean;
}
/**
 * `yes`: seen in the frames from `fromSec` to `toSec` (for a jump that can be the splash just after it). `partly`: time ran
 * out before all of the clip was looked at, so a "no" settles nothing.
 */
export interface ClipCheckAnswer { yes: boolean; said: string; fromSec?: number; toSec?: number; partly?: boolean }
export type ClipCheckResult = ClipCheckAnswer | { error: string };

export interface CheckWindow { fromSec: number; toSec: number; times: number[] }
/** Around one moment: five frames a second apart. */
const STILL = { frames: 5, gap: 1 };
/** Along a clip: eight frames half a second apart, so nothing longer than that falls between two of them. */
const SCAN = { frames: 8, gap: 0.5 };
/** At most this much of a clip is scanned, the part nearest to the match. */
export const SCAN_SEC = 32;

function windowAt(from: number, o: { frames: number; gap: number }, duration: number): CheckWindow {
  const last = Math.max(0, duration - 0.05);
  const times = [...new Set(Array.from({ length: o.frames }, (_, i) => Math.round(Math.min(last, Math.max(0, from + i * o.gap)) * 100) / 100))];
  return { fromSec: times[0]!, toSec: times.at(-1)!, times };
}

/** The stretches to look at, the nearest to the match first. A photo (duration 0) is one picture. */
export function checkWindows(ask: Pick<ClipCheckAsk, 'atSec' | 'scan'>, duration: number): CheckWindow[] {
  if (duration <= 0) return [{ fromSec: 0, toSec: 0, times: [0] }];
  const at = Math.min(duration, Math.max(0, ask.atSec));
  if (!ask.scan) {
    const span = (STILL.frames - 1) * STILL.gap;
    return [windowAt(Math.max(0, Math.min(at - span / 2, duration - span)), STILL, duration)];
  }
  const step = SCAN.frames * SCAN.gap;
  const from = Math.max(0, Math.min(at - SCAN_SEC / 2, duration - SCAN_SEC)), to = Math.min(duration, from + SCAN_SEC);
  const out: CheckWindow[] = [];
  for (let t = from; t < to - 0.25 || !out.length; t += step) out.push(windowAt(t, SCAN, duration));
  const far = (w: CheckWindow) => Math.max(0, w.fromSec - at, at - w.toSec);
  return out.sort((a, b) => far(a) - far(b) || a.fromSec - b.fromSec);
}
