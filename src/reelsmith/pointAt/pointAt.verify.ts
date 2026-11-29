// RS-1277: pointing at what to change. A circle on a title makes that title the target (the clip behind it is listed as
// behind, the other title not at all); a range lists only what plays in it, with its director sections; the note the
// agent gets names items as it knows them (clip #n, section, text) and carries the still's id only through the run.
// Run: node --import tsx src/reelsmith/pointAt/pointAt.verify.ts
import assert from 'node:assert/strict';
import type { AgentContext } from '../../agent/context';
import { resolveAgentReferences, setSelectionReferenceEnricher } from '../../agent/context';
import { timerangeRef } from '../../agent/selection-refs';
import type { ProjectDoc, TimelineItem, TimelineState } from '../../editor/types';
import { describePointed } from './describePoint';
import { ellipseFromDrag, overlap, rankPointed, unionBox, type DrawnItem } from './pointGeometry';
import { pointReference } from './pointMeasure';
import { addPointMark, pointMarks, resetPointMarksForVerify, syncPointMarks } from './pointMarks';

const W = 1080;
const H = 1920;
const fps = 30;
const item = (over: Partial<TimelineItem> & Pick<TimelineItem, 'id' | 'kind' | 'track' | 'startFrame' | 'durationInFrames'>): TimelineItem => ({ name: over.id, ...over } as TimelineItem);
const items: TimelineItem[] = [
  item({ id: 'bg', kind: 'solid', track: 'V1', startFrame: 0, durationInFrames: 300, props: { color: '#000', rsSection: 'canvas' } }),
  item({ id: 'v1', kind: 'video', track: 'V1', startFrame: 0, durationInFrames: 60, src: '/media/uploads/a.mp4', name: 'a.mp4', props: { rsSection: '1-hold' } }),
  item({ id: 'v2', kind: 'video', track: 'V1', startFrame: 60, durationInFrames: 90, src: '/media/uploads/b.mp4', name: 'b.mp4', playbackRate: 1.5, props: { rsSection: '2-zoom-punch' }, effects: [{ id: 'e1', assetId: 'fx-zoom-blur' }] }),
  item({ id: 'v3', kind: 'video', track: 'V1', startFrame: 150, durationInFrames: 150, src: '/media/uploads/c.mp4', name: 'c.mp4', props: { rsSection: '3-hold' } }),
  item({ id: 'title', kind: 'text', track: 'V2', startFrame: 60, durationInFrames: 90, width: W, height: H, props: { text: 'WEEKEND', fontSize: 140 } }),
  item({ id: 'sub', kind: 'text', track: 'V2', startFrame: 60, durationInFrames: 90, width: W, height: H, props: { text: 'with the gang', fontSize: 60 } }),
];
const state = { width: W, height: H, fps, items, trackOrder: ['V2', 'V1'], tracks: { V1: { kind: 'video' }, V2: { kind: 'video' } }, id: 'tl-1', name: 'Sequence 1' } as unknown as TimelineState;
const doc = {
  assets: [
    { id: 'a', kind: 'video', name: 'a.mp4', src: '/media/uploads/a.mp4', durationInFrames: 300 },
    { id: 'b', kind: 'video', name: 'b.mp4', src: '/media/uploads/b.mp4', durationInFrames: 300 },
    { id: 'c', kind: 'video', name: 'c.mp4', src: '/media/uploads/c.mp4', durationInFrames: 300 },
  ],
  timelines: [state], activeTimelineId: 'tl-1',
} as unknown as ProjectDoc;
const ctx = { getState: () => state, getDoc: () => doc, getProjectId: () => 'proj-verify', templates: [], audio: [] } as unknown as AgentContext;

// what the Player draws at frame 90: both titles by their glyphs, the clip by its frame
const drawn: DrawnItem[] = [
  { id: 'title', kind: 'text', box: { x: 300, y: 300, width: 480, height: 170 }, z: 3 },
  { id: 'sub', kind: 'text', box: { x: 380, y: 1500, width: 320, height: 70 }, z: 2 },
  { id: 'v2', kind: 'video', box: { x: 0, y: 0, width: W, height: H }, z: 1 },
];

