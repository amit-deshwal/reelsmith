// RS-1290: text that follows something. Pure parts of a point track: the tracker's raw boxes (server/reelsmith/pointTrack.ts,
// Apple Vision's object tracker run both ways from the chosen frame) are checked for where the track was lost, smoothed,
// and turned into x/y keyframes on a text item, so the label keeps the offset it had from the thing on the chosen frame,
// and fades out where the track is lost instead of sticking.

/** A box in 0..1 of the source frame, top-left origin. */
export interface NormBox { x: number; y: number; w: number; h: number }

/** One tracked frame: source seconds, the box (absent when lost) and the tracker's confidence. */
export interface TrackSample { t: number; box?: NormBox; c: number }

export interface PointTrack {
  /** source second the box was chosen on */
  atSec: number;
  /** every tracked frame in time order, both sides of atSec */
  samples: TrackSample[];
  /** source seconds where the track was lost before / after atSec (absent: held to the span's end) */
  lostBefore?: number;
  lostAfter?: number;
}

/** Below this the tracker is guessing. Vision's tracker stays near 1 on a clear subject and falls to 0.3-0.6 once it drifts onto the background (a box chosen on the wrong scene read 0.3-0.6, clear tracks 0.92-0.96). */
export const MIN_CONFIDENCE = 0.5;
/** A step of the box's centre larger than this share of the frame between two samples (at ~15 per second) is a jump, not motion. */
export const MAX_STEP = 0.18;
/** The box growing or shrinking more than this between two samples is the tracker latching onto something else. */
export const MAX_SCALE_STEP = 1.6;

const centre = (b: NormBox) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/**
 * One side of a track (samples in the order they were tracked, starting at the chosen frame) cut at the first sample that
 * is lost, unsure, jumps or changes size too fast: that sample and everything after it lose their box.
 * Returns the index of the first lost sample (samples.length when none).
 */
export function cutAtLoss(side: TrackSample[]): number {
  for (let i = 1; i < side.length; i += 1) {
    const a = side[i - 1]!.box, b = side[i]!.box;
    const bad = !a || !b || side[i]!.c < MIN_CONFIDENCE
      || Math.hypot(centre(b).x - centre(a).x, centre(b).y - centre(a).y) > MAX_STEP
      || Math.max(b.w * b.h, 1e-9) / Math.max(a.w * a.h, 1e-9) > MAX_SCALE_STEP ** 2
      || Math.max(a.w * a.h, 1e-9) / Math.max(b.w * b.h, 1e-9) > MAX_SCALE_STEP ** 2
      || b.w <= 0.005 || b.h <= 0.005;
    if (bad) {
      for (let j = i; j < side.length; j += 1) delete side[j]!.box;
      return i;
    }
  }
  return side.length;
}

/** Joins the two sides (each starting at the chosen frame) into one track, with where each side was lost. */
export function joinSides(atSec: number, backward: TrackSample[], forward: TrackSample[]): PointTrack {
  const b = cutAtLoss(backward), f = cutAtLoss(forward);
  const samples = [...backward.slice(1).reverse(), ...forward];
  return {
    atSec, samples,
    ...(b < backward.length ? { lostBefore: backward[b]!.t } : {}),
    ...(f < forward.length ? { lostAfter: forward[f]!.t } : {}),
  };
}

/** The tracked centres with a centred moving average over `radius` samples each side (boxes jitter a pixel or two a frame).
 *  The window shrinks evenly at the ends, so a steady move is not pulled ahead or behind there. */
export function smoothCentres(track: PointTrack, radius = 2): Array<{ t: number; x: number; y: number; w: number; h: number }> {
  const kept = track.samples.filter((s) => s.box).map((s) => ({ t: s.t, ...centre(s.box!), w: s.box!.w, h: s.box!.h }));
  return kept.map((p, i) => {
    const r = Math.min(radius, i, kept.length - 1 - i);
    let x = 0, y = 0, w = 0, h = 0, n = 0;
    for (let j = i - r; j <= i + r; j += 1) { x += kept[j]!.x; y += kept[j]!.y; w += kept[j]!.w; h += kept[j]!.h; n += 1; }
    return { t: p.t, x: x / n, y: y / n, w: w / n, h: h / n };
  });
}

/** How far the label's offset from the thing may grow or shrink with the thing's size (a friend walking up to the camera). */
export const SIZE_RATIO: [number, number] = [0.5, 2.5];

/** A source point to where it is drawn on the canvas, 0..1 of the canvas (null when it is not on screen then). */
export type Project = (sourcePoint: { x: number; y: number }, sourceSec: number) => { x: number; y: number } | null;

export interface PinKey { frame: number; x: number; y: number }
export interface PinPlan {
  /** text item-local frames, x/y in the transform's units (percent of the canvas) */
  keys: PinKey[];
  /** opacity keyframes: fades where the track is lost (empty when the track holds over the whole text) */
  opacity: Array<{ frame: number; value: number }>;
  /** text-local frames the label follows the thing */
  followFrom: number;
  followTo: number;
  lostBefore: boolean;
  lostAfter: boolean;
}

