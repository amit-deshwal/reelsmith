// RS-1281: shot order and cut points that flow (from DIRECT, arXiv 2604.04875, `editing_utils.py`). Each cut between
// two shots is scored on whether the subject stays in the same place across it (Murch's eye trace, RS-1228 measures the
// same thing after the build), whether the movement keeps its direction across the screen (the pan read in analysis),
// and whether the two shots jump in brightness; each shot on how its own movement fits the song's loudness where it
// plays. A beam search picks the order of a section's shots and moves each start up to a second inside the same good
// stretch of its clip. Pure: the build (assembleDirector.ts) runs the section's move once dry to learn its shot lengths
// and the starts it would pick, then builds it again in the order found here.
import type { AssemblyClip, AssemblyMusic } from '../assembler/types';
import { showsText } from '../assembler/moments';
import { focusForRange } from '../titleClear';

/**
 * Where a subject sits on the canvas (0..1 each way) once its shot is cover-fitted: on the axis the picture overflows,
 * crop focus slides it to centre the subject as far as the picture allows.
 */
export function subjectOnCanvas(rect: { x: number; y: number; w: number; h: number }, src: { width: number; height: number }, W: number, H: number): { x: number; y: number } | undefined {
  // a rect covering most of the frame is "nothing found"
  if (rect.w * rect.h > 0.8) return undefined;
  const scale = Math.max(W / src.width, H / src.height);
  const axis = (centre: number, drawn: number, size: number) => {
    const px = centre * drawn;
    const off = drawn > size ? Math.min(drawn - size, Math.max(0, px - size / 2)) : (drawn - size) / 2;
    return Math.round(((px - off) / size) * 1000) / 1000;
  };
  return { x: axis(rect.x + rect.w / 2, src.width * scale, W), y: axis(rect.y + rect.h / 2, src.height * scale, H) };
}

/** What one side of a cut shows: where the subject sits on the canvas, where the picture moves, how bright it is. */
export interface FlowEnd {
  /** the clip it comes from (two cuts of one clip side by side are a jump cut) */
  base: string;
  pos?: { x: number; y: number };
  /** sideways movement across the canvas, canvas widths a second (+ = to the right); absent when not read */
  pan?: number;
  /** mean luma 0..1 */
  luma?: number;
}

/** Shots this short (s) are fast cuts: the eye has no time to look for the next subject (as shotTrace.ts). */
const FAST_SEC = 0.9;
/**
 * Sideways movement this fast (canvas widths a second) reads as going somewhere. On the Goa clips handheld drift read
 * under 0.05 a second, a walk or a turn of the camera 0.1-0.25.
 */
export const PAN_MIN = 0.1;
const W_EYE = 1;
const W_EYE_SLOW = 0.5;
/** an eye jump that cannot be measured (no face or subject found on a side) counts as an average one */
const EYE_UNKNOWN = 0.3;
const W_FLIP = 0.6;
const W_LUMA = 0.4;
const W_SAME = 0.8;
const W_ENERGY = 0.25;
/** per half second a start moves from the one the build picked (that start holds the clip's best stretch) */
const W_SHIFT = 0.08;
const BEAM = 64;
/** a start may move this many half seconds either way, inside the same camera shot and on an almost as good stretch */
const SHIFTS = [-2, -1, 1, 2];
const SCORE_SLACK = 0.05;

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Where the subject sits, where the picture moves and how bright it is over `len` source frames from `from`. */
export function flowEnd(clip: AssemblyClip, from: number, len: number, o: { fps: number; W: number; H: number }): FlowEnd {
  const base = clip.baseAssetId ?? clip.assetId;
  const to = from + Math.max(1, len);
  const out: FlowEnd = { base };
  if (clip.width && clip.height) {
    const rect = focusForRange(clip, from, to);
    const pos = rect ? subjectOnCanvas(rect, { width: clip.width, height: clip.height }, o.W, o.H) : undefined;
    if (pos) out.pos = pos;
    const pan = clip.kind === 'video' ? clip.sourceAnalysis?.panCurve : undefined;
    if (pan) {
      const i0 = Math.max(1, Math.floor((from / o.fps) * pan.hz)), i1 = Math.min(pan.dx.length, Math.ceil((to / o.fps) * pan.hz));
      if (i1 > i0) {
        const drawn = clip.width * Math.max(o.W / clip.width, o.H / clip.height);
        out.pan = Math.round(mean(pan.dx.slice(i0, i1)) * pan.hz * (drawn / o.W) * 1000) / 1000;
      }
    }
  }
  let best: { luma: number; overlap: number } | undefined;
  for (const w of clip.sourceAnalysis?.windows ?? []) {
    const overlap = clip.kind === 'image' ? 1 : Math.min(to, w.endFrame) - Math.max(from, w.startFrame);
    if (w.color && overlap > 0 && (!best || overlap > best.overlap)) best = { luma: w.color.luma, overlap };
  }
  const luma = best?.luma ?? (clip.color ? 0.2126 * clip.color.r + 0.7152 * clip.color.g + 0.0722 * clip.color.b : undefined);
  if (luma !== undefined) out.luma = luma;
  return out;
}

