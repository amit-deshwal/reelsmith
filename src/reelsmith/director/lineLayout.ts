// RS-1303: every line laid out against everything on screen with it, after the build. clearOfPeople.ts keeps lines off
// heads; three defects it does not see were a third of what the critique named in the 54 December runs (text on a
// person 61, unreadable 54, off frame or on another line 18):
//   - a line across bodies: "the hook line lies across the friends doing push-ups" (clear of their heads, on their chests);
//   - a line on another line or on the chapter bars' label: "the date line and Around Delhi? print on top of each other",
//     "the place name runs under the chapter label";
//   - a line nobody can read: black words on a dimmed row, thin white type on bright sand.
// Here each line, in the order they start, is moved to the nearest height clear of the lines and chapter bars on screen
// with it and of the heads under it, and off the bodies when a clear height is near; then the picture behind it is
// measured (captionScrim.ts) and dark words over a dark picture turn white, light words over a bright or busy one get an
// outline and a shadow. A line the plan placed itself (x/y) moves only off another line.
import type { AtomicAction } from '../../editor/reducerActions';
import { safeRect } from '../safeZone';
import { focusBand } from '../titleClear';
import { drawnRect, type ShotLooker } from '../captionPlace';
import { needsScrim, pictureStats, type PictureStats, type Pixels } from '../captionScrim';
import { headOf, type FoundPerson } from './aimMarkers';
import type { AimShot } from './graphics';
import { lineBox, spanX, type LineBox, type ShotAsset } from './clearOfPeople';

type Add = Extract<AtomicAction, { type: 'add' }>;
type Canvas = { width: number; height: number };
/** a region of the canvas, as fractions */
export interface Band { x: readonly [number, number]; y: readonly [number, number] }

/** room kept between two lines on screen together (of the canvas height) */
const GAP = 0.012;
/** room kept round a head when a line moves for another reason (clearOfPeople keeps more when it can) */
const HEAD_MARGIN = 0.02;
/** a line with this share of its box on people's bodies sits on them */
export const BODY_SHARE = 0.3;
/** how far (of the canvas height) a line moves to get off bodies; further reads as a different layout */
const BODY_SHIFT = 0.3;
/** frames two lines must share to count as on screen together (one leaving as the next enters does not) */
const TOGETHER_FRAMES = 6;
/** pictures looked at per pass (each a seek and the detectors, ~0.2 s) and per line */
const MAX_LOOKS = 24;
const SHOTS_PER_LINE = 3;

/** The chapter bars and their label (graphicsTravel.ts CHAPTER_BAR_CODE), as a band of the canvas. */
export function chapterBand(canvas: Canvas): Band {
  const { width: W, height: H } = canvas;
  const S = Math.min(W, H);
  const tall = H > W * 1.2;
  const y = H * (tall ? 0.14 : 0.06);
  const fs = S * (tall ? 0.044 : 0.034);
  return { x: [0.05, 0.95], y: [(y - 0.01 * H) / H, (y + Math.max(4, S * 0.006) + fs * 0.75 + fs * 1.3) / H] };
}

const across = (b: Pick<LineBox, 'x0' | 'x1'>, o: Band) => o.x[1] > b.x0 && o.x[0] < b.x1;
const onAt = (b: Pick<LineBox, 'x0' | 'x1' | 'half'>, c: number, o: Band) => across(b, o) && c + b.half > o.y[0] && c - b.half < o.y[1];

/** Share of the line's box (at centre c) on the bands (overlaps between bands counted once per column of the grid). */
export function shareOn(b: Pick<LineBox, 'x0' | 'x1' | 'half'>, c: number, bands: readonly Band[]): number {
  const n = 16;
  let hit = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = b.x0 + ((i + 0.5) / n) * (b.x1 - b.x0), y = c - b.half + ((j + 0.5) / n) * 2 * b.half;
    if (bands.some((o) => x >= o.x[0] && x <= o.x[1] && y >= o.y[0] && y <= o.y[1])) hit++;
  }
  return hit / (n * n);
}

