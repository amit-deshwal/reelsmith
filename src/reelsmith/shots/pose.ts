// RS-1320: where a shot's picture sits in the frame, frame by frame, and the maths of the joins between shots. A pose is
// the layer's scale and offset (canvas pixels) on the contain-fit canvas (see director/coverBox.ts). Everything is pure.
import type { ObjectBox } from '../../../shared/reelsmith/objectTrack';
import type { Keyframe } from '../../editor/types';

export interface Pose { s: number; x: number; y: number; /** degrees, clockwise, about the canvas middle moved by x and y */ r?: number }
export interface Rect { x: number; y: number; w: number; h: number }
/** the picture's size on the canvas at scale 1 (contain fit), whether it is mirrored, and the part inside baked-in black bars */
export interface Picture { w: number; h: number; flip?: boolean; content?: ObjectBox }
export interface Frame { W: number; H: number }

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** scale moves by ratio, so a zoom keeps one speed */
export const zoomLerp = (a: number, b: number, t: number) => a * (b / a) ** t;
export const easeIn = (t: number) => t ** 3;
export const easeOut = (t: number) => 1 - (1 - t) ** 3;
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

export function pictureOn(f: Frame, width: number, height: number, flip?: boolean, content?: ObjectBox): Picture {
  const k = width > 0 && height > 0 ? Math.min(f.W / width, f.H / height) : 1;
  return { w: (width || f.W) * k, h: (height || f.H) * k, ...(flip ? { flip } : {}), ...(content ? { content } : {}) };
}
/** The part of the picture that may be shown: its size at scale 1, and its middle from the picture's. */
const shown = (p: Picture) => { const [mx, my] = p.content ? middle(p, p.content) : [0, 0]; return { w: p.w * (p.content?.[2] ?? 1), h: p.h * (p.content?.[3] ?? 1), x: mx * p.w, y: my * p.h }; };
export const coverScale = (f: Frame, p: Picture) => { const c = shown(p); return Math.max(f.W / c.w, f.H / c.h); };

const middle = (p: Picture, b: ObjectBox): [number, number] => {
  const cx = b[0] + b[2] / 2 - 0.5;
  return [p.flip ? -cx : cx, b[1] + b[3] / 2 - 0.5];
};

/** Where a box of the picture lands on the canvas. */
export function boxOnCanvas(f: Frame, p: Picture, pose: Pose, b: ObjectBox): Rect {
  const [mx, my] = middle(p, b);
  const w = b[2] * p.w * pose.s, h = b[3] * p.h * pose.s;
  return { x: f.W / 2 + pose.x + mx * p.w * pose.s - w / 2, y: f.H / 2 + pose.y + my * p.h * pose.s - h / 2, w, h };
}

/** The pose that puts a box's middle at a canvas point at scale s. */
export function poseFor(f: Frame, p: Picture, b: ObjectBox, s: number, cx: number, cy: number): Pose {
  const [mx, my] = middle(p, b);
  return { s, x: cx - f.W / 2 - mx * p.w * s, y: cy - f.H / 2 - my * p.h * s };
}

/** The pose moved (never scaled down past cover) so no edge of the picture shows. */
export function keepCovered(f: Frame, p: Picture, pose: Pose): Pose {
  const s = Math.max(pose.s, coverScale(f, p)), c = shown(p);
  const rx = Math.max(0, (c.w * s - f.W) / 2), ry = Math.max(0, (c.h * s - f.H) / 2);
  return { s, x: clamp(pose.x, -rx - c.x * s, rx - c.x * s), y: clamp(pose.y, -ry - c.y * s, ry - c.y * s) };
}

/** Where a box's middle may sit at scale s with the picture still covering the frame, on each axis (null: it cannot). */
function reach(f: Frame, p: Picture, b: ObjectBox, s: number): { x: [number, number]; y: [number, number] } | null {
  const c = shown(p), rx = (c.w * s - f.W) / 2, ry = (c.h * s - f.H) / 2;
  if (rx < -0.01 || ry < -0.01) return null;
  const [mx, my] = middle(p, b);
  const ax = f.W / 2 + (mx * p.w - c.x) * s, ay = f.H / 2 + (my * p.h - c.y) * s;
  return { x: [ax - rx, ax + rx], y: [ay - ry, ay + ry] };
}

export interface Meeting { a: Pose; b: Pose; cx: number; cy: number; size: number }

/**
 * Where two things meet at a match cut: the same middle and the same size on the canvas in both shots, as near the middle
 * of the frame and as small (so as sharp) as both pictures allow without showing an edge.
 */
export function meet(f: Frame, pa: Picture, ba: ObjectBox, pb: Picture, bb: ObjectBox, least = 1.05): Meeting {
  const unit = (p: Picture, b: ObjectBox) => Math.max(1, Math.sqrt(b[2] * p.w * b[3] * p.h));
  const ua = unit(pa, ba), ub = unit(pb, bb);
  let size = Math.max(least * Math.min(f.W, f.H), ua * coverScale(f, pa), ub * coverScale(f, pb));
  for (let k = 0; k < 60; k += 1, size *= 1.05) {
    const ra = reach(f, pa, ba, size / ua), rb = reach(f, pb, bb, size / ub);
    if (!ra || !rb) continue;
    const x: [number, number] = [Math.max(ra.x[0], rb.x[0]), Math.min(ra.x[1], rb.x[1])];
    const y: [number, number] = [Math.max(ra.y[0], rb.y[0]), Math.min(ra.y[1], rb.y[1])];
    if (x[0] > x[1] || y[0] > y[1]) continue;
    const cx = clamp(f.W / 2, ...x), cy = clamp(f.H / 2, ...y);
    // a meeting point off the frame would match two things nobody sees
    if (cx < 0 || cx > f.W || cy < 0 || cy > f.H) continue;
    return { a: poseFor(f, pa, ba, size / ua, cx, cy), b: poseFor(f, pb, bb, size / ub, cx, cy), cx, cy, size };
  }
  const cx = f.W / 2, cy = f.H / 2;
  return { a: keepCovered(f, pa, poseFor(f, pa, ba, size / ua, cx, cy)), b: keepCovered(f, pb, poseFor(f, pb, bb, size / ub, cx, cy)), cx, cy, size };
}

