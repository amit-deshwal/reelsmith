// RS-1288: smarter captions, applied where upstream turns caption words into pages (src/captions/captionPages.ts).
// Everything is off unless the captions carry `rsSmart` (the Reels caption styles turn it on), so upstream captions
// render byte for byte as before.
// - numbers: "five thousand rupees" → one caption word "₹5,000" (captionNumbers.ts);
// - script 'roman': Hindi words in Latin letters, Hinglish (hinglish.ts);
// - cutBreaks: a page never runs across a hard cut: a new page starts with the first word after the cut, and a page
//   that ended before the cut is taken off at the cut instead of lingering over the next shot;
// - scrim: a soft dark scrim behind the words, only on the pages measured over a busy or bright picture
//   (captionScrim.ts decides, at build; `scrimAt` keeps the pages it chose).
import type { CSSProperties } from 'react';
import type { CaptionPage, CaptionsData } from '../captions/types';
import type { TimelineItem } from '../editor/types';
import type { TranscriptWord } from '../transcript/types';
import { numberSpans } from './captionNumbers';
import { romanizeText } from './hinglish';

export interface RsCaptionSmart {
  numbers?: boolean;
  /** 'roman': Devanagari words written in Latin letters (Hinglish) */
  script?: 'roman';
  cutBreaks?: boolean;
  /** auto: on the pages in scrimAt; always: every page; off (default): none */
  scrim?: 'auto' | 'always' | 'off';
  /** the timeline ms span [start, end] of each page measured as needing the scrim */
  scrimAt?: Array<[number, number]>;
}

/** What the Reels caption styles turn on. */
export const SMART_DEFAULTS: RsCaptionSmart = { numbers: true, cutBreaks: true, scrim: 'auto' };

/** A word starting this close before a cut (speech a little ahead of the picture) still opens the page after it. */
const CUT_LEAD_MS = 120;
/** Number words with a pause longer than this between them are two numbers ("five ... ten"). */
const NUMBER_GAP_MS = 700;
/** Items scaled below this are picture-in-picture or stickers, not the shot. */
const FULL_FRAME = 0.7;

const smartOf = (captions: CaptionsData): RsCaptionSmart | undefined => captions.rsSmart;

/**
 * Hard cuts on the timeline, in ms: where a full-frame video or image starts or ends, except the very start and the
 * end of the reel. Smooth-cut overlays (a morph over a jump cut) are not cuts.
 */
export function hardCutTimes(items: readonly TimelineItem[], fps: number): number[] {
  const shots = items.filter((i) => (i.kind === 'video' || i.kind === 'image') && i.durationInFrames > 0
    && !(i.props as { rsSmoothCut?: unknown } | undefined)?.rsSmoothCut
    && Math.abs(i.transform?.scaleX ?? i.transform?.scale ?? 1) >= FULL_FRAME
    && Math.abs(i.transform?.scaleY ?? i.transform?.scale ?? 1) >= FULL_FRAME);
  if (!shots.length) return [];
  const last = Math.max(...shots.map((i) => i.startFrame + i.durationInFrames));
  const frames = new Set<number>();
  for (const i of shots) {
    if (i.startFrame > 0) frames.add(i.startFrame);
    const end = i.startFrame + i.durationInFrames;
    if (end < last) frames.add(end);
  }
  return [...frames].sort((a, b) => a - b).map((f) => (f / fps) * 1000);
}

/** The cuts the captions must respect, or null when cut breaks are off. */
export function captionCuts(captions: CaptionsData, items: readonly TimelineItem[], fps: number): number[] | null {
  return smartOf(captions)?.cutBreaks ? hardCutTimes(items, fps) : null;
}

interface Applied { words: TranscriptWord[]; indices: number[]; wordRefs: string[]; breakBefore: Set<number> }

/** Number phrases merged into one word, Hindi romanized, and page breaks at the cuts. Returns `value` itself when off. */
export function smartCaptionWords<T extends Applied>(value: T, captions: CaptionsData, cuts: readonly number[] | null): T {
  const smart = smartOf(captions);
  if (!smart || !(smart.numbers || smart.script === 'roman' || cuts?.length)) return value;
  let { words, indices, wordRefs, breakBefore } = value;
  if (smart.numbers && words.length) {
    const spans = numberSpans(words.map((w) => w.text), { roman: smart.script === 'roman' })
      .filter((s) => {
        for (let k = s.from + 1; k < s.to; k++) if (breakBefore.has(k) || words[k]!.start - words[k - 1]!.end > NUMBER_GAP_MS) return false;
        return true;
      });
    if (spans.some((s) => s.to - s.from > 1 || s.text !== words[s.from]!.text)) {
      const w2: TranscriptWord[] = [], i2: number[] = [], r2: string[] = [], b2 = new Set<number>();
      const at = new Map(spans.map((s) => [s.from, s]));
      for (let k = 0; k < words.length;) {
        if (breakBefore.has(k)) b2.add(w2.length);
        const span = at.get(k);
        if (span) {
          w2.push({ ...words[k]!, text: span.text, end: Math.max(words[k]!.end, words[span.to - 1]!.end) });
          i2.push(indices[k]!); r2.push(wordRefs[k] ?? '');
          k = span.to;
        } else { w2.push(words[k]!); i2.push(indices[k]!); r2.push(wordRefs[k] ?? ''); k++; }
      }
      words = w2; indices = i2; wordRefs = r2; breakBefore = b2;
    }
  }
  if (smart.script === 'roman') words = words.map((w) => { const text = romanizeText(w.text); return text === w.text ? w : { ...w, text }; });
  if (cuts?.length && words.length > 1) {
    breakBefore = new Set(breakBefore);
    for (const cut of cuts) {
      const k = words.findIndex((w) => w.start >= cut - CUT_LEAD_MS);
      if (k > 0 && words[k - 1]!.start < cut - CUT_LEAD_MS) breakBefore.add(k);
    }
  }
  return { ...value, words, indices, wordRefs, breakBefore };
}

/** Pages that ended before a cut are taken off at it rather than lingering over the next shot. */
export function holdUntilCuts(pages: CaptionPage[], cuts: readonly number[] | null, lingerMs: number): CaptionPage[] {
  if (!cuts?.length) return pages;
  return pages.map((page) => {
    const cut = cuts.find((c) => c > page.end && c < page.end + lingerMs);
    return cut === undefined ? page : { ...page, until: cut };
  });
}

/** Whether the page gets the scrim (CaptionsLayer). */
export function pageHasScrim(captions: CaptionsData, page: Pick<CaptionPage, 'start' | 'end'>): boolean {
  const smart = smartOf(captions);
  if (!smart?.scrim || smart.scrim === 'off') return false;
  if (smart.scrim === 'always') return true;
  return (smart.scrimAt ?? []).some(([from, to]) => page.start >= from - 50 && page.start <= to);
}

/** The scrim behind a page: a soft dark ellipse that fades out at its edges, sized to the words (canvas px). */
export function scrimStyle(height: number): CSSProperties {
  const pad = Math.round(height * 0.018);
  return {
    background: 'radial-gradient(closest-side, rgba(0,0,0,0.55), rgba(0,0,0,0.42) 55%, rgba(0,0,0,0) 100%)',
    padding: `${pad}px ${pad * 3}px`,
    margin: `-${pad}px -${pad * 3}px`,
  };
}
