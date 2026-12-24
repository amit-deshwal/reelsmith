// What is under a line on screen: the shots (first, then the longest), the moments each is looked at, and where a rect of
// each picture lands on the canvas. Shared by clearOfPeople.ts (heads) and lineLayout.ts (bodies, brightness). Clips that
// play inside a window graphic (before / after, film strip, the finale's big windows: postcardGraphics.ts) are looked at
// too: until 2026-12-22 a line over one was placed as if nobody were in the picture.
import type { AtomicAction } from '../../editor/reducerActions';
import { focusBand, scaleRange } from '../titleClear';
import { POSTCARD_GRAPHIC_CODE, type GraphicSource, type GraphicWindow, type Rect, type WindowKey } from '../postcardGraphics';
import type { AimShot } from './graphics';

export type Add = Extract<AtomicAction, { type: 'add' }>;
export type Canvas = { width: number; height: number };
export type ShotAsset = { id: string; src: string; kind: string; width?: number; height?: number };
type Frac = { x: number; y: number; w: number; h: number };

/** A rect of a picture on the canvas (fractions): its span side to side, top to bottom (over a zoom), its height at mid zoom. */
export interface Landed { x: [number, number]; y: [number, number]; h: number }
/** One look: a moment of a shot, and where a rect of its picture lands. `item` is the clip drawn there (none in a window). */
export interface Look { shot: AimShot; key: string; item?: Add['item']; on: (r: Frac) => Landed | null }

/** Where a picture rect lands horizontally on the canvas (the x of focusBand). */
export function spanX(item: Add['item'], canvas: Canvas, r: { x: number; w: number }): [number, number] | null {
  const { width: w, height: h } = item as { width?: number; height?: number };
  if (!(w && h)) return null;
  const t = (item as { transform?: { x?: number } }).transform;
  const centre = canvas.width / 2 + ((t?.x ?? 0) / 100) * canvas.width;
  // a zooming shot (scale keyframes) spans every position from its smallest scale to its largest
  const at = (scale: number): [number, number] => {
    const drawn = Math.min(canvas.width / w, canvas.height / h) * w * scale;
    const left = centre - drawn / 2;
    return [(left + r.x * drawn) / canvas.width, (left + (r.x + r.w) * drawn) / canvas.width];
  };
  const [lo, hi] = scaleRange(item as never, 'x');
  const a = at(lo);
  const b = at(hi);
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
}

/**
 * The moments (timeline frames) a shot is looked at while a line is on it: about one a second, four at most. One look at
 * the middle missed people who walk under a held line ("NEXT YEAR." on a man's face in the closing hold, 2026-12-22).
 * The reel's first frame is looked at as well: it is the cover and what a scroller sees, and in the Goa club reel of
 * 2026-12-24 the camera swung off a man's face within half a second, so the middle showed the line clear of the eye it
 * opened on (RS-1319).
 */
export function lookFrames(from: number, to: number, fps: number): number[] {
  const n = Math.max(1, Math.min(4, Math.round((to - from) / fps)));
  const looks = Array.from({ length: n }, (_, i) => Math.min(to - 1, Math.round(from + ((i + 0.5) / n) * (to - from))));
  return from === 0 && looks[0]! > 0 ? [0, ...looks] : looks;
}

/** A window smaller than this share of the canvas is a tile: its faces are too small to lay a line around. */
const WINDOW_SHARE = 0.15;
const lerp = (a: Rect, b: Rect, q: number) => a.map((v, i) => v + (b[i]! - v) * q) as Rect;

/** The window's rect and the rect its picture is laid on, at graphic second g (as POSTCARD_GRAPHIC_CODE draws them). */
function windowAt(keys: readonly WindowKey[], g: number): { win: Rect; anchor: Rect; opacity: number } {
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1]!.t <= g) i++;
  const a = keys[i]!, b = keys[Math.min(i + 1, keys.length - 1)]!;
  const raw = b.t > a.t ? Math.max(0, Math.min(1, (g - a.t) / (b.t - a.t))) : 0;
  const q = a.linear ? raw : raw * raw * (3 - 2 * raw);
  return { win: lerp(a.win, b.win, q), anchor: lerp(a.anchor ?? a.win, b.anchor ?? b.win, q), opacity: (a.opacity ?? 1) + ((b.opacity ?? 1) - (a.opacity ?? 1)) * q };
}

/** Where a source's whole picture is drawn (canvas px) for a window. */
function pictureIn(s: GraphicSource, cover: GraphicWindow['cover'], a: Rect, W: number, H: number): Rect {
  const f = s.focus ?? [0.5, 0.5];
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const k = cover === 'window' ? Math.max(a[2] / Math.max(1, s.width), a[3] / Math.max(1, s.height)) : Math.max(W / Math.max(1, s.width), H / Math.max(1, s.height));
  const pw = s.width * k, ph = s.height * k;
  return cover === 'window'
    ? [clamp(a[0] + a[2] / 2 - f[0] * pw, a[0] + a[2] - pw, a[0]), clamp(a[1] + a[3] / 2 - f[1] * ph, a[1] + a[3] - ph, a[1]), pw, ph]
    : [a[0] + (a[2] - pw) / 2 + (0.5 - f[0]) * (pw - W), a[1] + (a[3] - ph) / 2 + (0.5 - f[1]) * (ph - H), pw, ph];
}

