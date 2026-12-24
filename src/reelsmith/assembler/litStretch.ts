// RS-1313: shots kept out of the black half of a strobe. Club light swings between red and nothing several times a
// second; the 2 s windows of the analysis average that to "lit", so half the frames of the club shots of 2026-12-22 were
// nearly black ("the third frame of s6 is almost completely black"). The light curve reads the picture 15 times a
// second, and four of the five Goa club clips have a stretch that stays lit: a shot moves to it.
import type { AssemblyClip } from './types';
import { sidewaysShare } from './uprightStretch';

/** How bright the picture is (0..1, mean grey) at each of `hz` samples a second. */
export interface LightCurve { hz: number; values: number[] }

/** Mean grey below which a frame shows nothing on a phone (the club's black frames read 0.01-0.08, its lit ones 0.12 up). */
export const BLACK_FRAME = 0.1;
/** A shot with this share of black frames or less is lit: one blink is what a club looks like. */
export const FEW_BLACK = 0.1;
/** A move must save at least this share, or the shot stays where it was cast. */
const WORTH = 0.15;
/** A lit start this close shows the same moment (s). */
const NEAR_SEC = 1.5;

/** The share of a stretch's frames that are nearly black (0..1); undefined where the light was not read. */
export function blackShare(curve: LightCurve | undefined, fromSec: number, toSec: number): number | undefined {
  if (!curve?.values.length) return undefined;
  const a = Math.max(0, Math.floor(fromSec * curve.hz + 1e-6)), b = Math.min(curve.values.length, Math.max(a + 1, Math.ceil(toSec * curve.hz - 1e-6)));
  if (a >= curve.values.length) return undefined;
  let dark = 0;
  for (let i = a; i < b; i += 1) if (curve.values[i]! < BLACK_FRAME) dark += 1;
  return dark / (b - a);
}

export interface LitInput {
  fps: number;
  /** the start the shot has (source frames) and the source frames it plays */
  start: number;
  frames: number;
  /** stretches of the clip that play elsewhere in the reel */
  taken: ReadonlyArray<readonly [number, number]>;
  /** how far the start may move (s); anywhere in the clip without one */
  within?: number;
}

/**
 * A start whose shot is lit: the nearest within a second and a half, else the clip's stretch with the fewest black frames.
 * The start it was given when that one is lit already, the light was not read, or nothing in the clip is clearly better.
 */
export function litStart(clip: Pick<AssemblyClip, 'kind' | 'durationInFrames' | 'sourceAnalysis'>, i: LitInput): number {
  const a = clip.sourceAnalysis, curve = a?.lightCurve;
  if (clip.kind === 'image' || !curve) return i.start;
  const share = (s: number) => blackShare(curve, s / i.fps, (s + i.frames) / i.fps);
  const now = share(i.start);
  if (now === undefined || now <= FEW_BLACK) return i.start;
  const cuts = (s: number) => (a!.shotBoundariesFrame ?? []).filter((c) => c > s && c < s + i.frames).length;
  const text = (s: number) => a!.windows.some((w) => w.text && w.endFrame > s && w.startFrame < s + i.frames);
  const side = (s: number) => sidewaysShare(a!.sideways, s / i.fps, (s + i.frames) / i.fps);
  const cutsNow = cuts(i.start), textNow = text(i.start), sideNow = side(i.start);
  const room = clip.durationInFrames - i.frames, reach = i.within === undefined ? Infinity : i.within * i.fps;
  const step = Math.max(1, Math.round(i.fps / curve.hz));
  let near: number | undefined, best = { s: i.start, share: now };
  for (let s = 0; s <= room; s += step) {
    const away = Math.abs(s - i.start);
    if (away > reach || cuts(s) > cutsNow || (!textNow && text(s)) || side(s) > sideNow || i.taken.some(([f, t]) => s < t && s + i.frames > f)) continue;
    const dark = share(s);
    if (dark === undefined) continue;
    if (dark <= FEW_BLACK && away <= NEAR_SEC * i.fps && (near === undefined || away < Math.abs(near - i.start))) near = s;
    if (dark < best.share - 1e-9 || (Math.abs(dark - best.share) < 1e-9 && away < Math.abs(best.s - i.start))) best = { s, share: dark };
  }
  if (near !== undefined) return now - share(near)! >= WORTH ? near : i.start;
  return now - best.share >= WORTH ? best.s : i.start;
}
