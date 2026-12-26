// The caption lane resolves its cues in one pass (captionLaneCues). It must select exactly what the per-cue lookup selected,
// and must not build every cue again for each cue (4,500 words cost over 100 ms on every hover, drag or zoom step).
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { CaptionTrackLane } from '../captions/CaptionTrackLane';
import { buildCaptionPages } from '../captions/captionPages';
import { findCaptionPreviewTarget } from '../captions/captionPreviewTarget';
import { captionSelectionKey, captionSelectionRef, type CaptionSelectionRef } from '../captions/captionSelection';
import type { CaptionsData } from '../captions/types';
import { manualCueTargets } from '../captions/useCaptionCueGestures';
import type { TimelineItem, TimelineState } from '../editor/types';
import { captionLaneCues } from './captionLaneCues';

const FPS = 30;
const said = (count: number, id = 'w', from = 0, step = 400) => Array.from({ length: count }, (_, i) => (
  { id: `${id}${i}`, text: `${id}${i % 7 ? '' : ' long'}${i}`, start: from + i * step, end: from + i * step + step - 80 }));
const clip = (id: string, words: ReturnType<typeof said>, extra: Partial<TimelineItem> = {}) => ({
  id, track: 'V1', startFrame: 0, durationInFrames: 3000, kind: 'video', name: id, src: `/${id}.mp4`,
  transcript: words, transcriptGenerationId: `gen-${id}`, ...extra,
} as unknown as TimelineItem);
const auto = (extra: Partial<CaptionsData> = {}): CaptionsData => (
  { enabled: true, template: 'plain', pacing: 'phrase', sourceItemId: 'a', ...extra });
const lanes = (...sourceEntries: NonNullable<CaptionsData['sourceEntries']>) => auto({ sourceItemId: undefined, sourceEntries });
const manual = (id: string, words: ReturnType<typeof said>) => ({ id, itemId: `manual:${id}`, words });

const voice = clip('a', said(120));
const other = clip('b', said(80, 'x', 170, 610), { track: 'V2' });
const CASES: Array<[name: string, captions: CaptionsData, items: TimelineItem[]]> = [
  ['auto phrases', auto(), [voice]],
  ['word by word', auto({ pacing: 'word' }), [voice]],
  ['trimmed clip', auto(), [clip('a', said(120), { srcInFrame: 95, durationInFrames: 400, startFrame: 40 })]],
  ['2x and 0.5x clips', auto({ sourceItemId: undefined, sourceMode: 'timeline' }), [
    clip('a', said(60), { playbackRate: 2, durationInFrames: 360 }),
    clip('b', said(30, 'x'), { playbackRate: 0.5, startFrame: 360, durationInFrames: 700 })]],
  ['two clips talking over each other', auto({ sourceItemId: undefined, sourceMode: 'timeline' }), [voice, other]],
  ['disabled', auto({ enabled: false }), [voice]],
  ['standalone words, overlapping and out of order', auto({ pacing: 'word', sourceItemId: null, words: [
    { id: 'o0', text: 'one', start: 0, end: 3000 }, { id: 'o1', text: 'two.', start: 200, end: 5000 },
    { id: 'o2', text: 'three', start: 4000, end: 4100 }, { id: 'o3', text: 'back', start: 1000, end: 9000 }] }), []],
  ['words without ids', auto({ sourceItemId: null, words: said(40).map(({ text, start, end }) => ({ text, start, end })) }), []],
  ['hidden words and a forced break', auto({ wordOverrides: { 3: { hidden: true }, 9: { forceBreak: true }, 20: { timingOffsetMs: 900 } } }), [voice]],
  ['two auto lanes', lanes({ id: 'l1', itemId: 'a' }, { id: 'l2', itemId: 'b' }), [voice, other]],
  ['manual lanes, overlapping', lanes(manual('m1', said(40)), manual('m2', said(40, 'n', 150, 700)), manual('m3', said(5, 'p', 0, 4000))), []],
  ['manual lane without cue ids', lanes({ id: 'm1', itemId: 'manual:m1', words: said(6).map(({ text, start, end }) => ({ text, start, end })) }), []],
  ['auto and manual lanes', lanes({ id: 'l1', itemId: 'a' }, manual('m1', said(20, 'n', 90, 1900))), [voice]],
  ['auto lane over a manual one, a hidden lane, one shown', { ...lanes(manual('m1', said(20, 'n', 90, 1900)),
    { id: 'l1', itemId: 'a' }, { ...manual('m2', said(9, 'h')), visible: false }), layoutPolicy: { mode: 'single-lane' } }, [voice]],
];