function windowLooks(add: Add, canvas: Canvas, fps: number, frame: number): Look[] {
  const { sources = {}, windows = [] } = (add.item.props ?? {}) as { sources?: Record<string, GraphicSource>; windows?: GraphicWindow[] };
  const { width: W, height: H } = canvas;
  const g = (frame - (add.startFrame ?? 0)) / fps;
  return windows.flatMap((w): Look[] => {
    const s = w.s === null ? undefined : sources[w.s];
    if (!s?.src || g < w.from || g >= w.to || !w.keys.length) return [];
    const { win, anchor, opacity } = windowAt(w.keys, g);
    if (opacity < 0.3 || win[2] * win[3] < WINDOW_SHARE * W * H) return [];
    const p = pictureIn(s, w.cover, anchor, W, H);
    const shot: AimShot = { src: s.src, kind: s.kind, sec: s.kind === 'image' ? 0 : s.inSec + Math.max(0, g - (s.fromSec || 0)), width: s.width, height: s.height };
    return [{ shot, key: `${shot.src}@${shot.sec.toFixed(1)}`, on: (r) => {
      // only what the window shows of it
      const x0 = Math.max(win[0], p[0] + r.x * p[2]), x1 = Math.min(win[0] + win[2], p[0] + (r.x + r.w) * p[2]);
      const y0 = Math.max(win[1], p[1] + r.y * p[3]), y1 = Math.min(win[1] + win[3], p[1] + (r.y + r.h) * p[3]);
      return x1 > x0 && y1 > y0 ? { x: [x0 / W, x1 / W], y: [y0 / H, y1 / H], h: (r.h * p[3]) / H } : null;
    } }];
  });
}

const isWindows = (item: Add['item']) => item.kind === 'motion-graphic' && (item as { code?: unknown }).code === POSTCARD_GRAPHIC_CODE;
/** The clips and window graphics of a build, for looksUnder. */
export const picturesOf = (actions: readonly AtomicAction[]): Add[] => actions.filter((a): a is Add => a.type === 'add'
  && (a.item.kind === 'video' || a.item.kind === 'image' || isWindows(a.item)) && (a.item.props as { rsSection?: unknown } | undefined)?.rsSection !== 'canvas');

/** The looks under [start, end): in the first shot, then the longest of the rest, `shots` at most. */
export function looksUnder(pictures: readonly Add[], byId: ReadonlyMap<string, ShotAsset>, canvas: Canvas, fps: number, start: number, end: number, shots: number): Look[] {
  const all = pictures
    .map((v) => ({ v, from: Math.max(start, v.startFrame ?? 0), to: Math.min(end, (v.startFrame ?? 0) + v.item.durationInFrames) }))
    .filter((x) => x.to > x.from)
    .sort((a, b) => a.from - b.from || (b.to - b.from) - (a.to - a.from));
  const picked = [...all.slice(0, 1), ...all.slice(1).sort((a, b) => (b.to - b.from) - (a.to - a.from))].slice(0, shots);
  return picked.flatMap(({ v, from, to }): Look[] => {
    if (isWindows(v.item)) return lookFrames(from, to, fps).flatMap((frame) => windowLooks(v, canvas, fps, frame));
    const item = v.item;
    const asset = byId.get(String(item.sourceAssetId ?? ''));
    // the file the clip plays: a steadied or reversed copy counts srcInFrame from its own start (the original at that
    // frame is another moment), and a reversed one is no longer tied to its asset
    const file = item.src || asset?.src, width = item.width || asset?.width, height = item.height || asset?.height;
    if (!file || !width || !height) return [];
    const kind = item.kind === 'image' ? 'image' as const : 'video' as const;
    return (kind === 'image' ? [from] : lookFrames(from, to, fps)).map((frame) => {
      const src = (item.srcInFrame ?? 0) + (frame - (v.startFrame ?? 0)) * (item.playbackRate ?? 1);
      const shot: AimShot = { src: file, kind, sec: kind === 'image' ? 0 : src / fps, width, height };
      return { shot, key: `${shot.src}@${shot.sec.toFixed(1)}`, item, on: (r) => {
        const x = spanX(item, canvas, r), y = focusBand(item as never, canvas, r), m = focusBand(item as never, canvas, r, false);
        return x && y ? { x, y, h: m ? m[1] - m[0] : 0 } : null;
      } };
    });
  });
}
