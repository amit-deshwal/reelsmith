// Every line and card the director puts on screen, as a box on the canvas that can be moved: what clearOfPeople.ts keeps
// off faces and lineLayout.ts lays out. Each text style and graphic is listed here as moved or as left where it is, with
// the reason; lineBlocks.verify.ts builds all of them and fails on one that is in neither list. Punch captions were in
// neither until 2026-12-22, so every big line of three reels sat where it was built, on whoever was there.
// The boxes follow what the components draw; they were measured in headless Chrome on 9:16, 16:9, 4:5 and 1:1.
import { textBox } from '../safeZone';
import { isWords, shiftWords } from '../shots/wordBox';
import { BAND_STYLE_ID } from './bandText';
import { PUNCH_CAPS_CODE, punchBox, punchSmaller } from './punchCaps';
import { TEXT_GRAPHIC_CODE } from './textGraphic';
import { EM } from './textStyles';
import type { Add, Canvas } from './underLine';

type Item = Add['item'];
/** 'moved': kept off faces by a pass (stickers one by one, stickerSpots.ts); { stays }: why it is left where it is. */
export type Placing = 'moved' | { stays: string };

export const TEXT_PLACING: Record<string, Placing> = {
  'title-shuffle': 'moved', 'words-on-beat': 'moved', 'big-title': 'moved', caption: 'moved', 'punch-caps': 'moved',
  'cinematic-title': 'moved', 'tracking-in': 'moved', typewriter: 'moved', 'location-tag': 'moved', 'rise-lines': 'moved', slam: 'moved',
  'count-up': 'moved', wave: 'moved', glitch: 'moved', neon: 'moved', 'split-reveal': 'moved', highlight: 'moved', 'draw-on': 'moved', shine: 'moved', 'pop-words': 'moved',
  [BAND_STYLE_ID]: { stays: 'in its own black strip, the footage scaled down under it' },
  'behind-you': { stays: 'drawn in the picture, behind the person' },
  'landscape-title': { stays: 'drawn in the sky of the picture, behind the ridges and people' },
  'follow-tag': { stays: 'drawn in the picture, above the head it follows' },
};

export const GRAPHIC_PLACING: Record<string, Placing> = {
  'route-map': 'moved', 'boarding-pass': 'moved', 'chat-bubbles': 'moved', notification: 'moved', 'hud-stats': 'moved', 'loading-bar': 'moved', 'cta-card': 'moved', sticker: 'moved',
  'map-intro': { stays: 'a full-frame map, no picture under it' },
  'trip-route': { stays: 'a full-frame map, no picture under it' },
  'trek-route': { stays: 'a full-frame map, no picture under it' },
  annotate: { stays: 'aimed at the person it marks' },
  confetti: { stays: 'small pieces falling over the whole frame' },
  countdown: { stays: 'one big number in the middle of a dimmed frame' },
  'type-stack': { stays: 'words that fill the frame, over a dimmed or solid background' },
  'chapter-bar': { stays: 'a thin strip along the top edge; lines keep off it' },
  camcorder: { stays: 'a viewfinder round the edge of the frame' },
  'handle-tag': { stays: 'a small tag in the top corner for most of the reel' },
};

/** a region of the canvas, as fractions */
export interface Band { x: readonly [number, number]; y: readonly [number, number] }

/** The chapter bars and their label (graphicsTravel.ts CHAPTER_BAR_CODE), as a band of the canvas. */
export function chapterBand(canvas: Canvas): Band {
  const { width: W, height: H } = canvas;
  const S = Math.min(W, H);
  const tall = H > W * 1.2;
  const y = H * (tall ? 0.14 : 0.06);
  const fs = S * (tall ? 0.044 : 0.034);
  return { x: [0.05, 0.95], y: [(y - 0.01 * H) / H, (y + Math.max(4, S * 0.006) + fs * 0.75 + fs * 1.3) / H] };
}

/** The handle tag's pill (graphicsPromo.ts HANDLE_TAG_CODE). */
function handleBand(p: Record<string, unknown>, { width: W, height: H }: Canvas): Band {
  const tall = H > W * 1.2, fs = Math.min(W, H) * (tall ? 0.03 : 0.024);
  const own = (v: unknown, d: number) => (v != null && Number(v) >= 0 ? Number(v) : d);
  const x = own(p.x, 0.05), y = own(p.y, tall ? 0.135 : 0.06);
  const label = String((p.items as unknown[] | undefined)?.[0] ?? '');
  return { x: [x, x + (([...label].length * 0.8 + (p.dot === false ? 1.4 : 2.3)) * fs) / W], y: [y, y + (fs * 1.95) / H] };
}

