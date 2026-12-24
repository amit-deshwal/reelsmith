// RS-1320: when each shot plays and what has to be found in it, before anything is drawn. The object tracks these ask for
// are made on the server (seconds each), then compileShots.ts draws the reel from both.
import type { ObjectBox, ObjectTrack } from '../../../shared/reelsmith/objectTrack';
import type { JoinType, Shot, ShotPlan } from '../../../shared/reelsmith/shotPlan';
import type { AssemblyClip } from '../assembler/types';

/** Default beats of each join's moving side. */
export const JOIN_BEATS: Record<JoinType, number> = { cut: 0, 'match-zoom': 0.75, 'pop-in': 1, 'out-of': 1.5, into: 1.5, card: 3 };

export interface LaidShot {
  shot: Shot;
  index: number;
  clip: AssemblyClip;
  /** reel frames, [start, end) */
  start: number;
  end: number;
  /** frames of this shot shown before its start (under or over the one before) and after its end */
  lead: number;
  tail: number;
  /** source frame shown at `start`; the source moves `rate` frames a reel frame */
  inFrame: number;
  rate: number;
  /** moving frames of the join in */
  joinFrames: number;
}
export interface TrackNeed { key: string; src: string; phrase: string; box?: ObjectBox; fromSec: number; toSec: number; atSec: number }
export type Tracks = Map<string, ObjectTrack>;
export interface Laid { shots: LaidShot[]; needs: TrackNeed[]; total: number; warnings: string[]; frame: (beat: number) => number }

export const sourceSec = (s: LaidShot, frame: number, fps: number) => Math.max(0, s.inFrame + (frame - s.start) * s.rate) / fps;
export const needKey = (index: number, role: 'in' | 'out' | 'text') => `${index}:${role}`;

export function layoutShots(plan: ShotPlan, clips: readonly AssemblyClip[], clock: (beat: number) => number, fps: number): Laid {
  const warnings: string[] = [];
  const frame = (b: number) => Math.round(clock(b) * fps);
  const shots: LaidShot[] = [];
  let beat = 0;
  plan.shots.forEach((shot, index) => {
    const [id, at] = shot.clip.split('@') as [string, string | undefined];
    const clip = clips.find((c) => c.assetId === id) ?? clips.find((c) => c.baseAssetId === id);
    const b0 = beat;
    beat += shot.beats;
    if (!clip) { warnings.push(`shots[${index}]: there is no clip ${id}; the shot was left out.`); beat = b0; return; }
    const start = frame(b0), end = Math.max(start + 1, frame(beat));
    const type = shot.join?.type ?? 'cut';
    const jb = shot.join?.beats ?? JOIN_BEATS[type];
    const prev = shots.at(-1);
    const own = end - start, before = prev ? prev.end - prev.start : 0;
    // a join never takes more than the shot it moves in
    const joinFrames = type === 'cut' || !prev ? 0 : Math.max(4, Math.min(Math.round(clock(b0 + jb) * fps) - start, Math.floor((type === 'pop-in' || type === 'into' ? before : type === 'match-zoom' ? Math.min(own, before) : own) * 0.75)));
    if (prev && (type === 'out-of' || type === 'card')) prev.tail = joinFrames;
    const seconds = at === undefined ? NaN : Number(at);
    const inFrame = clip.kind === 'image' ? 0 : Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : (clip.bestStartFrame ?? 0) / fps) * fps));
    shots.push({ shot, index, clip, start, end, lead: type === 'pop-in' || type === 'into' ? joinFrames : 0, tail: 0, inFrame, rate: clip.kind === 'image' ? 0 : shot.speed ?? 1, joinFrames });
  });
  // every shot needs its lead, its length and its tail in the source; a start too near either end is moved
  for (const s of shots) {
    if (s.clip.kind === 'image') continue;
    const need = (s.end - s.start + s.tail) * s.rate, lo = Math.ceil(s.lead * s.rate), hi = Math.floor(s.clip.durationInFrames - need - 1);
    const to = hi < lo ? Math.max(0, hi) : Math.min(hi, Math.max(lo, s.inFrame));
    if (hi < lo) warnings.push(`shots[${s.index}]: "${s.clip.name}" is too short for this shot and its joins; it holds its last frame.`);
    else if (Math.abs(to - s.inFrame) > fps * 0.25) warnings.push(`shots[${s.index}]: "${s.clip.name}" starts at ${(to / fps).toFixed(1)} s, not ${(s.inFrame / fps).toFixed(1)} s, so its joins have footage.`);
    s.inFrame = to;
  }
  const needs: TrackNeed[] = [];
  const need = (s: LaidShot, role: 'in' | 'out' | 'text', phrase: string, from: number, to: number, at: number, box?: ObjectBox) =>
    needs.push({ key: needKey(s.index, role), src: s.clip.src, phrase, ...(box ? { box } : {}), fromSec: sourceSec(s, from, fps), toSec: sourceSec(s, to, fps), atSec: sourceSec(s, at, fps) });
  shots.forEach((s, i) => {
    const j = s.shot.join, prev = shots[i - 1];
    if (j && prev) {
      const n = s.joinFrames;
      if (j.type === 'match-zoom') { need(prev, 'out', j.from!, s.start - n, s.start, s.start - 1, j.fromBox); need(s, 'in', j.to!, s.start, s.start + n, s.start, j.toBox); }
      if (j.type === 'pop-in') need(s, 'in', j.to!, s.start - n, s.start, s.start, j.toBox);
      if (j.type === 'out-of') need(s, 'in', j.to!, s.start, s.start + n, s.start, j.toBox);
      if (j.type === 'into') need(prev, 'out', j.from!, s.start - n, s.start, s.start - 1, j.fromBox);
    }
    if (s.shot.text?.behind) need(s, 'text', s.shot.text.behind, s.start, s.end, s.start);
  });
  return { shots, needs, total: frame(beat), warnings, frame };
}