/** How far the subject jumps across a cut (0..1.4 of the frame), or undefined when a side has none found. */
export const eyeJump = (a: FlowEnd, b: FlowEnd) => (a.pos && b.pos ? Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y) : undefined);

/** Does the movement turn round across the cut (both sides clearly moving sideways, opposite ways)? */
export const flips = (a: FlowEnd, b: FlowEnd) => a.pan !== undefined && b.pan !== undefined && Math.abs(a.pan) >= PAN_MIN && Math.abs(b.pan) >= PAN_MIN && Math.sign(a.pan) !== Math.sign(b.pan);

/** The cost of cutting from a to b, the incoming shot playing `seconds`. */
export function cutCost(a: FlowEnd, b: FlowEnd, seconds: number): number {
  const eye = eyeJump(a, b) ?? EYE_UNKNOWN;
  const look = a.luma !== undefined && b.luma !== undefined ? Math.abs(a.luma - b.luma) : 0;
  return eye * (seconds <= FAST_SEC ? W_EYE : W_EYE_SLOW) + (flips(a, b) ? W_FLIP : 0) + look * W_LUMA + (a.base === b.base ? W_SAME : 0);
}

/** 0..1 ranks of a list (ties share the lower rank), so loudness and movement compare on one scale. */
function ranks(xs: readonly number[]): number[] {
  if (xs.length < 2) return xs.map(() => 0.5);
  const sorted = [...xs].sort((a, b) => a - b);
  return xs.map((x) => sorted.indexOf(x) / (xs.length - 1));
}

export interface FlowInput {
  /** the section's clips, in the order the build cast or the plan listed them */
  clips: readonly AssemblyClip[];
  /** where each clip starts (source frame), as the build picked it for its own slot */
  moments: readonly number[];
  /** how long each slot plays, timeline frames, in order */
  slots: readonly number[];
  /** source frames a timeline frame plays (the section's speed) */
  rate: number;
  /** the song's loudness in each slot (any positive scale); absent without a song */
  slotEnergy?: readonly number[];
  /** keep the first or the last shot where it is (the reel's first frame, its last) */
  keepFirst?: boolean;
  keepLast?: boolean;
  /** the shot before the section, as it ends (the cut into the section counts too) */
  before?: FlowEnd;
  /** other sections' stretches of each clip (source frames), which a moved start keeps clear of */
  used: ReadonlyMap<string, ReadonlyArray<readonly [number, number]>>;
  fps: number; W: number; H: number;
}

export interface FlowStats { eye?: number; flips: number }

export interface FlowResult {
  /** clip index for each slot */
  order: number[];
  /** the start (source frame) for each slot */
  inFrames: number[];
  cost: number;
  /** the cost of the build's own order and starts */
  was: number;
  /** median eye jump at the cuts that can be measured, and direction flips: the build's order, then this one */
  before: FlowStats;
  after: FlowStats;
}