const stateOf = (items: TimelineItem[], captions: CaptionsData) => ({
  fps: FPS, width: 1080, height: 1920, items, assets: [], selectedId: null,
  trackOrder: ['C1', 'V1'], tracks: { C1: { kind: 'caption', captions }, V1: { kind: 'video' } },
} as unknown as TimelineState);
const renderLane = (captions: CaptionsData, items: TimelineItem[], selectedCaptions: CaptionSelectionRef[] = []) => renderToStaticMarkup(
  <CaptionTrackLane state={stateOf(items, captions)} captions={captions} trackId="C1" playheadFrame={0} px={2} rowHeight={28}
    hidden={false} locked={false} snapping trackFromClientY={() => 'C1'} selectedCaptions={selectedCaptions}
    onUpdate={() => {}} onMove={() => {}} onDelete={() => {}} />);

for (const [name, captions, items] of CASES) {
  const targets = manualCueTargets(captions);
  // The lane's lookup before it was one pass: a fresh findCaptionPreviewTarget, no rows passed, for every page.
  const expected = buildCaptionPages(captions, items, FPS).map(({ page }, index) => {
    const target = page.words.length === 1 && page.words[0]?.id ? targets.get(page.words[0].id) : undefined;
    const cueId = target ? page.words[0]?.id : undefined;
    const previewTarget = target ? null : findCaptionPreviewTarget(captions, items, FPS, (page.start + page.end) / 2);
    const selectionRef = target && cueId ? { trackId: 'C1', kind: 'manual' as const, laneId: target.laneId, cueId }
      : previewTarget ? captionSelectionRef('C1', previewTarget) : null;
    return { page, target, selectionRef, key: target ? `${target.laneId}:${cueId}` : `${page.start}:${index}`, selectionKey: captionSelectionKey(selectionRef) };
  });
  assert.ok(expected.length > 1, `${name}: the case has cues`);
  const cues = captionLaneCues(captions, items, FPS, 'C1');
  assert.deepEqual(cues, expected, `${name}: same cues, targets and selection keys as the per-cue lookup`);

  const picked = expected[1]!.selectionRef;
  const shown = renderLane(captions, items, picked ? [picked] : []).match(/class="cc-caption-track-cue[^"]*"/g) ?? [];
  assert.deepEqual(shown.map((c) => c.includes('selected')), expected.map((c) => picked !== null && c.selectionKey === captionSelectionKey(picked)),
    `${name}: the selected cue, and only it, is drawn selected`);
}
assert.deepEqual(captionLaneCues(null, [], FPS, 'C1'), [], 'a caption track without captions has no cues');

// Work, not time: buildCues maps over the pages once per call. buildCaptionPages returns the same array for the same captions.
for (const pacing of ['phrase', 'word'] as const) {
  const captions = auto({ pacing });
  const items = [clip('a', said(600), { durationInFrames: 9000 })];
  const pages = buildCaptionPages(captions, items, FPS);
  let passes = 0;
  pages.map = function counted(this: typeof pages, ...args: Parameters<typeof pages.map>) { passes += 1; return Array.prototype.map.apply(this, args); } as typeof pages.map;
  renderLane(captions, items);
  assert.ok(pages.length > 50 && passes > 0, 'the lane drew many cues from these pages');
  assert.ok(passes <= 4, `drawing ${pages.length} ${pacing} cues went over all of them ${passes} times; it must not grow with the cues`);
}

console.log(`captionLaneCues.verify: ok (${CASES.length} caption kinds)`);
