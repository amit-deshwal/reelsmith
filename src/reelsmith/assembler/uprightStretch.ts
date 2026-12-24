// RS-1319: shots kept out of the seconds a clip was filmed with the phone turned. The file has one orientation, so when the
// phone is turned mid-shot everybody lies on their side from there on (#21@18.3 of the Goa clips, on the club floor). The
// stretches come from the angle of the heads (sidewaysSpans, shared/reelsmith/facePeople.ts); a shot moves to the nearest
// start that plays none of them.
import type { AssemblyClip } from './types';

export type Spans = ReadonlyArray<readonly [number, number]>;
/** How much of a stretch (source seconds) plays sideways, 0..1. */
export function sidewaysShare(spans: Spans | undefined, fromSec: number, toSec: number): number {
  if (!spans?.length || !(toSec > fromSec)) return 0;
  return spans.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, toSec) - Math.max(a, fromSec)), 0) / (toSec - fromSec);
}

export interface UprightInput {
  fps: number;
  /** the start the shot has (source frames) and the source frames it plays */
  start: number;
  frames: number;
  taken: Spans;
  /** how far the start may move (s); anywhere in the clip without one */
  within?: number;
}

/** The nearest start that plays no sideways second; the one it was given when it plays none, or the clip has no better. */
export function uprightStart(clip: Pick<AssemblyClip, 'kind' | 'durationInFrames' | 'sourceAnalysis'>, i: UprightInput): number {
  const a = clip.sourceAnalysis, spans = a?.sideways;
  if (clip.kind === 'image' || !spans?.length) return i.start;
  const share = (s: number) => sidewaysShare(spans, s / i.fps, (s + i.frames) / i.fps);
  if (share(i.start) <= 0) return i.start;
  const cuts = (s: number) => (a!.shotBoundariesFrame ?? []).filter((c) => c > s && c < s + i.frames).length;
  const text = (s: number) => a!.windows.some((w) => w.text && w.endFrame > s && w.startFrame < s + i.frames);
  const cutsNow = cuts(i.start), textNow = text(i.start);
  const room = clip.durationInFrames - i.frames, reach = i.within === undefined ? Infinity : i.within * i.fps;
  const step = Math.max(1, Math.round(i.fps / 10));
  let best: number | undefined;
  for (let s = 0; s <= room; s += step) {
    const away = Math.abs(s - i.start);
    if (away > reach || (best !== undefined && away >= Math.abs(best - i.start)) || share(s) > 0) continue;
    if (cuts(s) > cutsNow || (!textNow && text(s)) || i.taken.some(([f, t]) => s < t && s + i.frames > f)) continue;
    best = s;
  }
  return best ?? i.start;
}