/** A thin strip lines keep off (the chapter bars, the handle tag), or null. */
export function stripOf(item: Item, canvas: Canvas): Band | null {
  const props = propsOf(item);
  return props.rsGraphic === 'chapter-bar' ? chapterBand(canvas) : props.rsGraphic === 'handle-tag' ? handleBand(props, canvas) : null;
}

export interface LineBox { x0: number; x1: number; centre: number; half: number }
/** One line (all of its items) or one card: its box, and how to put it at another height. */
export interface Block extends LineBox {
  adds: Add[]; from: number; to: number;
  label: string;
  /** a card of plan.graphics (its name), not a line */
  card?: string;
  /** the plan gave its place */
  pinned: boolean;
  /** a word at a time: when each word shows and how wide it is, so it is judged against the heads under it alone */
  parts?: Array<{ from: number; to: number; x0: number; x1: number }>;
  /** never moved: other lines keep off it */
  fixed?: boolean;
  place: (centre: number) => void;
}

const propsOf = (item: Item) => (item.props ?? {}) as Record<string, unknown>;
const codeOf = (item: Item) => (item.kind === 'motion-graphic' ? (item as { code?: unknown }).code : undefined);
/** A punch caption: its own graphic, not the text engine's. A reel saved earlier carries the code of its day. */
export const isPunch = (item: Item) => { const code = codeOf(item); return code === PUNCH_CAPS_CODE || (typeof code === 'string' && code.startsWith('const PunchCaps =')); };