/** Mean score of the clip's analysis windows over `len` frames from `s` (pickMoment's measure). */
function stretchScore(clip: AssemblyClip, s: number, len: number): number {
  const ws = clip.sourceAnalysis?.windows ?? [];
  return ws.reduce((sum, w) => sum + Math.max(0, Math.min(s + len, w.endFrame) - Math.max(s, w.startFrame)) * w.score, 0) / Math.max(1, len);
}

/** Starts the search may try for a clip: the build's own, and up to a second either way on an almost as good stretch. */
function startsFor(clip: AssemblyClip, m: number, len: number, input: FlowInput): number[] {
  if (clip.kind !== 'video' || clip.pinnedStartFrame !== undefined || clip.castFor) return [m];
  const step = Math.round(input.fps / 2);
  const bounds = [0, ...(clip.sourceAnalysis?.shotBoundariesFrame ?? []), clip.durationInFrames].sort((a, b) => a - b);
  const lo = bounds.filter((b) => b <= m).at(-1) ?? 0;
  const hi = (bounds.find((b) => b > m) ?? clip.durationInFrames) - len;
  const floor = stretchScore(clip, m, len) - SCORE_SLACK;
  const taken = input.used.get(clip.baseAssetId ?? clip.assetId) ?? [];
  const out = [m];
  for (const k of SHIFTS) {
    const s = m + k * step;
    if (s < lo || s > hi || stretchScore(clip, s, len) < floor || showsText(clip, s, len)) continue;
    if (taken.some(([u0, u1]) => s < u1 && s + len > u0)) continue;
    out.push(s);
  }
  return out;
}

function stats(ends: ReadonlyArray<{ start: FlowEnd; end: FlowEnd }>, before?: FlowEnd): FlowStats {
  const jumps: number[] = [];
  let n = 0;
  ends.forEach((e, k) => {
    const prev = k === 0 ? before : ends[k - 1]!.end;
    if (!prev) return;
    const j = eyeJump(prev, e.start);
    if (j !== undefined) jumps.push(j);
    if (flips(prev, e.start)) n += 1;
  });
  const sorted = jumps.sort((a, b) => a - b);
  return { ...(sorted.length ? { eye: Math.round(sorted[Math.floor(sorted.length / 2)]! * 100) / 100 } : {}), flips: n };
}