/**
 * Keyframes that keep a text item at the offset it had from the tracked thing on the chosen frame, scaled with the thing's
 * size on screen (a label above a friend's head stays above it as they walk up to the camera; within SIZE_RATIO).
 * The label is drawn centred on the canvas moved by its x/y (text items and stickers fill or centre on the canvas), so on
 * the chosen frame it sits at 0.5 + base / 100.
 * `sourceSecAt(localFrame)` maps a text item-local frame to the source second the clip shows then (null when the clip is
 * not on screen). The text's own x/y (percent of canvas, `baseX`/`baseY`) is where it sits on the chosen frame.
 * `fadeFrames`: the label fades out over this many frames ending where the track is lost (and in again from the other side).
 */
export function pinKeyframes(
  track: PointTrack,
  textFrames: number,
  sourceSecAt: (localFrame: number) => number | null,
  project: Project,
  base: { x: number; y: number },
  opts: { every?: number; fadeFrames?: number } = {},
): PinPlan | { error: string } {
  const every = Math.max(1, opts.every ?? 2);
  const fade = Math.max(1, opts.fadeFrames ?? 6);
  const centres = smoothCentres(track);
  if (!centres.length) return { error: 'the tracker lost the thing on the chosen frame' };
  const anchorSrc = centres.reduce((best, p) => (Math.abs(p.t - track.atSec) < Math.abs(best.t - track.atSec) ? p : best));
  const anchor = project(anchorSrc, track.atSec);
  if (!anchor) return { error: 'the chosen point is not on screen at the chosen time' };
  // half a sample's step either side counts as tracked (the label holds the nearest sample there)
  const half = centres.length > 1 ? Math.abs(centres[1]!.t - centres[0]!.t) / 2 : 0;
  const first = centres[0]!.t - half, last = centres[centres.length - 1]!.t + half;
  const at = (t: number) => {
    // linear between the two samples around t
    let i = 0;
    while (i < centres.length - 1 && centres[i + 1]!.t < t) i += 1;
    const a = centres[i]!, b = centres[Math.min(i + 1, centres.length - 1)]!;
    const k = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0;
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, w: a.w + (b.w - a.w) * k, h: a.h + (b.h - a.h) * k };
  };
  // the thing's size on screen: the canvas distance between two corners of its box
  const sizeAt = (c: { x: number; y: number; w: number; h: number }, sec: number) => {
    const p = project({ x: c.x - c.w / 2, y: c.y - c.h / 2 }, sec), q = project({ x: c.x + c.w / 2, y: c.y + c.h / 2 }, sec);
    return p && q ? Math.hypot(q.x - p.x, q.y - p.y) : null;
  };
  const size0 = sizeAt(anchorSrc, track.atSec);
  const label0 = { x: 0.5 + base.x / 100, y: 0.5 + base.y / 100 };
  const off = { x: label0.x - anchor.x, y: label0.y - anchor.y };
  const keyAt = (f: number, sec: number): PinKey | null => {
    const c = at(sec);
    const p = project(c, sec);
    if (!p) return null;
    const size = size0 ? sizeAt(c, sec) : null;
    const k = size && size0 ? Math.max(SIZE_RATIO[0], Math.min(SIZE_RATIO[1], size / size0)) : 1;
    return { frame: f, x: round(base.x + (p.x + off.x * k - label0.x) * 100), y: round(base.y + (p.y + off.y * k - label0.y) * 100) };
  };
  const keys: PinKey[] = [];
  let followFrom = -1, followTo = -1;
  for (let f = 0; f < textFrames; f += 1) {
    const isEdge = f === 0 || f === textFrames - 1;
    const src = sourceSecAt(f);
    const inside = src !== null && src >= first - 1e-6 && src <= last + 1e-6;
    if (!inside) continue;
    if (followFrom < 0) followFrom = f;
    followTo = f;
    if (f % every !== 0 && !isEdge) continue;
    const key = keyAt(f, src!);
    if (key) keys.push(key);
  }
  if (followFrom < 0 || !keys.length) return { error: 'the text is not on screen while the clip shows the tracked thing' };
  // the frame just after the last followed one also gets a key, so the hold that follows is exact
  if (keys[keys.length - 1]!.frame !== followTo) {
    const src = sourceSecAt(followTo);
    const key = src !== null ? keyAt(followTo, src) : null;
    if (key) keys.push(key);
  }
  const lostBefore = followFrom > 0, lostAfter = followTo < textFrames - 1;
  const opacity: Array<{ frame: number; value: number }> = [];
  if (lostBefore) {
    opacity.push({ frame: Math.max(0, followFrom - 1), value: 0 }, { frame: Math.min(followTo, followFrom + fade - 1), value: 1 });
  }
  if (lostAfter) {
    const start = Math.max(followFrom, followTo - fade + 1);
    if (!opacity.length || opacity[opacity.length - 1]!.frame < start) opacity.push({ frame: start, value: 1 });
    opacity.push({ frame: Math.min(textFrames - 1, followTo + 1), value: 0 });
  }
  return { keys, opacity, followFrom, followTo, lostBefore, lostAfter };
}

const round = (v: number) => Math.round(v * 100) / 100;
