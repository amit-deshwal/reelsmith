// A title band: a black strip across the top with the line centred in it, and the footage scaled down underneath so
// nothing is covered. Used as an overlay across the sections it should stay on.
import type { TextStyleDef } from './moves';

/** Share of the frame height the band takes, for wide and for tall frames. */
const BAND = { wide: 0.2, tall: 0.18 };
const bandShare = (H: number, W: number) => (H > W ? BAND.tall : BAND.wide);

export const BAND_STYLE_ID = 'top-band';

/** Glyph widths of Inter 700 in em (read from the font), rounded up; a character not listed counts as a wide one. */
const GLYPHS: ReadonlyArray<[string, number]> = [[' ', 0.24], ['ijlI', 0.29], ["'.,!:;", 0.35], ['frt()/-', 0.43], ['ceszknuvxyabdghopq0123456789?"–', 0.68],
  ['ABEFJLPRSTZ', 0.67], ['CDGHKNOQUVXY&', 0.78], ['mw', 0.92], ['MW…', 1.05]];
const EM_OF = new Map(GLYPHS.flatMap(([chars, em]) => [...chars].map((c): [string, number] => [c, em])));
const lineEm = (line: string) => Math.max(0.3, [...line].reduce((n, c) => n + (EM_OF.get(c) ?? 1.1), 0));
/** The text layer keeps 96 px free on each side (TimelineGraphicLayers.tsx) and wraps what does not fit between. */
const SIDE_PAD = 96;
/** Smaller than this share of the short side, one line is set on two. */
const SMALL = 1 / 32;

/** The line and the size it is set at, so it never wraps by itself: on one line, or on two when that would be tiny. */
export function bandLine(text: string, W: number, H: number): { text: string; fontSize: number } {
  const room = (W - 2 * SIDE_PAD) * 0.98, strip = H * bandShare(H, W);
  const set = (t: string) => {
    const lines = t.split('\n');
    return { text: t, fontSize: Math.max(8, Math.floor(Math.min(strip * 0.42, (strip * 0.84) / (lines.length * 1.1), room / Math.max(...lines.map(lineEm))))) };
  };
  const one = set(text);
  if (text.includes('\n') || one.fontSize >= Math.min(W, H) * SMALL) return one;
  const words = text.split(/\s+/).filter(Boolean);
  return words.slice(1).map((_, i) => set(`${words.slice(0, i + 1).join(' ')}\n${words.slice(i + 1).join(' ')}`)).reduce((a, b) => (b.fontSize > a.fontSize ? b : a), one);
}

export const topBand: TextStyleDef = {
  id: BAND_STYLE_ID, name: 'Title band on top', maxChars: 70,
  looks: 'A black strip across the top with the line centred in it in bold white, shown for the whole span; the footage is scaled down underneath so the line never covers the picture.',
  use: 'A joke or title that must stay on screen for the whole reel without covering the shot (the user asks for text "above the video" or "in the black space"). Use it as ONE overlay from the first section to the last. Moves that fill the frame with graphics (strips-reveal, cards-finale, postcard-band) will cover the band; use cut, hold, zoom-punch or flash-cuts under it.',
  params: [],
  build: (ctx) => {
    const share = bandShare(ctx.H, ctx.W);
    const { text, fontSize } = bandLine(ctx.text, ctx.W, ctx.H);
    ctx.emit({
      type: 'add', startFrame: ctx.start,
      item: {
        id: ctx.id('band-text'), track: ctx.lane(0), kind: 'text', name: ctx.text.slice(0, 24), durationInFrames: Math.max(1, ctx.end - ctx.start), width: ctx.W, height: ctx.H,
        props: { text, align: 'center', lineHeight: 1.1, fontFamily: 'Inter', fontWeight: 700, fontSize, color: '#ffffff' },
        transform: { x: 0, y: -(50 - (share * 100) / 2) },
      } as never,
    });
  },
};

interface Keyed { frame: number; value: number; easing?: string }
type Shrinkable = { transform?: { x?: number; y?: number; scale?: number }; keyframes?: Record<string, Keyed[]> };

/** Footage scaled to the area under the band: smaller about the centre, then moved down by half the band. */
export function underBand<T extends Shrinkable>(item: T, W: number, H: number): T {
  const share = bandShare(H, W);
  const s = 1 - share;
  const dy = (share * 100) / 2;
  const t = item.transform ?? {};
  const keys = Object.fromEntries(Object.entries(item.keyframes ?? {}).map(([prop, list]) => [prop,
    prop === 'scale' ? list.map((k) => ({ ...k, value: k.value * s }))
      : prop === 'x' ? list.map((k) => ({ ...k, value: k.value * s }))
        : prop === 'y' ? list.map((k) => ({ ...k, value: k.value * s + dy }))
          : list]));
  return {
    ...item,
    transform: { ...t, x: (t.x ?? 0) * s, y: (t.y ?? 0) * s + dy, scale: (t.scale ?? 1) * s },
    ...(item.keyframes ? { keyframes: keys } : {}),
  };
}