// a drag on a 270x480 Player maps to composition pixels
const e = ellipseFromDrag({ x: 65, y: 65 }, { x: 205, y: 125 }, { width: 270, height: 480 }, { width: W, height: H })!;
assert.deepEqual(e, { cx: 540, cy: 380, rx: 280, ry: 120 });
assert.equal(ellipseFromDrag({ x: 10, y: 10 }, { x: 11, y: 40 }, { width: 270, height: 480 }, { width: W, height: H }), null, 'a click is not a circle');

const ranked = rankPointed(drawn, e);
assert.deepEqual(ranked.map((p) => p.id), ['title', 'v2'], 'the circled title first, the clip behind it next, the other title not at all');
assert.ok(ranked[0]!.inside > 0.6 && ranked[1]!.inside < 0.1, JSON.stringify(ranked));
assert.deepEqual(overlap(e, { x: 0, y: 1800, width: 50, height: 50 }), { inside: 0, covers: 0 });
assert.deepEqual(unionBox([{ x: 10, y: 10, width: 10, height: 10 }, { x: 30, y: 5, width: 5, height: 5 }, { x: 0, y: 0, width: 0, height: 0 }]), { x: 10, y: 5, width: 25, height: 15 });

// the reference the circle becomes, and what the agent reads
setSelectionReferenceEnricher(describePointed);
const ref = pointReference({ id: 'still-verify1', frame: 90, ellipse: e, state, drawn });
assert.equal(ref.id, 'point:still-verify1');
assert.equal(ref.name, 'circle 00:03.0 "WEEKEND"');
const [entry] = resolveAgentReferences(ctx, [ref]) as Array<Record<string, any>>;
assert.equal(entry.referenceType, 'canvas-region');
assert.equal(entry.metadata.rsPoint, undefined, 'the still id and circle are not repeated in the metadata');
assert.deepEqual(entry.metadata.containedItems, ['title', 'v2']);
assert.equal(entry.pointed.target, 'title');
assert.equal(entry.pointed.at, '3 s of the reel (frame 90)');
assert.deepEqual(entry.pointed.underCircle[0], { id: 'title', kind: 'text', at: '2-5 s', text: 'WEEKEND', fontSize: 140, insideCircle: ranked[0]!.inside });
assert.deepEqual(entry.pointed.underCircle[1], { id: 'v2', kind: 'video', at: '2-5 s', clip: '#2', section: 2, move: 'zoom-punch', effects: ['fx-zoom-blur'], speed: 1.5, insideCircle: ranked[1]!.inside });
assert.match(entry.pointed.still, /attached/);

// a range lists only what plays in it, with the director's sections; the black canvas is left out
const range = timerangeRef(45, 100, state);
const [rangeEntry] = resolveAgentReferences(ctx, [range]) as Array<Record<string, any>>;
assert.equal(rangeEntry.pointed.range, '1.5-3.3 s of the reel');
assert.deepEqual(rangeEntry.pointed.sections, [1, 2]);
assert.deepEqual(rangeEntry.pointed.itemsInRange.map((i: { id: string }) => i.id), ['v1', 'v2', 'title', 'sub']);
assert.equal(rangeEntry.pointed.itemsInRange[0].clip, '#1');

// an item deleted since the circle drops out of the note
const gone = { ...state, items: items.filter((i) => i.id !== 'title') } as TimelineState;
const [goneEntry] = resolveAgentReferences({ ...ctx, getState: () => gone } as AgentContext, [ref]) as Array<Record<string, any>>;
assert.equal(goneEntry.pointed.target, 'v2');

// marks: pending while the chip is there, sent with the message, gone when the project changes; a removed chip takes its mark
resetPointMarksForVerify();
addPointMark({ refId: ref.id, frame: 90, timelineId: 'tl-1', ellipse: e });
addPointMark({ refId: 'point:other', frame: 10, ellipse: e });
const docA = { v: 1 };
syncPointMarks(new Set([ref.id, 'point:other']), new Set(), docA);
assert.deepEqual(pointMarks().map((m) => m.status), ['pending', 'pending']);
syncPointMarks(new Set(), new Set([ref.id]), docA);
assert.deepEqual(pointMarks().map((m) => [m.refId, m.status]), [[ref.id, 'sent']], 'the sent circle stays, the removed chip takes its circle');
syncPointMarks(new Set(), new Set([ref.id]), docA);
assert.equal(pointMarks().length, 1, 'stays while the project is unchanged');
syncPointMarks(new Set(), new Set([ref.id]), { v: 2 });
assert.equal(pointMarks().length, 0, 'gone once the change lands');

console.log('pointAt.verify: ok');
