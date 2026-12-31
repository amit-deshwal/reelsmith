// RS-1271 (3): a long shot of a moment where nothing moves reads as a frozen frame. The Goa reel held IMG_2644 for
// 3.8 s from 1.0 s, a beach cafe crowd sitting still with a steady camera: the render had no repeated frames, yet the
// user heard "it froze". The shot log's best moment favours sharp, steady footage, which is exactly the still kind.
// The movement measure is the clip's shake-compensated motionCurve (4 Hz): on 37 Goa clips a 2.5 s stretch of people
// moving or a camera walking reads 0.2-0.9; IMG_2644 reads 0.15 from end to end, still scenery 0.03-0.08.
import type { MotionCurve, PanCurve } from '../assembler/scoring';

/** A shot whose mean movement is under this reads as frozen when it lasts LONG_SHOT_SEC or more. */
export const STILL_MOTION = 0.16;
/** Shots shorter than this pass whatever they show (a still beat between fast cuts is a rest, not a freeze). */
export const LONG_SHOT_SEC = 1.8;
/** A livelier stretch is worth naming only when it moves at least this much. */
export const LIVELY_MOTION = 0.2;

/**
 * Above this leftover movement nothing lines up between two samples: a cut, a flash or a whip pan, not somebody moving.
 * In 19 of 32 clips the liveliest 1.5 s held such a sample, and it opened reels on a smear. The clip reading uses it too:
 * a new value needs a new READINGS.clip version (server/reelsmith/featureDiskCache.ts).
 */
export const PAN_LOST = 0.45;
/** The movement of a sample as something to look at: one where nothing lines up counts as ordinary movement. */
export const readableMotion = (value: number): number => (value > PAN_LOST ? LIVELY_MOTION : value);
/** A shot starts on a picture that has settled for this long (s). */
const SETTLED_SEC = 0.25;

/** Mean movement of the stretch [startSec, startSec + sec) of the clip; undefined without a curve that covers it. */
export function meanMotion(curve: MotionCurve | undefined, startSec: number, sec: number, of: (value: number) => number = (v) => v): number | undefined {
  if (!curve?.values.length || curve.hz <= 0) return undefined;
  // sample 0 has no frame before it (always 0)
  const a = Math.max(1, Math.round(startSec * curve.hz) + 1);
  const b = Math.min(curve.values.length, Math.round((startSec + sec) * curve.hz) + 1);
  if (b - a < Math.max(2, Math.floor(sec * curve.hz * 0.6))) return undefined;
  let sum = 0;
  for (let i = a; i < b; i += 1) sum += of(curve.values[i]!);
  return sum / (b - a);
}

/** Something lines up from this start on: it does not cut into a whip. */
function settled(curve: MotionCurve, at: number): boolean {
  const a = Math.round(at * curve.hz) + 1, b = Math.max(a + 1, Math.round((at + SETTLED_SEC) * curve.hz) + 1);
  return curve.values.slice(a, b).every((v) => v <= PAN_LOST);
}

/**
 * The liveliest start (s) of a `sec` stretch of the clip, at quarter seconds, and its movement (readableMotion);
 * undefined without a curve. A start in the middle of a whip is taken only when the clip has no other.
 */
export function liveliestStart(curve: MotionCurve | undefined, clipSec: number, sec: number, ok?: (startSec: number) => boolean): { at: number; motion: number } | undefined {
  if (!curve?.values.length) return undefined;
  let best: { at: number; motion: number; calm: boolean } | undefined;
  for (let at = 0; at + sec <= clipSec + 1e-6; at += 0.25) {
    if (ok && !ok(at)) continue;
    const m = meanMotion(curve, at, sec, readableMotion), calm = settled(curve, at);
    if (m !== undefined && (!best || (calm !== best.calm ? calm : m > best.motion + 1e-9))) best = { at: Math.round(at * 100) / 100, motion: m, calm };
  }
  return best && { at: best.at, motion: best.motion };
}

/**
 * The build's own pick for a long shot (frames): `s0`, unless that stretch is still and the clip moves elsewhere, away
 * from the stretches already used (`used`, with half a second between). A still 3.8 s hold read as a frozen frame.
 */