/** Glyph width in em of the plain styles' faces where a line's box needs more than safeZone.ts gives. */
const TEXT_EM: Record<string, number> = { Inter: 0.6 };
const face = (props: Record<string, unknown>) => String(props.fontFamily ?? '').split(',')[0]!.replace(/["']/g, '').trim();
const longest = (text: unknown) => Math.max(1, ...String(text ?? '').split('\n').map((l) => l.length));
/** Letter width of an engine line, in em (capitals, set or typed, run about a fifth wider). */
const engineEm = (p: Record<string, unknown>) => {
  const text = String(p.text ?? '');
  return (EM[face(p)] ?? 0.6) * (p.uppercase || (/[A-Z]/.test(text) && text === text.toUpperCase()) ? 1.2 : 1) + Number(p.spacing ?? 0);
};

/** A graphic moved or scaled on the canvas by hand: its shift (fractions) and scale. */
const handOf = (item: Item) => {
  const t = (item as { transform?: { x?: number; y?: number; scale?: number } }).transform;
  return { x: (t?.x ?? 0) / 100, y: (t?.y ?? 0) / 100, s: t?.scale || 1 };
};
const byHand = (item: Item, b: LineBox): LineBox => {
  const { x, y, s } = handOf(item);
  const at = (v: number, d: number) => 0.5 + (v - 0.5) * s + d;
  return x || y || s !== 1 ? { x0: at(b.x0, x), x1: at(b.x1, x), centre: at(b.centre, y), half: b.half * s } : b;
};
/** The graphic's own `y` that puts it at this height of the canvas. */
const ownY = (item: Item, centre: number) => { const { y, s } = handOf(item); return y || s !== 1 ? 0.5 + (centre - y - 0.5) / s : centre; };

/** Where one line item sits on the canvas (fractions); null for anything that is not a line, or a line behind the person. */
export function lineBox(item: Item, canvas: Canvas): LineBox | null {
  const b = builtBox(item, canvas);
  return b && item.kind !== 'text' ? byHand(item, b) : b;
}
function builtBox(item: Item, canvas: Canvas): LineBox | null {
  const props = propsOf(item);
  if (props.rsBehind) return null;
  const { width: W, height: H } = canvas;
  if (item.kind === 'text') {
    const box = textBox(item, canvas);
    const em = TEXT_EM[face(props)];
    const w = em ? Math.max(box.w, Math.min(W, longest(props.text) * Number(props.fontSize ?? 96) * em)) : box.w;
    const cx = box.x + box.w / 2;
    return { x0: (cx - w / 2) / W, x1: (cx + w / 2) / W, centre: (box.y + box.h / 2) / H, half: box.h / 2 / H };
  }
  if (isPunch(item)) return punchBox(props, W, H);
  // (a reel saved with an earlier version of the text code is still one)
  if (!String(codeOf(item) ?? '').startsWith(TEXT_GRAPHIC_CODE.slice(0, TEXT_GRAPHIC_CODE.indexOf('\n')))) return null;
  // the text engine's block (textGraphic.ts): anchored at x by its alignment, centred on y, line height 1.08
  const size = Number(props.fontSize ?? 96);
  const n = String(props.text ?? '').split('\n').length;
  // round the letters: the location pin and the typing cursor, the marker's overhang, a little for wide letters
  const extra = props.preset === 'location' ? 1.55 : props.preset === 'typewriter' ? 0.6 : 0.25;
  const words = Math.min(Number(props.maxWidth ?? 0.86) + (props.preset === 'location' ? (0.95 * size) / W : 0), ((longest(props.text) * engineEm(props) + extra) * size) / W);
  const sub = props.sub ? (longest(props.sub) * 0.32 * size) / W : 0;
  const w = Math.min(1, Math.max(words, sub));
  const x = Number(props.x ?? 0.5);
  const x0 = props.align === 'left' ? x : props.align === 'right' ? x - w : x - w / 2;
  // rise clips each line in a box a little taller than it, draw-on is an SVG on its own line height, wave bobs
  const tall = props.preset === 'rise' ? n * 1.16 : props.preset === 'draw-on' ? n * 1.15 + 0.2 : n * 1.08 + (props.preset === 'wave' ? 0.14 : 0);
  return { x0, x1: x0 + w, centre: Number(props.y ?? 0.5), half: ((tall + (props.sub ? 0.62 : 0)) * size) / H / 2 };
}

/** The item at another height (canvas fraction of its centre), its letters `k` times the size. */
function movedTo(item: Item, centre: number, k = 1, was?: number): Item {
  // a shot plan's words are placed by their keyframes
  if (isWords(item) && was !== undefined) return shiftWords(item, centre - was, k);
  const props = k === 1 ? item.props : { ...item.props, fontSize: Math.round(Number(item.props?.fontSize ?? 96) * k) };
  return (item.kind === 'text'
    ? { ...item, props, transform: { ...(item.transform as object | undefined), y: (centre - 0.5) * 100 } }
    : { ...item, props: { ...props, y: ownY(item, centre) } }) as Item;
}

/** Whether the items show one after another (a word a beat), never two at once. */
function inTurn(adds: readonly Add[]): boolean {
  const spans = adds.map((a) => [a.startFrame ?? 0, (a.startFrame ?? 0) + a.item.durationInFrames] as const).sort((a, b) => a[0] - b[0]);
  return spans.length > 1 && spans.every((s, i) => i === 0 || s[0] >= spans[i - 1]![1]);
}
/** The words of such a line as blocks of their own. */
export const wordByWord = (b: Block, canvas: Canvas): Block[] => b.adds.flatMap((a) => asBlock({ adds: [a], items: [a.item] }, canvas) ?? []);

type Group = { adds: Add[]; items: Item[] };
/** The items' boxes as one box; placed, they keep their places in it (letters and gaps `k` times the size). */
function asBlock({ adds, items }: Group, canvas: Canvas, k = 1): Block | null {
  const boxes = items.map((i) => lineBox(i, canvas));
  if (!boxes.length || boxes.some((b) => !b)) return null;
  const all = boxes as LineBox[];
  const top = Math.min(...all.map((b) => b.centre - b.half)), bottom = Math.max(...all.map((b) => b.centre + b.half));
  const mid = all.length === 1 ? all[0]!.centre : (top + bottom) / 2;
  const props = propsOf(items[0]!);
  const parts = adds.map((a, i) => ({ from: a.startFrame ?? 0, to: (a.startFrame ?? 0) + a.item.durationInFrames, x0: all[i]!.x0, x1: all[i]!.x1 }));
  return {
    // the parts of a shot plan's words build one line, which moves whole
    adds, ...(inTurn(adds) && !isWords(items[0]!) ? { parts } : {}), x0: Math.min(...all.map((b) => b.x0)), x1: Math.max(...all.map((b) => b.x1)), centre: mid, half: ((bottom - top) / 2) * k,
    from: Math.min(...adds.map((a) => a.startFrame ?? 0)), to: Math.max(...adds.map((a) => (a.startFrame ?? 0) + a.item.durationInFrames)),
    label: String((items.length > 1 ? props.rsLineText : undefined) ?? props.text ?? '').replace(/\s+/g, ' ').slice(0, 30),
    pinned: items.some((i) => !!propsOf(i).rsFixedPosition), ...(props.rsTextStyle === BAND_STYLE_ID ? { fixed: true } : {}),
    place: (c) => adds.forEach((a, i) => { a.item = movedTo(items[i]!, c + (all[i]!.centre - mid) * k, k, all[i]!.centre); }),
  };
}

/** The line set smaller, on one line, or wrapped again: the ways it can fit a narrower gap between faces. */
export function variants(b: Block, canvas: Canvas): Block[] {
  if (b.card || b.fixed) return [];
  // a shot plan's small captions are as small as a phone can show
  if (b.adds.some((a) => isWords(a.item) && (Number(a.item.props?.fontSize) * 0.8 * canvas.width) / (a.item.width || canvas.width) < 0.03 * canvas.height)) return [];
  if (b.adds.length > 1) return [asBlock({ adds: b.adds, items: b.adds.map((a) => a.item) }, canvas, 0.8)].filter((x): x is Block => !!x);
  const item = b.adds[0]!.item;
  const props = propsOf(item);
  const as = (p: object) => asBlock({ adds: b.adds, items: [{ ...item, props: { ...props, ...p } } as Item] }, canvas);
  if (isPunch(item)) return [0.8, 0.65].flatMap((k) => [false, true].map((rewrap) => as(punchSmaller(props, k, canvas.width, rewrap)))).filter((x): x is Block => !!x);
  const size = Number(props.fontSize ?? 96);
  const text = String(props.text ?? '');
  const engine = item.kind === 'motion-graphic';
  const sized = (k: number, oneLine: boolean) => {
    const t = oneLine ? text.replace(/\s*\n\s*/g, ' ') : text;
    const fs = oneLine ? Math.min(size * k, (Number(props.maxWidth ?? 0.86) * canvas.width) / Math.max(1, t.length * engineEm(props))) : size * k;
    return { fs, b: as({ text: t, fontSize: Math.round(fs) }) };
  };
  // plain text items keep their wrapping (their width is measured, not set); engine lines can be unwrapped
  // RS-1316: the biggest letters first. One line was always tried before two smaller ones, and a hook of 27 letters came
  // out at 50 px, under the 65-120 px of the lines after it (Goa, 2026-12-24)
  return (engine && text.includes('\n') ? [sized(1, true), sized(0.8, false), sized(0.8, true)].sort((a, b) => b.fs - a.fs) : [sized(0.8, false)])
    .map((x) => x.b).filter((x): x is Block => !!x);
}

/** A card of plan.graphics as its component draws it once everything on it is in: top, bottom and sides in px, and its `y`. */
function cardRect(id: string, p: Record<string, unknown>, W: number, H: number): { name: string; x0: number; x1: number; top: number; bottom: number; y: number } | null {
  const S = Math.min(W, H), tall = H > W * 1.2;
  const items = Array.isArray(p.items) ? p.items.map(String) : [];
  const own = (d: number) => (p.y != null && Number(p.y) >= 0 ? Number(p.y) : d);
  const mid = (w: number) => ({ x0: W / 2 - w / 2, x1: W / 2 + w / 2 });
  if (id === 'route-map' && !p.full) {
    const w = tall ? W * 0.86 : W * 0.5, h = w * (tall ? 0.72 : 0.62), y = own(tall ? 0.6 : 0.55);
    return { name: 'route map', ...mid(w), top: y * H - h / 2, bottom: y * H + h / 2, y };
  }
  if (id === 'boarding-pass') {
    // it rests at a tilt of 2.5 degrees
    const w = tall ? W * 0.88 : W * 0.5, h = w * 0.44 + w * 0.044, y = own(tall ? 0.62 : 0.6);
    return { name: 'boarding pass', ...mid(w * 1.02), top: y * H - h / 2, bottom: y * H + h / 2, y };
  }
  if (id === 'chat-bubbles') {
    const fs = S * (tall ? 0.05 : 0.036), w = tall ? W * 0.84 : W * 0.42, y = own(tall ? 0.7 : 0.75);
    const perLine = Math.max(8, Math.floor((w * 0.72) / (fs * 0.52)));
    const emoji = (s: string) => /\p{Extended_Pictographic}/u.test(s) && !/[A-Za-z0-9]/.test(s) && s.length <= 8;
    const h = items.slice(0, 8).map((s) => s.replace(/^>\s*/, '')).reduce((n, s) => n + (emoji(s) ? fs * 2.4 : Math.ceil(s.length / perLine) * fs * 1.3 + fs * 1.1) + fs * 0.35, 0);
    return { name: 'chat', ...mid(w), top: y * H - h - (p.name ? fs * 3.2 : 0), bottom: y * H, y };
  }
  if (id === 'notification') {
    const fs = S * (tall ? 0.038 : 0.028), w = tall ? W * 0.9 : W * 0.4, y = own(tall ? 0.125 : 0.05);
    // the fourth banner fades the first one out
    const n = Math.min(3, Math.max(1, Math.floor(items.length / 2)));
    return { name: 'notification', ...mid(w), top: y * H, bottom: y * H + n * fs * 4.2 + (n - 1) * fs * 0.5, y };
  }
  if (id === 'hud-stats') {
    const fs = S * (tall ? 0.042 : 0.032), y = own(tall ? 0.56 : 0.5);
    const x = W * (p.x != null && Number(p.x) >= 0 ? Number(p.x) : 0.08);
    return { name: 'HUD readout', x0: x - fs * 0.4, x1: x + W * 0.36 + fs * 3.9, top: y * H - fs * 1.4, bottom: y * H + Math.min(5, Math.max(1, items.length)) * fs * 3.1, y };
  }
  if (id === 'loading-bar') {
    const fs = S * (tall ? 0.04 : 0.032), y = own(0.6);
    return { name: 'loading bar', ...mid(tall ? W * 0.78 : W * 0.42), top: y * H - fs * 2.6, bottom: y * H + fs * 1.25, y };
  }
  if (id === 'cta-card' && p.solid !== true) {
    const fs = S * (tall ? 0.044 : 0.032), y = own(tall ? 0.3 : 0.24), name = items[0] ?? '';
    const big = S * (tall ? (name.length > 14 ? 0.1 : 0.13) : 0.09), cx = tall ? W * 0.46 : W * 0.5;
    const rows = Math.max(1, Math.ceil((name.length * big * 0.48) / (W * 0.84)));
    const h = (p.kicker ? fs * 1.4 : 0) + (name ? big * rows : 0) + (p.tagline ? fs * 1.2 : 0) + (items[1] ? fs * 3.5 : 0) + (items[2] ? fs * 1.9 : 0) + (p.ask && p.ask !== 'none' ? fs * 3 : 0);
    const w = Math.min(W * 0.84, Math.max(name.length * big * 0.5, String(p.kicker ?? '').length * fs * 0.45, (items[1] ?? '').length * fs * 0.68 + fs * 2.4, String(p.tagline ?? '').length * fs * 0.52, p.ask && p.ask !== 'none' ? fs * 14 : 0));
    return { name: 'end card', x0: cx - w / 2, x1: cx + w / 2, top: y * H, bottom: y * H + h, y };
  }
  return null;
}

function cardBlock(add: Add, canvas: Canvas): Block | null {
  const props = propsOf(add.item);
  const { width: W, height: H } = canvas;
  if (typeof props.rsGraphic !== 'string' || add.item.kind !== 'motion-graphic') return null;
  const r = cardRect(props.rsGraphic, props, W, H);
  if (!r) return null;
  const centre = (r.top + r.bottom) / 2 / H, item = add.item;
  return {
    adds: [add], ...byHand(item, { x0: r.x0 / W, x1: r.x1 / W, centre, half: (r.bottom - r.top) / 2 / H }), card: r.name,
    from: add.startFrame ?? 0, to: (add.startFrame ?? 0) + item.durationInFrames,
    label: ((props.items as unknown[] | undefined) ?? []).join(' / ').slice(0, 30), pinned: props.y != null,
    place: (c) => { add.item = { ...item, props: { ...props, y: r.y + ownY(item, c) - centre } } as Item; },
  };
}

/**
 * The lines and cards of a build, in its order. A line made of several items (the shuffling title and its two small words,
 * a word on every beat) is one block, so its parts keep their places: each used to be moved on its own, which took the
 * small words off the title they belong to and had the words of one line jump between heights. A word a beat is judged
 * against its own shot, and gets a height of its own only when no one height is clear for all of them.
 */
export function blocksOf(actions: readonly { type: string }[], canvas: Canvas): Block[] {
  const lines = new Map<string, Add[]>();
  const order: Array<Add | string> = [];
  for (const a of actions as readonly Add[]) {
    if (a.type !== 'add') continue;
    const key = propsOf(a.item).rsLine;
    if (typeof key !== 'string') { order.push(a); continue; }
    if (!lines.has(key)) { lines.set(key, []); order.push(key); }
    lines.get(key)!.push(a);
  }
  return order.flatMap((o) => {
    const adds = typeof o === 'string' ? lines.get(o)! : [o];
    const b = asBlock({ adds, items: adds.map((a) => a.item) }, canvas) ?? (typeof o === 'string' ? null : cardBlock(o, canvas));
    // words the face pass had to give heights of their own stay on their own
    if (b?.parts && new Set(b.adds.map((a) => lineBox(a.item, canvas)!.centre.toFixed(4))).size > 1) return wordByWord(b, canvas);
    return b ? [b] : [];
  });
}
