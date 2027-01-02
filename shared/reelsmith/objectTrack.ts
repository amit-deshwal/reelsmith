// RS-1320: an object of a shot, named in words ("the round sign", "red car") and followed through it. The server finds it
// (Grounding DINO) and masks it on every frame (SAM 2.1); the masks are saved in the person mattes' own format, so every
// cut-out effect reads them, and the boxes drive the joins between shots (src/reelsmith/shots/joins.ts).

/** A share of the source picture: x, y (top left), w, h. */
export type ObjectBox = [number, number, number, number];

export interface ObjectTrack {
  /** the masks' index, as a clip's props.rsObjectMatteSrc */
  src: string;
  phrase: string;
  /** masks a source second; boxes[i] is the source at fromFrame + i, in frames of this rate */
  rate: number;
  fromFrame: number;
  boxes: Array<ObjectBox | null>;
  /** how sure the finder was of the words (0..1) */
  score: number;
  /** share of its box the object covers: about 1 for a screen, 0.78 for a round sign */
  fill: number;
  /** RS-1327: its silhouette where it was found: OUTLINE x OUTLINE cells of its box, "1" where it is */
  outline?: string;
}
export const OUTLINE = 24;

/** The silhouette of a mask inside a box (shares of the mask). */
export function outlineOf(mask: Uint8Array, width: number, height: number, b: ObjectBox): string {
  let out = '';
  for (let r = 0; r < OUTLINE; r += 1) for (let c = 0; c < OUTLINE; c += 1) {
    const x = Math.min(width - 1, Math.floor((b[0] + ((c + 0.5) / OUTLINE) * b[2]) * width)), y = Math.min(height - 1, Math.floor((b[1] + ((r + 0.5) / OUTLINE) * b[3]) * height));
    out += mask[y * width + x]! > 127 ? '1' : '0';
  }
  return out;
}

/** A silhouette's outer shape, gaps and all closed (its convex hull): a mirror is often masked as a thin, broken rim without the people in it. */
function filled(outline: string): string {
  const N = OUTLINE, pts: Array<[number, number]> = [];
  for (let c = 0; c < N; c += 1) for (let r = 0; r < N; r += 1) if (outline[r * N + c] === '1') pts.push([c, r]);
  if (pts.length < 3) return outline;
  const side = (a: number[], b: number[], x: number, y: number) => (b[0]! - a[0]!) * (y - a[1]!) - (b[1]! - a[1]!) * (x - a[0]!);
  const chain = (list: typeof pts) => { const out: typeof pts = []; for (const p of list) { while (out.length > 1 && side(out.at(-2)!, out.at(-1)!, p[0], p[1]) <= 0) out.pop(); out.push(p); } return out.slice(0, -1); };
  const hull = [...chain(pts), ...chain([...pts].reverse())];
  return Array.from(outline, (_, i) => (hull.every((a, k) => side(a, hull[(k + 1) % hull.length]!, i % N, Math.floor(i / N)) >= 0) ? '1' : '0')).join('');
}

/**
 * How alike two silhouettes are once brought to one size about one middle (0..1, overlap over union). `aspect`: width
 * over height of each thing as seen. A round sign on a round mirror is over 0.9; a wheel from the front on one from the side 0.4.
 */
export function outlineLikeness(p: { outline: string; aspect: number; flip?: boolean }, q: { outline: string; aspect: number; flip?: boolean }): number {
  const a = { ...p, outline: filled(p.outline) }, b = { ...q, outline: filled(q.outline) };
  const share = (o: string) => Math.max(0.05, [...o].filter((v) => v === '1').length / o.length);
  // half width and height of each box when its silhouette has area 1
  const half = (t: typeof a) => { const h = Math.sqrt(1 / (share(t.outline) * t.aspect)); return [(h * t.aspect) / 2, h / 2] as const; };
  const ha = half(a), hb = half(b), W = Math.max(ha[0], hb[0]), H = Math.max(ha[1], hb[1]), N = 48;
  const on = (t: typeof a, h: readonly [number, number], x: number, y: number) => {
    const u = ((t.flip ? -x : x) / h[0] + 1) / 2, v = (y / h[1] + 1) / 2;
    return u >= 0 && u < 1 && v >= 0 && v < 1 && t.outline[Math.floor(v * OUTLINE) * OUTLINE + Math.floor(u * OUTLINE)] === '1';
  };
  let both = 0, any = 0;
  for (let i = 0; i < N; i += 1) for (let j = 0; j < N; j += 1) {
    const x = ((i + 0.5) / N * 2 - 1) * W, y = ((j + 0.5) / N * 2 - 1) * H, inA = on(a, ha, x, y), inB = on(b, hb, x, y);
    if (inA && inB) both += 1;
    if (inA || inB) any += 1;
  }
  return any ? both / any : 0;
}

/** RS-1334: a piece of a scene without holes or specks, drawn with the things in `with` and less those in `without`. */
export interface SolidPiece { with: string[]; without: string[]; /** a window or mirror the last shot is seen through: its rim alone is filled in */ opening?: true }
export interface ObjectTrackRequest { src: string; phrase: string; fromSec: number; toSec: number; rate: number; box?: ObjectBox; atSec?: number; solid?: SolidPiece }

/** The object's box at a source second: the nearest frame that shows it, within `reach` seconds. */
export function boxAt(track: ObjectTrack, sec: number, reach = 0.4): ObjectBox | null {
  const i = Math.round(sec * track.rate) - track.fromFrame;
  const max = Math.ceil(reach * track.rate);
  for (let d = 0; d <= max; d += 1) {
    const before = track.boxes[i - d], after = track.boxes[i + d];
    if (before) return before;
    if (after) return after;
  }
  return null;
}

/** The box averaged over a few frames each side, so a join that follows it does not tremble with the mask's edge. */
export function steadyBoxAt(track: ObjectTrack, sec: number, spread = 2): ObjectBox | null {
  const at = boxAt(track, sec);
  if (!at) return null;
  const near: ObjectBox[] = [];
  const i = Math.round(sec * track.rate) - track.fromFrame;
  for (let d = -spread; d <= spread; d += 1) { const b = track.boxes[i + d]; if (b) near.push(b); }
  if (near.length < 2) return at;
  return [0, 1, 2, 3].map((k) => near.reduce((n, b) => n + b[k]!, 0) / near.length) as ObjectBox;
}

export type ObjectModelStatus = { state: 'installed' | 'absent' | 'installing' | 'error'; note?: string };