/**
 * Where a line goes (its centre), or null to leave it. hard: never under it (other lines, chapter bars, heads); bodies:
 * kept off when a height within BODY_SHIFT is clear of them. Pinned lines move only off hard bands.
 */
export function placeLine(b: Pick<LineBox, 'x0' | 'x1' | 'half' | 'centre' | 'pinned'>, hard: readonly Band[], bodies: readonly Band[], safe: { top: number; bottom: number }): { centre: number } | { stuck: true } | null {
  const clear = (c: number) => !hard.some((o) => onAt(b, c, o));
  const onBodies = (c: number) => shareOn(b, c, bodies.filter((o) => across(b, o))) > BODY_SHARE;
  const hereClear = clear(b.centre);
  if (hereClear && (b.pinned || !onBodies(b.centre))) return null;
  const inside = (c: number) => c - b.half >= safe.top - 1e-9 && c + b.half <= safe.bottom + 1e-9;
  const candidates = [...hard, ...bodies].filter((o) => across(b, o)).flatMap((o) => [o.y[0] - b.half - 1e-4, o.y[1] + b.half + 1e-4])
    .filter((c) => inside(c) && clear(c))
    .sort((x, y) => Math.abs(x - b.centre) - Math.abs(y - b.centre));
  if (!hereClear) {
    // off another line first; off bodies too when that costs no more than BODY_SHIFT over the nearest clear height
    const near = candidates[0];
    if (near === undefined) return { stuck: true };
    const offBodies = b.pinned ? undefined : candidates.find((c) => !onBodies(c) && Math.abs(c - b.centre) <= Math.abs(near - b.centre) + BODY_SHIFT);
    return { centre: offBodies ?? near };
  }
  const offBodies = candidates.find((c) => !onBodies(c) && Math.abs(c - b.centre) <= BODY_SHIFT);
  return offBodies === undefined ? null : { centre: offBodies };
}

/** Luma 0..1 of a CSS colour (#rgb, #rrggbb(aa), rgb(a)), or undefined. */
export function colourLuma(css: unknown): number | undefined {
  const s = String(css ?? '').trim().toLowerCase();
  let rgb: number[] | undefined;
  const hex = /^#([0-9a-f]{3,8})$/.exec(s)?.[1];
  if (hex) rgb = hex.length < 6 ? [...hex.slice(0, 3)].map((h) => parseInt(h + h, 16)) : [0, 2, 4].map((k) => parseInt(hex.slice(k, k + 2), 16));
  const fn = /^rgba?\(([^)]+)\)$/.exec(s)?.[1];
  if (fn) rgb = fn.split(/[\s,/]+/).slice(0, 3).map(Number);
  if (!s) return undefined;
  if (s === 'white') return 1;
  if (s === 'black') return 0;
  if (!rgb || rgb.some((v) => !Number.isFinite(v))) return undefined;
  return (0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!) / 255;
}

/** Below this the words are dark, above LIGHT light. */
const DARK = 0.35, LIGHT = 0.6;
/** a picture this dark (mean luma) does not show dark words */
const DARK_PICTURE = 0.42;

/**
 * What a line needs to be read over this picture: white words (dark words on a dark picture), an outline and shadow
 * (light words over a bright or busy one), or nothing. Patches the item's props; returns what it changed.
 */