/** Between the shot's own pose and one that holds a (moving) box at a canvas point and scale: t 0 its own, 1 held. */
export function towards(f: Frame, p: Picture, own: Pose, box: ObjectBox, held: { s: number; cx: number; cy: number }, t: number): Pose {
  const at = boxOnCanvas(f, p, own, box);
  const s = zoomLerp(own.s, held.s, t);
  return keepCovered(f, p, poseFor(f, p, box, s, lerp(at.x + at.w / 2, held.cx, t), lerp(at.y + at.h / 2, held.cy, t)));
}

/** The scale at which the solid part of a thing covers the whole frame (its box's middle at the frame's middle). */
export function fillScale(f: Frame, p: Picture, b: ObjectBox, fill: number): number {
  // a screen is solid almost to its edges; a round sign only to the square inside it
  const solid = fill >= 0.92 ? 0.94 : fill >= 0.72 ? 0.68 : 0.55;
  return Math.max(f.W / (b[2] * p.w * solid), f.H / (b[3] * p.h * solid));
}

/** The pose that covers a rectangle of the canvas with a picture, showing the same part of it as its own pose does. */
export function coverRect(f: Frame, p: Picture, own: Pose, r: Rect): Pose {
  const c = shown(p), s = Math.max(r.w / c.w, r.h / c.h);
  const slackX = c.w * own.s - f.W, slackY = c.h * own.s - f.H;
  const u = slackX > 0.5 ? (own.x + c.x * own.s) / slackX : 0, v = slackY > 0.5 ? (own.y + c.y * own.s) / slackY : 0;
  return { s, x: r.x + r.w / 2 - f.W / 2 + u * (c.w * s - r.w) - c.x * s, y: r.y + r.h / 2 - f.H / 2 + v * (c.h * s - r.h) - c.y * s };
}

/** The part of a rectangle inside the frame, a little larger so no gap shows at a soft edge. */
export function inFrame(f: Frame, r: Rect, margin = 6): Rect {
  const x0 = clamp(r.x - margin, 0, f.W), y0 = clamp(r.y - margin, 0, f.H), x1 = clamp(r.x + r.w + margin, 0, f.W), y1 = clamp(r.y + r.h + margin, 0, f.H);
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/** Fewest keyframes that keep a per-frame curve within `tol` (Douglas-Peucker on straight segments). */
export function thin(values: number[], tol: number): Keyframe[] {
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  const keep = new Set([0, values.length - 1]);
  const split = (a: number, b: number) => {
    let worst = 0, at = -1;
    for (let i = a + 1; i < b; i += 1) {
      const d = Math.abs(values[i]! - lerp(values[a]!, values[b]!, (i - a) / (b - a)));
      if (d > worst) { worst = d; at = i; }
    }
    if (at >= 0 && worst > tol) { keep.add(at); split(a, at); split(at, b); }
  };
  if (values.length > 2) split(0, values.length - 1);
  return [...keep].sort((x, y) => x - y).map((frame) => ({ frame, value: r(values[frame]!) }));
}

/** Per-frame poses as the item's keyframes. */
export function poseKeyframes(f: Frame, poses: Pose[], flip?: boolean, opacity?: number[]): Record<'x' | 'y' | 'scaleX' | 'scaleY', Keyframe[]> & { rotation?: Keyframe[]; opacity?: Keyframe[] } {
  return {
    x: thin(poses.map((p) => (p.x / f.W) * 100), 0.02), y: thin(poses.map((p) => (p.y / f.H) * 100), 0.02),
    scaleX: thin(poses.map((p) => (flip ? -p.s : p.s)), 0.0008), scaleY: thin(poses.map((p) => p.s), 0.0008),
    ...(opacity ? { opacity: thin(opacity, 0.01) } : {}),
    ...(poses.some((p) => p.r) ? { rotation: thin(poses.map((p) => p.r ?? 0), 0.1) } : {}),
  };
}

/** A pose turned by `deg` about a canvas point, so the thing there spins in place. */
export function turnedAbout(f: Frame, pose: Pose, cx: number, cy: number, deg: number): Pose {
  const a = (deg * Math.PI) / 180, qx = cx - f.W / 2, qy = cy - f.H / 2, dx = pose.x - qx, dy = pose.y - qy;
  return { s: pose.s, x: qx + dx * Math.cos(a) - dy * Math.sin(a), y: qy + dx * Math.sin(a) + dy * Math.cos(a), r: (pose.r ?? 0) + deg };
}

/** Where a layer is: its middle (shares of the frame), its width as a share of the frame's, its turn. */
export interface Place { x: number; y: number; size: number; turn: number }
/** The place at a frame, moved on from the first by quick moves that start on their own frames. */
export function placeAt(first: Place, moves: ReadonlyArray<{ frame: number; to: Partial<Place> }>, frame: number, quick: number): Place {
  let at = first;
  for (const m of moves) {
    if (frame < m.frame) break;
    const t = easeOut(clamp((frame - m.frame + 1) / quick, 0, 1)), to = { ...at, ...m.to };
    at = { x: lerp(at.x, to.x, t), y: lerp(at.y, to.y, t), size: zoomLerp(at.size, to.size, t), turn: lerp(at.turn, to.turn, t) };
  }
  return at;
}