/** The order and starts of a section's shots with the cheapest cuts; the build's own order when nothing beats it. */
export function flowOrder(input: FlowInput): FlowResult {
  const { clips, moments, slots, rate, fps } = input;
  const n = clips.length;
  const cache = new Map<string, { start: FlowEnd; end: FlowEnd }>();
  const ends = (c: number, s: number, slot: number) => {
    const len = Math.max(1, Math.round(slots[slot]! * rate));
    const key = `${c}:${s}:${len}`;
    let e = cache.get(key);
    if (!e) {
      const clip = clips[c]!;
      // half a second each side, as the eye trace measures it after the build (shotTrace.ts), even on shorter shots
      const half = Math.round(fps / 2);
      // a clip shorter than its slot loops: its end is its own last half second
      const from = clip.kind === 'video' ? Math.max(0, Math.min(s, clip.durationInFrames - len)) : 0;
      const o = { fps, W: input.W, H: input.H };
      e = { start: flowEnd(clip, from, half, o), end: flowEnd(clip, Math.max(from, from + len - half), half, o) };
      cache.set(key, e);
    }
    return e;
  };
  // DIRECT's music term: a shot that moves a lot belongs where the song is loud, a calm one where it is quiet
  const energyOf = (c: number) => {
    const curve = clips[c]!.sourceAnalysis?.motionCurve;
    if (!curve || clips[c]!.kind !== 'video') return undefined;
    const len = Math.round(mean(slots) * rate);
    const i0 = Math.floor((moments[c]! / fps) * curve.hz), i1 = Math.max(i0 + 1, Math.ceil(((moments[c]! + len) / fps) * curve.hz));
    return mean(curve.values.slice(i0, i1));
  };
  const motion = clips.map((_, c) => energyOf(c));
  const music = input.slotEnergy && input.slotEnergy.length === slots.length && motion.every((x) => x !== undefined) ? ranks(input.slotEnergy) : undefined;
  const moves = music ? ranks(motion as number[]) : undefined;
  const slotCost = (c: number, s: number, slot: number) => (music && moves ? Math.abs(moves[c]! - music[slot]!) * W_ENERGY : 0)
    + (Math.abs(s - moments[c]!) / Math.round(fps / 2)) * W_SHIFT;
  const cutAt = (prev: FlowEnd | undefined, next: FlowEnd, slot: number) => (prev ? cutCost(prev, next, slots[slot]! / fps) : 0);

  // the build's own order and starts
  const own = clips.map((_, c) => ends(c, moments[c]!, c));
  let was = 0;
  own.forEach((e, k) => { was += cutAt(k === 0 ? input.before : own[k - 1]!.end, e.start, k) + slotCost(k, moments[k]!, k); });
  const identity: FlowResult = { order: clips.map((_, c) => c), inFrames: [...moments], cost: was, was, before: stats(own, input.before), after: stats(own, input.before) };
  if (n < 2) return identity;

  const maxLen = Math.round(Math.max(...slots) * rate);
  const starts = clips.map((clip, c) => startsFor(clip, moments[c]!, maxLen, input));
  type State = { order: number[]; ins: number[]; used: boolean[]; cost: number; end?: FlowEnd };
  let beam: State[] = [{ order: [], ins: [], used: new Array<boolean>(n).fill(false), cost: 0, ...(input.before ? { end: input.before } : {}) }];
  for (let slot = 0; slot < n; slot += 1) {
    const next = new Map<string, State>();
    for (const st of beam) {
      for (let c = 0; c < n; c += 1) {
        if (st.used[c]) continue;
        if (input.keepFirst && ((slot === 0) !== (c === 0))) continue;
        if (input.keepLast && ((slot === n - 1) !== (c === n - 1))) continue;
        for (const s of starts[c]!) {
          const e = ends(c, s, slot);
          const cost = st.cost + cutAt(st.end, e.start, slot) + slotCost(c, s, slot);
          const used = st.used.slice(); used[c] = true;
          // states with the same clips left and the same last shot cut on the same way: keep the cheapest
          const key = `${used.map(Number).join('')}|${c}:${s}`;
          const have = next.get(key);
          if (!have || cost < have.cost) next.set(key, { order: [...st.order, c], ins: [...st.ins, s], used, cost, end: e.end });
        }
      }
    }
    beam = [...next.values()].sort((a, b) => a.cost - b.cost).slice(0, BEAM);
  }
  const best = beam[0];
  // a new order only when it is clearly better: the same shots in a new order for a rounding's worth is churn
  if (!best || best.cost > was - 0.05) return identity;
  const after = best.order.map((c, slot) => ends(c, best.ins[slot]!, slot));
  return { order: best.order, inFrames: best.ins, cost: Math.round(best.cost * 100) / 100, was: Math.round(was * 100) / 100, before: identity.before, after: stats(after, input.before) };
}

/** Moves that play their clips one after another full frame, where the order of the shots can flow. */
export const FLOW_MOVES = new Set(['cut', 'flash-cuts', 'zoom-punch', 'postcard-band', 'match-cut']);

/** The song's loudness between two song seconds (mean over its beats there, or the beat playing at `from`). */
export function songLoudness(music: Pick<AssemblyMusic, 'beatTimesSec' | 'energyPerBeat'>, from: number, to: number): number | undefined {
  const e = music.energyPerBeat ?? [];
  const idx = music.beatTimesSec.flatMap((t, k) => (t >= from && t < to && e[k] !== undefined ? [k] : []));
  if (idx.length) return idx.reduce((sum, k) => sum + e[k]!, 0) / idx.length;
  const k = music.beatTimesSec.findLastIndex((t) => t <= from);
  return k >= 0 ? e[k] : undefined;
}