export function readableProps(item: Add['item'], stats: PictureStats | null): { props: Record<string, unknown>; change: 'white' | 'outline' } | null {
  if (!stats) return null;
  const props = (item.props ?? {}) as Record<string, unknown>;
  const luma = colourLuma(props.color);
  if (luma === undefined) return null;
  if (luma < DARK && stats.luma < DARK_PICTURE) return { props: { ...props, color: '#ffffff' }, change: 'white' };
  if (luma <= LIGHT || !needsScrim(stats)) return null;
  const size = Number(props.fontSize ?? 96);
  const width = Math.max(2, Math.round(size * 0.05));
  if (item.kind === 'motion-graphic') {
    const stroke = props.stroke as { width?: number } | undefined;
    const bold = Number(props.fontWeight ?? 700) < 600;
    if ((stroke?.width ?? 0) >= width * 0.8 && props.shadow && !bold) return null;
    return { props: { ...props, stroke: { width: Math.max(width, stroke?.width ?? 0), color: '#000000cc' }, shadow: true, ...(bold ? { fontWeight: 700 } : {}) }, change: 'outline' };
  }
  if (Number(props.strokeWidth ?? 0) >= width * 0.8 && props.shadow) return null;
  return {
    props: { ...props, strokeWidth: Math.max(width, Number(props.strokeWidth ?? 0)), strokeColor: props.strokeColor ?? '#000000cc', shadow: props.shadow ?? { color: '#000000b0', blurPx: 14, dx: 0, dy: 3 } },
    change: 'outline',
  };
}

const toPicture = (d: { x: number; y: number; w: number; h: number }, r: { x: number; y: number; w: number; h: number }) => ({ x: (r.x - d.x) / d.w, y: (r.y - d.y) / d.h, w: r.w / d.w, h: r.h / d.h });

