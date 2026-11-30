// RS-1288: smart captions through the real pagination (buildCaptionPages) and the active-page lookup.
import assert from 'node:assert/strict';
import { activeCaptionPages, buildCaptionPages } from '../captions/captionPages';
import { activePage, joinCaptionWords, type CaptionsData } from '../captions/types';
import type { TimelineItem } from '../editor/types';
import { captionsFor } from './captionStyles';
import { hardCutTimes, pageHasScrim } from './captionSmart';

const fps = 30;
const shot = (id: string, from: number, to: number, extra: Partial<TimelineItem> = {}): TimelineItem =>
  ({ id, kind: 'video', track: 'V1', src: `/${id}.mp4`, width: 1080, height: 1920, startFrame: from * fps, durationInFrames: (to - from) * fps, ...extra }) as TimelineItem;
/** Words 400 ms apart, each 300 ms long, from `at` ms. */
const said = (text: string, at = 0) => text.split(' ').map((t, i) => ({ id: `w${at}-${i}`, text: t, start: at + i * 400, end: at + i * 400 + 300 }));

// cuts at 2 s and 4.5 s; a small picture-in-picture and a smooth-cut overlay are not cuts
const items = [shot('a', 0, 2), shot('b', 2, 4.5), shot('c', 4.5, 8),
  shot('pip', 1, 3, { transform: { scale: 0.35 } }), shot('morph', 3, 3.2, { props: { rsSmoothCut: { from: 'b', to: 'b' } } })];
assert.deepEqual(hardCutTimes(items, fps), [2000, 4500]);

const words = said('we went to goa with the boys and it rained every single day of the trip so we stayed in and played cards');
const base: CaptionsData = { enabled: true, ...captionsFor('clean-white'), sourceMode: 'item', words, offsetFrames: 0 } as CaptionsData;
const pages = buildCaptionPages(base, items, fps).map((p) => p.page);
// no page runs across a cut: every page's words start on one side of each cut
for (const cut of [2000, 4500]) for (const p of pages) assert.ok(!(p.start < cut - 120 && p.words.at(-1)!.start >= cut - 120), `page "${joinCaptionWords(p.words)}" spans the cut at ${cut}`);
// the page that ends before a cut is taken off at the cut, not 1.2 s later over the next shot
const before = pages.find((p) => p.end < 2000 && p.end + 1200 > 2000 && !pages.some((q) => q.start > p.start && q.start < 2000));
if (before) assert.equal(before.until, 2000);
// without rsSmart (upstream captions) pages are exactly as before: they may run across a cut
const plain = buildCaptionPages({ ...base, rsSmart: undefined }, items, fps).map((p) => p.page);
assert.ok(plain.every((p) => p.until === undefined));
assert.ok(plain.some((p) => p.start < 1880 && p.words.at(-1)!.start >= 1880), 'upstream pages ignore cuts (the fixture does cross one)');

// a page held until a cut: activePage and activeCaptionPages both take it off there
const held = { words: [{ text: 'hi', start: 1000, end: 1300 }], start: 1000, end: 1300, until: 1500 };
assert.equal(activePage([held], 1400), held);
assert.equal(activePage([held], 1600), null);
const ids = buildCaptionPages({ ...base, words: said('one two', 1000) }, [shot('x', 0, 1.8), shot('y', 1.8, 5)], fps);
assert.equal(ids[0]!.page.until, 1800);
assert.equal(activeCaptionPages(ids, 1750).length, 1);
assert.equal(activeCaptionPages(ids, 1850).length, 0, 'the caption leaves with its shot');

// numbers: one caption word, first start to last end, never split across pages or lines
const money = { ...base, words: said('we spent five thousand rupees on the villa') };
const mp = buildCaptionPages(money, [], fps).flatMap((p) => p.page.words);
const rupee = mp.find((w) => w.text.startsWith('₹'))!;
assert.equal(rupee.text, '₹5,000');
assert.equal(rupee.start, 800);
assert.equal(rupee.end, 1900);
assert.deepEqual(mp.map((w) => w.text), ['we', 'spent', '₹5,000', 'on', 'the', 'villa']);
// off without the flag
assert.ok(buildCaptionPages({ ...money, rsSmart: { cutBreaks: true } }, [], fps).some((p) => p.page.words.some((w) => w.text === 'thousand')));

// Hinglish
const hindi = { ...base, rsSmart: { ...base.rsSmart, script: 'roman' as const }, words: said('क्या बात है यार हमने एक लाख रुपये खर्च किए') };
assert.equal(buildCaptionPages(hindi, [], fps).map((p) => joinCaptionWords(p.page.words)).join(' ').replaceAll(' ', ' '), 'kya baat hai yaar humne ₹1 lakh kharch kiye');
// without script the Devanagari stays, numbers still written
assert.match(buildCaptionPages({ ...hindi, rsSmart: base.rsSmart }, [], fps).map((p) => joinCaptionWords(p.page.words)).join(' '), /^क्या बात है यार हमने ₹1 लाख खर्च किए$/);

// the multi-lane path (a voiceover's transcript as a source entry) gets the same numbers and cut breaks
const voice = { id: 'vo', kind: 'audio', track: 'A1', src: '/vo.wav', startFrame: 0, durationInFrames: 10 * fps, transcriptGenerationId: 'g1',
  transcript: said('the villa cost fifteen thousand rupees a night and forty percent went on food').map((w, i) => ({ ...w, id: `t${i}` })) } as unknown as TimelineItem;
const lanes = buildCaptionPages({ ...base, words: undefined, sourceEntries: [{ id: 'lane-vo', itemId: 'vo' }] } as CaptionsData, [voice, shot('a', 0, 2.5), shot('b', 2.5, 9)], fps);
const laneText = lanes.map((p) => joinCaptionWords(p.page.words)).join(' | ');
assert.match(laneText, /₹15,000/);
assert.match(laneText, /40%/);
for (const p of lanes) assert.ok(!(p.page.start < 2380 && p.page.words.at(-1)!.start >= 2380), `lane page "${joinCaptionWords(p.page.words)}" spans the cut`);

// scrim: only the pages measured, always or never
const page = { start: 800, end: 1900 };
assert.equal(pageHasScrim({ ...base, rsSmart: { scrim: 'auto', scrimAt: [[800, 1900]] } }, page), true);
assert.equal(pageHasScrim({ ...base, rsSmart: { scrim: 'auto', scrimAt: [[2000, 2500]] } }, page), false);
assert.equal(pageHasScrim({ ...base, rsSmart: { scrim: 'always' } }, page), true);
assert.equal(pageHasScrim({ ...base, rsSmart: undefined }, page), false);
console.log('captionSmart.verify: ok');
