// Cuts and whips that come from the footage (2026-12-22, over 66 director runs). `whip-blur` was the most used
// transition (34 of 150) and always whipped left, whatever the camera did, and two shots that both sweep only matched
// when their starts happened to line up. So the build reads the camera's movement on both sides of a section's cut (the
// pan curve of the clip analysis): an undirected whip goes the way the camera goes, and a start moves up to half a second
// so that the next shot carries the movement on. It changes few old plans (10 shots over 38 Goa runs: most were cast
// where nothing sweeps); it is for the sweeps stage 1 now names (footageJoins.ts). Pure; moves and transitions stay as
// the agent wrote them.
import type { AssemblyClip } from '../assembler/types';
import { showsText } from '../assembler/moments';
import { staysLit } from './pickAudit';

/** Sideways only: up and down on a phone is mostly the walk's bounce (`swipe-up` and `swipe-down` are there by name). */
export type Heading = 'left' | 'right';
interface Canvas { fps: number; W: number; H: number }
type Curves = { panCurve?: { hz: number; dx: readonly number[]; dy: readonly number[] }; motionCurve?: { hz: number; values: readonly number[] } };

/** The picture crosses this much of the canvas a second: a sweep, not handheld drift (0.05) or a walk (0.1). */
export const SWEEP_MIN = 0.14;
/** Sideways movement is at least this many times the up and down. */
const ONE_WAY = 1.5;
/** More than this left over once the shift is taken out: a strobe or a crowd, where the shift read is a guess. */
const UNCLEAR = 0.4;
/** Each side of the cut is read over half a second. */
const SIDE_SEC = 0.5;
/** Transitions with a direction of their own that their name does not fix. */
const AIMED = new Set(['whip-blur', 'slide-over']);
/** Moves that play a shot at its own speed from the start they ask for. */
const CARRIES = new Set(['cut', 'hold', 'zoom-punch', 'flash-cuts']);

/**
 * The way the picture moves sideways between two source seconds, and how fast (canvas widths a second); undefined when it hardly
 * moves, turns round, or cannot be read. `scaleX`/`scaleY`: the drawn picture against the canvas.
 */
export function headingOf(curves: Curves | undefined, fromSec: number, toSec: number, scaleX = 1, scaleY = 1): { way: Heading; speed: number } | undefined {
  const pan = curves?.panCurve;
  if (!pan) return undefined;
  // sample i is the shift from i-1 to i: it belongs to the middle of that step
  const inside: number[] = [];
  for (let i = 1; i < pan.dx.length; i += 1) { const t = (i - 0.5) / pan.hz; if (t >= fromSec && t <= toSec) inside.push(i); }
  if (!inside.length) return undefined;
  const left = curves?.motionCurve ? inside.reduce((n, i) => n + (curves.motionCurve!.values[i] ?? 0), 0) / inside.length : 0;
  if (left > UNCLEAR) return undefined;
  const speedOf = (xs: readonly number[], scale: number) => (inside.reduce((n, i) => n + (xs[i] ?? 0), 0) / inside.length) * pan.hz * scale;
  const x = speedOf(pan.dx, scaleX), y = speedOf(pan.dy, scaleY);
  if (Math.abs(x) < SWEEP_MIN || Math.abs(x) < ONE_WAY * Math.abs(y)) return undefined;
  if (inside.some((i) => Math.sign(pan.dx[i] ?? 0) === -Math.sign(x))) return undefined;
  return { way: x < 0 ? 'left' : 'right', speed: Math.round(Math.abs(x) * 100) / 100 };
}

const drawn = (c: AssemblyClip, o: Canvas) => { const s = c.width && c.height ? Math.max(o.W / c.width, o.H / c.height) : 0; return s ? [(c.width! * s) / o.W, (c.height! * s) / o.H] as const : undefined; };
/** The way a clip's picture moves as a shot starts at source frame `from`. */
const startsMoving = (c: AssemblyClip, from: number, o: Canvas) => { const d = c.kind === 'video' ? drawn(c, o) : undefined; return d && headingOf(c.sourceAnalysis, from / o.fps, from / o.fps + SIDE_SEC, ...d)?.way; };
/** ...and as it ends at source frame `to`. */
const endsMoving = (c: AssemblyClip, to: number, o: Canvas) => { const d = c.kind === 'video' ? drawn(c, o) : undefined; return d && headingOf(c.sourceAnalysis, to / o.fps - SIDE_SEC, to / o.fps, ...d)?.way; };

/** The way a clip's picture moves between two of its seconds, as drawn: turned round when the shot is mirrored. */
export function clipHeading(c: AssemblyClip, fromSec: number, toSec: number, o: Canvas, flip?: boolean): Heading | undefined {
  const d = c.kind === 'video' ? drawn(c, o) : undefined, way = d && headingOf(c.sourceAnalysis, Math.max(0, fromSec), toSec, ...d)?.way;
  return way && flip ? (way === 'left' ? 'right' : 'left') : way;
}