/** Lays out every line (moves, colour, outline) in place. Returns notes for the agent. */
export async function layoutLines(actions: AtomicAction[], assets: readonly ShotAsset[], canvas: Canvas, fps: number, look: ShotLooker): Promise<string[]> {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const visuals = actions.filter((a): a is Add => a.type === 'add' && (a.item.kind === 'video' || a.item.kind === 'image')
    && (a.item.props as { rsSection?: unknown } | undefined)?.rsSection !== 'canvas');
  const safeR = safeRect(canvas);
  const safe = { top: safeR.y / canvas.height, bottom: (safeR.y + safeR.h) / canvas.height };
  const chapters = actions.filter((a): a is Add => a.type === 'add' && (a.item.props as { rsGraphic?: unknown } | undefined)?.rsGraphic === 'chapter-bar')
    .map((a) => ({ from: a.startFrame ?? 0, to: (a.startFrame ?? 0) + a.item.durationInFrames, band: chapterBand(canvas) }));
  const looks = new Map<string, Promise<Awaited<ReturnType<ShotLooker>>>>();
  /** The pictures under [start, end): the first shot, then the longest; their heads and bodies as canvas bands. */
  const under = async (start: number, end: number) => {
    const all = visuals
      .map((v) => ({ v, from: Math.max(start, v.startFrame ?? 0), to: Math.min(end, (v.startFrame ?? 0) + v.item.durationInFrames) }))
      .filter((x) => x.to > x.from)
      .sort((a, b) => a.from - b.from);
    const picked = [...all.slice(0, 1), ...all.slice(1).sort((a, b) => (b.to - b.from) - (a.to - a.from))].slice(0, SHOTS_PER_LINE);
    const heads: Band[] = [], bodies: Band[] = [];
    let first: { pixels: Pixels; item: Add['item'] } | undefined;
    for (const u of picked) {
      const asset = byId.get(String(u.v.item.sourceAssetId ?? ''));
      if (!asset?.width || !asset.height || !asset.src) continue;
      const mid = Math.round((u.from + u.to) / 2) - (u.v.startFrame ?? 0);
      const src = (u.v.item.srcInFrame ?? 0) + mid * (u.v.item.playbackRate ?? 1);
      const shot: AimShot = { src: asset.src, kind: asset.kind === 'image' ? 'image' : 'video', sec: asset.kind === 'image' ? 0 : src / fps, width: asset.width, height: asset.height };
      const key = `${shot.src}@${shot.sec.toFixed(1)}`;
      if (!looks.has(key)) {
        if (looks.size >= MAX_LOOKS) continue;
        looks.set(key, look(shot).catch(() => null));
      }
      const seen = await looks.get(key)!;
      if (!seen) continue;
      if (!first && seen.pixels) first = { pixels: seen.pixels, item: u.v.item };
      const band = (r: { x: number; y: number; w: number; h: number }, pad: number): Band | null => {
        const x = spanX(u.v.item, canvas, r), y = focusBand(u.v.item as never, canvas, r);
        return x && y ? { x: [x[0] - pad, x[1] + pad], y: [y[0] - pad, y[1] + pad] } : null;
      };
      for (const p of seen.people as FoundPerson[]) {
        const h = band(headOf(p, shot), HEAD_MARGIN);
        const b = band(p, 0);
        if (h) heads.push(h);
        if (b) bodies.push(b);
      }
    }
    return { heads, bodies, first };
  };
  const lines = actions.filter((a): a is Add => a.type === 'add' && !!lineBox(a.item, canvas))
    .sort((a, b) => (a.startFrame ?? 0) - (b.startFrame ?? 0));
  const placed: Array<{ from: number; to: number; band: Band }> = [];
  let movedOffLines = 0, movedOffBodies = 0;
  const stuck: string[] = [], white: string[] = [], outlined: string[] = [];
  for (const action of lines) {
    const from = action.startFrame ?? 0, to = from + action.item.durationInFrames;
    const together = (x: { from: number; to: number }) => Math.min(to, x.to) - Math.max(from, x.from) >= Math.min(TOGETHER_FRAMES, action.item.durationInFrames);
    const box = lineBox(action.item, canvas)!;
    const others = [...placed, ...chapters].filter(together).map((x) => x.band).map((o) => ({ x: o.x, y: [o.y[0] - GAP, o.y[1] + GAP] as const }));
    const seen = await under(from, to);
    const where = placeLine(box, [...others, ...seen.heads], seen.bodies, safe);
    let final = box;
    if (where && 'stuck' in where) {
      if (others.some((o) => onAt(box, box.centre, o))) stuck.push(`the line "${box.label}" at ${(from / fps).toFixed(1)} s overlaps another line or the chapter bars and no height in the safe area is clear: shorten one of them or give them different moments`);
    } else if (where) {
      const wasOnLine = others.some((o) => onAt(box, box.centre, o));
      action.item = box.move(where.centre);
      final = lineBox(action.item, canvas) ?? box;
      if (wasOnLine) movedOffLines += 1; else movedOffBodies += 1;
    }
    placed.push({ from, to, band: { x: [final.x0, final.x1], y: [final.centre - final.half, final.centre + final.half] } });
    // what is behind the words, on the first picture looked at
    if (seen.first) {
      const d = drawnRect(seen.first.item as never, canvas);
      const r = { x: final.x0 * canvas.width, y: (final.centre - final.half) * canvas.height, w: (final.x1 - final.x0) * canvas.width, h: 2 * final.half * canvas.height };
      const fix = d ? readableProps(action.item, pictureStats(seen.first.pixels, toPicture(d, r))) : null;
      if (fix) {
        action.item = { ...action.item, props: fix.props } as Add['item'];
        (fix.change === 'white' ? white : outlined).push(`"${box.label}"`);
      }
    }
  }
  const notes: string[] = [];
  if (movedOffLines) notes.push(`${movedOffLines} line${movedOffLines === 1 ? '' : 's'} moved off another line or the chapter bars`);
  if (movedOffBodies) notes.push(`${movedOffBodies} line${movedOffBodies === 1 ? '' : 's'} moved off people's bodies`);
  if (white.length) notes.push(`dark words over a dark picture set white: ${white.slice(0, 3).join(', ')}`);
  if (outlined.length) notes.push(`outline and shadow added over a bright or busy picture: ${outlined.slice(0, 3).join(', ')}${outlined.length > 3 ? ` and ${outlined.length - 3} more` : ''}`);
  return [...notes, ...stuck.slice(0, 3)];
}