export interface SectionFlowInput {
  clips: AssemblyClip[];
  /** the section's first frame, the reel's frame size and rate, and the section's speed */
  start: number; fps: number; W: number; H: number; rate: number;
  used: FlowInput['used'];
  music?: Pick<AssemblyMusic, 'beatTimesSec' | 'energyPerBeat'>;
  /** where the song starts (song seconds at reel frame 0) */
  startSec: number;
  /** the plan named the clips (else the build cast them), and the section's order setting */
  listed: boolean;
  order?: 'flow' | 'as-listed';
  /** the reel's first section, its last */
  keepFirst: boolean; keepLast: boolean;
  /** every clip, to find the shot before the section, and that shot as built */
  allClips: readonly AssemblyClip[];
  before?: { startFrame: number; item: { sourceAssetId?: string; srcInFrame?: number; durationInFrames: number; playbackRate?: number } };
  /** builds the section once without keeping anything: each shot's clip, length and start, in order */
  dry: () => Array<{ assetId: string; frames: number; inFrame: number }>;
}

/**
 * A section's clips in the order that flows and the start chosen for each (by assetId), with the measure for the build
 * report; undefined when the move does not play each clip once in turn, the plan's order stands, or nothing is gained.
 * The plan's own order stands on slower cuts (it may tell the story); on fast ones (shots under FAST_SEC) nobody can
 * read an order, and a cast section has none.
 */
export function sectionFlow(o: SectionFlowInput): { clips: AssemblyClip[]; starts: Map<string, number>; report: { moved: number; eyeBefore?: number; eyeAfter?: number; flipsBefore: number; flipsAfter: number } } | undefined {
  const { clips, fps } = o;
  const calls = o.dry();
  if (calls.length !== clips.length || !calls.every((x, k) => x.assetId === clips[k]!.assetId)) return undefined;
  const slots = calls.map((x) => x.frames);
  const fast = [...slots].sort((a, b) => a - b)[Math.floor(slots.length / 2)]! <= fps * FAST_SEC;
  if (o.listed && !fast && o.order !== 'flow') return undefined;
  let at = o.start;
  const energy = o.music?.energyPerBeat ? slots.map((f) => { const a = at; at += f; return songLoudness(o.music!, o.startSec + a / fps, o.startSec + at / fps); }) : undefined;
  // the cut into the section counts when the shot before ends where it starts
  const prev = o.before && o.before.startFrame + o.before.item.durationInFrames === o.start ? o.before.item : undefined;
  const prevClip = prev && o.allClips.find((x) => x.assetId === prev.sourceAssetId);
  const half = Math.round(fps / 2);
  const before = prev && prevClip ? flowEnd(prevClip, Math.max(0, (prev.srcInFrame ?? 0) + Math.round(prev.durationInFrames * (prev.playbackRate ?? 1)) - half), half, { fps, W: o.W, H: o.H }) : undefined;
  const r = flowOrder({
    clips, moments: calls.map((x) => x.inFrame), slots, rate: o.rate, used: o.used, fps, W: o.W, H: o.H,
    ...(energy?.every((x) => x !== undefined) ? { slotEnergy: energy as number[] } : {}),
    ...(before ? { before } : {}),
    // the agent's first shot of the reel and its last are chosen on purpose
    keepFirst: o.keepFirst && o.listed, keepLast: o.keepLast && o.listed,
  });
  if (r.order.every((c, k) => c === k) && r.inFrames.every((f, k) => f === calls[k]!.inFrame)) return undefined;
  const starts = new Map<string, number>();
  // a start the build pinned (the plan's "#n@s", a person's first appearance) is never moved
  r.order.forEach((c, k) => { const clip = clips[c]!; if (clip.kind === 'video' && clip.pinnedStartFrame === undefined) starts.set(clip.assetId, r.inFrames[k]!); });
  return {
    clips: r.order.map((c) => clips[c]!), starts,
    report: { moved: r.order.filter((c, k) => c !== k).length, ...(r.before.eye !== undefined ? { eyeBefore: r.before.eye } : {}), ...(r.after.eye !== undefined ? { eyeAfter: r.after.eye } : {}), flipsBefore: r.before.flips, flipsAfter: r.after.flips },
  };
}
