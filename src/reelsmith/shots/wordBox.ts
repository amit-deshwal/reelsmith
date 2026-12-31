// Where the words of a shot plan really are on the canvas. They are drawn in a box several times the frame and placed by
// keyframes (wordItems.ts), so a reader of `fontSize` and `transform` saw every line three times too big in the middle of
// the frame: the safe-zone lint warned about all of them and the face pass could not move one.
import type { Keyframe, TimelineItem } from '../../editor/types';
import { hasDevanagari } from '../scriptFonts';

type WordItem = Pick<TimelineItem, 'props' | 'keyframes' | 'durationInFrames' | 'width'>;
type Canvas = { width: number; height: number };
type Keys = Record<string, Keyframe[] | undefined>;

/** Letters as they take room: Devanagari vowel signs sit on the letter before them. */
const letters = (line: string) => [...line].filter((c) => !/\p{Mn}/u.test(c)).length;
/** A line's width in ems, `em` a Latin letter's. */
export const lineEms = (line: string, em: number) => letters(line) * (hasDevanagari(line) ? 0.56 : em);
const LETTER: Record<string, number> = { Anton: 0.47, 'Barlow Condensed': 0.45, 'Dancing Script': 0.45 };

export const isWords = (item: { props?: Record<string, unknown> }) => typeof item.props?.rsWords === 'number';

export function valueAt(keys: readonly Keyframe[] | undefined, frame: number, fallback: number): number {
  if (!keys?.length) return fallback;
  const b = keys.find((k) => k.frame >= frame) ?? keys.at(-1)!, a = [...keys].reverse().find((k) => k.frame <= frame) ?? b;
  return a.frame === b.frame ? a.value : a.value + ((b.value - a.value) * (frame - a.frame)) / (b.frame - a.frame);
}

/** The pose words hold longest: past the slam they land with, and the longer stay of words that move. */
function restPose(item: WordItem): { x: number; y: number; s: number; turn: number } {
  const k = (item.keyframes ?? {}) as Keys, places = new Map<string, { n: number; frame: number }>();
  const last = Math.max(0, item.durationInFrames - 1), step = Math.max(1, Math.floor(last / 90));
  for (let frame = 0; frame <= last; frame += step) {
    const at = [valueAt(k.x, frame, 0), valueAt(k.y, frame, 0)].map((v) => Math.round(v / 2)).join();
    places.set(at, { n: (places.get(at)?.n ?? 0) + 1, frame });
  }
  const { frame } = [...places.values()].reduce((a, b) => (b.n >= a.n ? b : a));
  return { x: valueAt(k.x, frame, 0) / 100, y: valueAt(k.y, frame, 0) / 100, s: Math.abs(valueAt(k.scaleY, frame, 1)), turn: valueAt(k.rotation, frame, 0) };
}

/** The box of a words item at rest, in canvas pixels. */
export function wordBox(item: WordItem, canvas: Canvas): { x: number; y: number; w: number; h: number } {
  const p = item.props ?? {}, at = restPose(item), lines = String(p.text ?? '').split('\n');
  const size = Number(p.fontSize ?? 96) * (canvas.width / (item.width || canvas.width)) * at.s;
  const w0 = Math.max(...lines.map((l) => lineEms(l, LETTER[String(p.fontFamily)] ?? 0.55))) * size, h0 = lines.length * Number(p.lineHeight ?? 1.2) * size;
  const a = (at.turn * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), w = w0 * c + h0 * s, h = w0 * s + h0 * c;
  return { x: (0.5 + at.x) * canvas.width - w / 2, y: (0.5 + at.y) * canvas.height - h / 2, w, h };
}

/** Middles (% from the canvas middle) a later place of words that move is kept between when the line shifts. */
const TOP = -36, BOTTOM = 30;
/** The words `dy` of the canvas lower through all they do, their letters `k` times the size. */
export function shiftWords<T extends WordItem>(item: T, dy: number, k = 1): T {
  const y = (((item.keyframes ?? {}) as Keys).y ?? [{ frame: 0, value: 0 }]).map((x) => ({ ...x, value: Math.round(Math.min(Math.max(BOTTOM, x.value), Math.max(Math.min(TOP, x.value), x.value + dy * 100)) * 1e4) / 1e4 }));
  return { ...item, keyframes: { ...item.keyframes, y }, ...(k === 1 ? {} : { props: { ...item.props, fontSize: Math.round(Number(item.props?.fontSize ?? 96) * k) } }) };
}