export function livelyPick(curve: MotionCurve | undefined, s0: number, len: number, clipFrames: number, fps: number, used: ReadonlyArray<readonly [number, number]>): number {
  if (len / fps < LONG_SHOT_SEC) return s0;
  const here = meanMotion(curve, s0 / fps, len / fps);
  if (here === undefined || here >= STILL_MOTION) return s0;
  const gap = Math.round(fps * 0.5);
  const free = (at: number) => { const a = Math.round(at * fps); return used.every(([u0, u1]) => a + len + gap <= u0 || a >= u1 + gap); };
  const lively = liveliestStart(curve, clipFrames / fps, len / fps, free);
  return lively && lively.motion >= LIVELY_MOTION ? Math.min(Math.round(lively.at * fps), Math.max(0, clipFrames - len)) : s0;
}

/** Tones where a still, held picture is the point (a view, a quiet face), not a freeze. */
export const STILL_TONES = new Set(['calm', 'emotional', 'romantic', 'nostalgic', 'moody', 'royal']);

/** livelyPick for a director section: holds and cuts only, never a shot list (the user's own picks) or a still tone. */
export function livelyFor(moveId: string, plan: { shotList?: boolean; tone?: string }, curve: MotionCurve | undefined, s0: number, len: number, clipFrames: number, fps: number, used: ReadonlyArray<readonly [number, number]>): number {
  return (moveId === 'hold' || moveId === 'cut') && !plan.shotList && !STILL_TONES.has(plan.tone ?? '') ? livelyPick(curve, s0, len, clipFrames, fps, used) : s0;
}

/** The clip is still from end to end: no stretch of `sec` moves (a tripod view, a seated crowd). */
export function stillThroughout(curve: MotionCurve | undefined, clipSec: number, sec = 2.5): boolean {
  const len = Math.min(sec, clipSec);
  let most: number | undefined;
  for (let at = 0; at + len <= clipSec + 1e-6; at += 0.25) { const m = meanMotion(curve, at, len); if (m !== undefined) most = Math.max(most ?? 0, m); }
  return most !== undefined && most < STILL_MOTION;
}

/**
 * A slow, steady camera pan reads as movement on screen, though the shake-compensated motion curve calls it still (the
 * whole picture moves together). Frame widths (or heights) a second the picture drifts one way, at the fastest `sec`
 * stretch; four Ghoradeshwar valley pans were logged "still throughout (looks frozen)" (2026-12-08).
 */
export const SLOW_PAN = 0.03;
export function panSpeed(pan: PanCurve | undefined, clipSec: number, sec = 2.5): number {
  if (!pan?.dx.length || pan.hz <= 0) return 0;
  const n = Math.max(2, Math.round(Math.min(sec, clipSec) * pan.hz));
  let best = 0;
  for (let a = 1; a + n <= pan.dx.length; a += 1) {
    let sx = 0, sy = 0;
    for (let i = a; i < a + n; i += 1) { sx += pan.dx[i] ?? 0; sy += pan.dy[i] ?? 0; }
    best = Math.max(best, (Math.hypot(sx, sy) / n) * pan.hz);
  }
  return best;
}

/**
 * The motion curve with slow pans counted as movement, for the plan rule 'still'. The shot log tells the agent such a clip
 * "moves" (panSpeed above) while the rule read the shake-compensated curve alone and refused it as frozen: 26 of the 29
 * moments refused as still in the runs of 2026-12-08..16 were on clips the log had called a slow camera pan. The same
 * measure as the log's, moment by moment: a stretch of `sec` that pans counts, the rest of the clip stays as still as it is.
 */
export function movingCurve(curve: MotionCurve | undefined, pan: PanCurve | undefined, sec = 2.5): MotionCurve | undefined {
  if (!curve?.values.length || curve.hz <= 0 || !pan?.dx.length || pan.hz <= 0) return curve;
  const n = Math.max(2, Math.round(sec * pan.hz));
  const pans = new Set<number>();
  for (let a = 1; a + n <= pan.dx.length; a += 1) {
    let sx = 0, sy = 0;
    for (let i = a; i < a + n; i += 1) { sx += pan.dx[i] ?? 0; sy += pan.dy[i] ?? 0; }
    if ((Math.hypot(sx, sy) / n) * pan.hz >= SLOW_PAN) for (let i = a; i < a + n; i += 1) pans.add(i);
  }
  if (!pans.size) return curve;
  return { ...curve, values: curve.values.map((v, i) => (v < LIVELY_MOTION && pans.has(Math.round((i / curve.hz) * pan.hz)) ? LIVELY_MOTION : v)) };
}