interface Built { startFrame: number; item: { kind: string; sourceAssetId?: string; srcInFrame?: number; durationInFrames: number; playbackRate?: number; props?: Record<string, unknown> } }
const clipOf = (a: Built, clips: readonly AssemblyClip[]) => clips.find((x) => x.assetId === a.item.sourceAssetId);

/** The way the shot before a cut is moving as it ends (`cut`: the frame it must end on). */
export function headingBefore(prev: Built | undefined, cut: number, clips: readonly AssemblyClip[], o: Canvas): Heading | undefined {
  const c = prev && clipOf(prev, clips);
  if (!prev || !c || prev.item.props?.rsRewind || prev.startFrame + prev.item.durationInFrames !== cut) return undefined;
  return endsMoving(c, (prev.item.srcInFrame ?? 0) + prev.item.durationInFrames * (prev.item.playbackRate ?? 1), o);
}

/** The direction for a transition whose name leaves it open: the way the camera goes out of the cut's first shot, else into the second. */
export function whipWay(transition: string, prev: Built, next: Built, clips: readonly AssemblyClip[], o: Canvas): Heading | undefined {
  if (!AIMED.has(transition)) return undefined;
  const c = clipOf(next, clips);
  return headingBefore(prev, next.startFrame, clips, o) ?? (c && !next.item.props?.rsRewind ? startsMoving(c, next.item.srcInFrame ?? 0, o) : undefined);
}

export interface CarryInput extends Canvas {
  move: string;
  /** the section's playback rate (only shots at their own speed are moved) */
  speed?: number;
  /** the shot's start as the build has it (source frame), its length, and other stretches of the clip in the reel */
  start: number; frames: number;
  taken: ReadonlyArray<readonly [number, number]>;
  /** the way the shot before ends, when this is the section's first shot */
  from?: Heading;
  /** the next section comes in on an open whip, and this is the last shot before it */
  whipsOut?: boolean;
}

/**
 * A shot's start moved at most half a second so its movement carries across the cut: the way the shot before was going,
 * or into the whip that follows. `start` itself when it already does, when nothing near does, or when the better start
 * is dark, crosses a cut inside the clip, shows burned-in text or a stretch already in the reel.
 */
export function carryStart(clip: AssemblyClip, i: CarryInput): number {
  if (clip.kind !== 'video' || !CARRIES.has(i.move) || (i.speed ?? 1) !== 1 || (!i.from && !i.whipsOut)) return i.start;
  // 2: carries on (or sweeps into the whip); 1: nothing to match; 0: turns round
  const rank = (s: number) => {
    const inWay = i.from ? startsMoving(clip, s, i) : undefined;
    const out = i.whipsOut ? endsMoving(clip, s + i.frames, i) : undefined;
    return (i.from ? (inWay === i.from ? 2 : inWay ? 0 : 1) : 1) + (out ? 1 : 0);
  };
  const cuts = clip.sourceAnalysis?.shotBoundariesFrame ?? [];
  const within = (s: number) => cuts.filter((c) => c > s && c < s + i.frames).length;
  const lit = staysLit(clip.sourceAnalysis, i.start, i.frames);
  const here = rank(i.start), step = i.fps / 4;
  // the build notes this very shot as taken: only stretches it does not already touch keep it away
  const others = i.taken.filter(([a, b]) => !(i.start < b && i.start + i.frames > a));
  let best = { s: i.start, r: here };
  for (const k of [1, -1, 2, -2]) {
    const s = Math.round(i.start + k * step);
    if (s < 0 || s + i.frames > clip.durationInFrames || within(s) > within(i.start) || !lit(s) || showsText(clip, s, i.frames)) continue;
    if (others.some(([a, b]) => s < b && s + i.frames > a)) continue;
    const r = rank(s);
    if (r > best.r) best = { s, r };
  }
  return best.s;
}

export interface Sweep { from: number; to: number; way: Heading; speed: number }
/** A sweep shorter than this (s) cannot hold a shot that both starts and ends inside it. */
const SWEEP_SEC = 0.9;

/** The stretches where a clip's camera sweeps one way (source seconds), longest first. */
export function sweepsOf(curves: Curves | undefined): Sweep[] {
  const pan = curves?.panCurve;
  if (!pan) return [];
  const out: Sweep[] = [];
  const step = 1 / pan.hz;
  let run: { from: number; way: Heading; to: number } | undefined;
  const close = () => {
    const all = run && headingOf(curves, run.from, run.to);
    if (run && all && run.to - run.from >= SWEEP_SEC - 1e-6) out.push({ ...run, speed: all.speed });
    run = undefined;
  };
  for (let i = 1; i < pan.dx.length; i += 1) {
    const a = (i - 1) * step;
    const h = headingOf(curves, a, a + step);
    if (run && h?.way === run.way) run.to = a + step;
    else { close(); if (h) run = { from: a, to: a + step, way: h.way }; }
  }
  close();
  return out.sort((x, y) => (y.to - y.from) - (x.to - x.from) || x.from - y.from);
}
