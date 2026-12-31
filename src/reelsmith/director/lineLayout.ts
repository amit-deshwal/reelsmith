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
import { isWords } from '../shots/wordBox';
import { drawnRect, type ShotLooker } from '../captionPlace';
import { needsScrim, pictureStats, type PictureStats, type Pixels } from '../captionScrim';
import { headOf, type FoundPerson } from './aimMarkers';
import { headsUnderLine } from './clearOfPeople';
import { blocksOf, isPunch, stripOf, type Band, type Block, type LineBox } from './lineBlocks';
import { looksUnder, picturesOf, type Add, type Canvas, type ShotAsset } from './underLine';

export { chapterBand, type Band } from './lineBlocks';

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
const MAX_LOOKS = 32;
const SHOTS_PER_LINE = 3;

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
export function placeLine(b: LineBox & { pinned: boolean }, hard: readonly Band[], bodies: readonly Band[], safe: { top: number; bottom: number }): { centre: number } | { stuck: true } | null {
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

/** Red, green, blue (0..1) of a CSS colour (#rgb, #rrggbb(aa), rgb(a), white, black), or undefined. */
function channels(css: unknown): [number, number, number] | undefined {
  const s = String(css ?? '').trim().toLowerCase();
  let rgb: number[] | undefined;
  const hex = /^#([0-9a-f]{3,8})$/.exec(s)?.[1];
  if (hex) rgb = hex.length < 6 ? [...hex.slice(0, 3)].map((h) => parseInt(h + h, 16)) : [0, 2, 4].map((k) => parseInt(hex.slice(k, k + 2), 16));
  const fn = /^rgba?\(([^)]+)\)$/.exec(s)?.[1];
  if (fn) rgb = fn.split(/[\s,/]+/).slice(0, 3).map(Number);
  if (s === 'white') return [1, 1, 1];
  if (s === 'black') return [0, 0, 0];
  if (!rgb || rgb.some((v) => !Number.isFinite(v))) return undefined;
  return [rgb[0]! / 255, rgb[1]! / 255, rgb[2]! / 255];
}
const luma709 = ([r, g, b]: [number, number, number]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Luma 0..1 of a CSS colour, or undefined. */
export function colourLuma(css: unknown): number | undefined {
  const c = channels(css);
  return c && luma709(c);
}

/** Red, green and blue this far apart (0..1) are a colour somebody chose; closer, they are black or grey. */
const CHOSEN = 0.3;
/** A chosen colour is left alone on a picture it has this contrast with (3: large type, WCAG). */
const READS = 3;
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** Below this the words are dark, above LIGHT light. */
const DARK = 0.35, LIGHT = 0.6;
const LIGHT_EDGE = '#ffffffe6';
/** px on a 1080 canvas */
const SMALL_TYPE = 80;
export type LineFix = 'white' | 'outline' | 'light-outline';
/** a picture this dark (mean luma) does not show dark words */
const DARK_PICTURE = 0.42;

/**
 * What a line needs to be read over this picture: white words (black or grey words on a dark picture), a light outline
 * (words in a chosen colour that is lost on it: the red of the shuffling title is the style, not a mistake), an outline
 * and shadow (light words over a bright or busy one), or nothing. Patches the item's props; returns what it changed.
 */
export function readableProps(item: Add['item'], stats: PictureStats | null): { props: Record<string, unknown>; change: LineFix } | null {
  const props = (item.props ?? {}) as Record<string, unknown>;
  // marker words sit on their own bright stroke
  if (!stats || props.preset === 'highlight') return null;
  const luma = colourLuma(props.color);
  if (luma === undefined) return null;
  const size = Number(props.fontSize ?? 96);
  // small type needs a heavier edge: 3 px round a 67 px typewriter line was lost on a white shirt and on bright water
  const drawn = isWords(item) ? (size * 1080) / Math.max(1080, Number((item as { width?: number }).width ?? 1080)) : size;
  const width = Math.max(2, Math.round(size * (drawn < SMALL_TYPE ? 0.1 : 0.05)));
  if (luma < DARK && stats.luma < DARK_PICTURE) {
    const c = channels(props.color)!;
    if (Math.max(...c) - Math.min(...c) < CHOSEN) return { props: { ...props, color: '#ffffff' }, change: 'white' };
    // the colour stays; a line that already has an outline keeps it, and a punch caption takes none
    const has = item.kind === 'text' ? Number(props.strokeWidth ?? 0) > 0 : !!props.stroke;
    if (has || isPunch(item) || contrast(luma709(c.map(linear) as [number, number, number]), linear(stats.luma)) >= READS) return null;
    return { props: { ...props, ...(item.kind === 'text' ? { strokeWidth: width, strokeColor: LIGHT_EDGE } : { stroke: { width, color: LIGHT_EDGE } }) }, change: 'light-outline' };
  }
  // a punch caption draws its own shadow and takes no outline
  if (luma <= LIGHT || isPunch(item) || !needsScrim(stats)) return null;
  if (item.kind === 'motion-graphic') {
    const stroke = props.stroke as { width?: number } | undefined;
    const bold = Number(props.fontWeight ?? 700) < 600;
    if ((stroke?.width ?? 0) >= width * 0.8 && props.shadow && !bold) return null;
    return { props: { ...props, stroke: { width: Math.max(width, stroke?.width ?? 0), color: '#000000cc' }, shadow: true, ...(bold ? { fontWeight: 700 } : {}) }, change: 'outline' };
  }
  // a shot plan's words keep the shadow of their look
  if (isWords(item)) return Number(props.strokeWidth ?? 0) >= width * 0.8 ? null : { props: { ...props, strokeWidth: width, strokeColor: '#000000cc' }, change: 'outline' };
  if (Number(props.strokeWidth ?? 0) >= width * 0.8 && props.shadow) return null;
  return {
    props: { ...props, strokeWidth: Math.max(width, Number(props.strokeWidth ?? 0)), strokeColor: props.strokeColor ?? '#000000cc', shadow: props.shadow ?? { color: '#000000b0', blurPx: 14, dx: 0, dy: 3 } },
    change: 'outline',
  };
}

const toPicture = (d: { x: number; y: number; w: number; h: number }, r: { x: number; y: number; w: number; h: number }) => ({ x: (r.x - d.x) / d.w, y: (r.y - d.y) / d.h, w: r.w / d.w, h: r.h / d.h });

/**
 * Lays out every line (moves, colour, outline) in place. Returns notes for the agent. With `only` (add actions), just
 * those lines are laid out, and every other line on screen is something they keep off (one line restyled in a reel).
 */
export async function layoutLines(actions: AtomicAction[], assets: readonly ShotAsset[], canvas: Canvas, fps: number, look: ShotLooker, only?: ReadonlySet<unknown>): Promise<string[]> {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const pictures = picturesOf(actions);
  const safeR = safeRect(canvas);
  const safe = { top: safeR.y / canvas.height, bottom: (safeR.y + safeR.h) / canvas.height };
  // the chapter bars and the handle tag: thin strips at the top, not blocks
  const strips = actions.flatMap((a) => {
    const band = a.type === 'add' ? stripOf(a.item, canvas) : null;
    return band && a.type === 'add' ? [{ from: a.startFrame ?? 0, to: (a.startFrame ?? 0) + a.item.durationInFrames, band }] : [];
  });
  const looks = new Map<string, Promise<Awaited<ReturnType<ShotLooker>>>>();
  /** The pictures under [start, end): the first shot, then the longest; their heads and bodies as canvas bands. */
  const under = async (start: number, end: number) => {
    const heads: Band[] = [], bodies: Band[] = [];
    let first: { pixels: Pixels; item: Add['item'] } | undefined;
    for (const { shot, key, item, on } of looksUnder(pictures, byId, canvas, fps, start, end, SHOTS_PER_LINE)) {
      if (!looks.has(key)) {
        if (looks.size >= MAX_LOOKS) continue;
        looks.set(key, look(shot).catch(() => null));
      }
      const seen = await looks.get(key)!;
      if (!seen) continue;
      if (!first && seen.pixels && item) first = { pixels: seen.pixels, item };
      for (const p of seen.people as FoundPerson[]) {
        const h = on(headOf(p, shot)), b = on(p);
        if (h) heads.push({ x: [h.x[0] - HEAD_MARGIN, h.x[1] + HEAD_MARGIN], y: [h.y[0] - HEAD_MARGIN, h.y[1] + HEAD_MARGIN] });
        if (b) bodies.push(b);
      }
    }
    return { heads, bodies, first };
  };
  const blocks = blocksOf(actions, canvas);
  const bandOf = (b: LineBox): Band => ({ x: [b.x0, b.x1], y: [b.centre - b.half, b.centre + b.half] });
  // cards and the title band stay where they are (and lines that are not being laid out); the lines keep off them
  const stays = (b: Block) => !!b.card || !!b.fixed || (!!only && !b.adds.some((a) => only.has(a)));
  const placed: Array<{ from: number; to: number; band: Band }> = [...strips, ...blocks.filter(stays).map((b) => ({ from: b.from, to: b.to, band: bandOf(b) }))];
  const lines = blocks.filter((b) => !stays(b)).sort((a, b) => a.from - b.from);
  let movedOffLines = 0, movedOffBodies = 0;
  const stuck: string[] = [], white: string[] = [], outlined: string[] = [], edged: string[] = [];
  for (const box of lines) {
    const together = (x: { from: number; to: number }) => Math.min(box.to, x.to) - Math.max(box.from, x.from) >= Math.min(TOGETHER_FRAMES, box.to - box.from);
    const others = placed.filter(together).map((x) => x.band).map((o) => ({ x: o.x, y: [o.y[0] - GAP, o.y[1] + GAP] as const }));
    const seen = await under(box.from, box.to);
    // the heads clearOfPeople found under it, in more shots than are looked at here
    const heads = headsUnderLine.get(box.adds[0]!)?.map((h): Band => ({ x: h.x, y: [h.band[0] - HEAD_MARGIN, h.band[1] + HEAD_MARGIN] })) ?? seen.heads;
    const onLine = others.some((o) => onAt(box, box.centre, o));
    let where = placeLine(box, [...others, ...heads], seen.bodies, safe);
    if (where && 'stuck' in where) where = onLine ? offLines(box, others, heads, safe) : null;
    if (onLine && !where) stuck.push(`the line "${box.label}" at ${(box.from / fps).toFixed(1)} s overlaps another line, a graphic or the chapter bars and no height in the safe area is clear: shorten one of them or give them different moments`);
    if (where && 'centre' in where) {
      box.place(where.centre);
      if (onLine) movedOffLines += 1; else movedOffBodies += 1;
    }
    const final: LineBox = { x0: box.x0, x1: box.x1, half: box.half, centre: where && 'centre' in where ? where.centre : box.centre };
    placed.push({ from: box.from, to: box.to, band: bandOf(final) });
    // what is behind the words, on the first picture looked at
    const d = seen.first && drawnRect(seen.first.item as never, canvas);
    if (!d || !seen.first) continue;
    const r = { x: final.x0 * canvas.width, y: (final.centre - final.half) * canvas.height, w: (final.x1 - final.x0) * canvas.width, h: 2 * final.half * canvas.height };
    const stats = pictureStats(seen.first.pixels, toPicture(d, r));
    const changes = new Set<LineFix>();
    for (const add of box.adds) {
      const fix = readableProps(add.item, stats);
      if (!fix) continue;
      add.item = { ...add.item, props: fix.props } as Add['item'];
      changes.add(fix.change);
    }
    if (changes.has('white')) white.push(`"${box.label}"`);
    if (changes.has('outline')) outlined.push(`"${box.label}"`);
    if (changes.has('light-outline')) edged.push(`"${box.label}"`);
  }
  const notes: string[] = [];
  if (movedOffLines) notes.push(`${movedOffLines} line${movedOffLines === 1 ? '' : 's'} moved off another line, a graphic or the chapter bars`);
  if (movedOffBodies) notes.push(`${movedOffBodies} line${movedOffBodies === 1 ? '' : 's'} moved off people's bodies`);
  if (white.length) notes.push(`dark words over a dark picture set white: ${white.slice(0, 3).join(', ')}`);
  if (edged.length) notes.push(`a light outline round coloured words over a dark picture: ${edged.slice(0, 3).join(', ')}`);
  if (outlined.length) notes.push(`outline and shadow added over a bright or busy picture: ${outlined.slice(0, 3).join(', ')}${outlined.length > 3 ? ` and ${outlined.length - 3} more` : ''}`);
  return [...notes, ...stuck.slice(0, 3)];
}

/** With heads at every height: off the other lines, where it covers the heads no more than it does now; else null. */
function offLines(b: Block, others: readonly Band[], heads: readonly Band[], safe: { top: number; bottom: number }): { centre: number } | null {
  const now = shareOn(b, b.centre, heads);
  const at = others.filter((o) => across(b, o)).flatMap((o) => [o.y[0] - b.half - 1e-4, o.y[1] + b.half + 1e-4])
    .filter((c) => c - b.half >= safe.top - 1e-9 && c + b.half <= safe.bottom + 1e-9 && !others.some((o) => onAt(b, c, o)))
    .map((c) => ({ c, on: shareOn(b, c, heads) })).filter((x) => x.on <= now + 0.05)
    .sort((x, y) => x.on - y.on || Math.abs(x.c - b.centre) - Math.abs(y.c - b.centre))[0];
  return at ? { centre: at.c } : null;
}
