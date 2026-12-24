import assert from 'node:assert/strict';
import { darkEnding, emptyEnds, isEmptyView, planEndsViolations, showsSomeone, treatmentEnds } from './endsCheck';
import type { ShotLogClip } from './shotLog';

// the tags the visual model gives the Ghoradeshwar clips (2026-12-10) and three of the Goa ones
const tags = (scores: Record<string, number>): any => ({ tags: { scores, top: 'x', confidence: 1, samples: 1 } });
const clip = (n: number, kind: 'video' | 'image', scores: Record<string, number>): ShotLogClip => ({ n, kind, seconds: 10, ...tags(scores) });
const clips = [
  clip(1, 'image', { people: 0.58, workout: 0.26 }), clip(5, 'image', { city: 0.98 }), clip(6, 'image', { sunrise: 1 }),
  clip(9, 'video', { workout: 0.95 }), clip(10, 'video', { scenery: 0.8, forest: 0.1, sunrise: 0.06 }),
  clip(11, 'video', { sunrise: 0.54, scenery: 0.2, portrait: 0.1 }), clip(14, 'video', { forest: 0.4, action: 0.36, scenery: 0.08 }),
];
assert.deepEqual(clips.filter(isEmptyView).map((c) => c.n), [6, 10, 11], 'the trail with walkers and the shrine are not empty views');
assert.deepEqual(clips.filter(showsSomeone).map((c) => c.n), [1, 9, 14]);
assert.ok(isEmptyView(tags({ water: 0.96 })) && !isEmptyView(tags({ water: 0.37, detail: 0.18 })));
assert.ok(!isEmptyView({}), 'an untagged clip is never called a view');
assert.ok(!isEmptyView({ ...tags({ water: 0.96 }), who: 'with Rohan (close)' }));
assert.ok(!isEmptyView({ ...tags({ scenery: 0.9 }), features: { windows: [{ face: 0.05 }] } as never }));

const marks = clips.map((c) => ({ n: c.n, kind: c.kind, view: isEmptyView(c), someone: showsSomeone(c) }));
const both = emptyEnds({ hook: [11, 9], ending: [10, 6], clips: marks })!;
assert.deepEqual(both.ends, ['hook', 'ending']);
assert.match(both.fix, /#9, #14, #1 show people/, 'moving clips before photos');
assert.equal(emptyEnds({ hook: [9, 11], ending: [10, 1], clips: marks }), undefined, 'people first, and people among the last');
assert.equal(emptyEnds({ hook: [9], ending: [], clips: marks }), undefined, 'an end card casts nothing');
assert.equal(emptyEnds({ hook: [11], ending: [10], clips: marks, tone: 'calm' }), undefined);
assert.deepEqual(emptyEnds({ hook: [11], ending: [10], clips: marks, story: 'open on the sunrise, then us' })!.ends, ['ending']);
assert.equal(emptyEnds({ hook: [9], ending: [10], clips: marks, story: 'our trek. End with the view from the top' }), undefined);
assert.equal(emptyEnds({ hook: [11], ending: [10], clips: marks.map((c) => ({ ...c, someone: c.n === 1 })) }), undefined, 'one clip of people: a reel about the place');

// the user's own call names the reel's opening or ending; the bare words are about the day
{
  const ends = (story: string) => emptyEnds({ hook: [11], ending: [10], clips: marks, story })?.ends ?? [];
  for (const s of ['our first trip to the beach', 'the trek starts at the beach', 'we begin with a drive to the lake', 'the last day at the lake', 'we stayed close to the sea', 'at last the mountains', 'the day ends with a sunset swim', 'give it a strong hook. Lots of sea']) assert.deepEqual(ends(s), ['hook', 'ending'], s);
  for (const s of ['start the reel on the beach', 'first the sunrise, then us', 'use the beach. Opening shot: the sea', 'the hook should be the waterfall', 'open with a drone view']) assert.deepEqual(ends(s), ['ending'], s);
  for (const s of ['finish on the sunset', 'last shot is the lake', 'the ending: the sea at night', 'close it with the view', 'last, the sunset']) assert.deepEqual(ends(s), ['hook'], s);
}

const plan = (a: string[], b: string[]): any => ({ version: 1, ratio: '9:16', sections: [{ move: 'cut', clips: a }, { move: 'hold', clips: b }] });
const input = { clips: marks, clipNumber: (r: string) => Number(/^#(\d+)/.exec(r)?.[1]), story: 'make a reel of our Ghorawadeshwar trek' };
assert.deepEqual(planEndsViolations(plan(['#11@2'], ['#10']), input).map((x) => [x.rule, x.sections]), [['ends', [0, 1]]]);
assert.deepEqual(planEndsViolations(plan(['#9@2'], ['#10']), input).map((x) => x.sections), [[1]]);
assert.deepEqual(planEndsViolations(plan(['#9@2'], ['#1']), input), []);
assert.deepEqual(planEndsViolations({ ...plan(['#11'], ['#10']), shotList: true }, input), [], 'a shot list is the user\'s own cut');
// a named group: one refusal, not two
const grouped = { ...input, story: 'trek with the boys', clips: marks.map((c) => ({ ...c, group: c.n === 1 })) };
assert.deepEqual(planEndsViolations(plan(['#11'], ['#10']), grouped).map((x) => x.rule), ['group']);

assert.match(treatmentEnds({ story: input.story, tone: 'playful', parts: [{ clips: ['#11@2'] }, { clips: ['#1'] }] }, clips, input.clipNumber)!.issue, /first picture is a view with nobody in it \(#11\)/);
// RS-1316: a dim last shot is named when people in daylight are there to end on
{
  const lit = (n: number, luma: number) => ({ n, kind: 'video', seconds: 4, tags: { scores: { people: 0.9 } }, features: { windows: [{ startFrame: 0, endFrame: 120, exposure: 0.5, color: { r: luma, g: luma, b: luma, luma } }] } }) as unknown as Parameters<typeof darkEnding>[2][number];
  const clips = [lit(1, 0.24), lit(2, 0.62)];
  const at = (r: string) => ({ n: Number(r.slice(1)) });
  assert.match(darkEnding(['#1'], 'goa with the boys', clips, at, 30)!.fix, /#2/);
  assert.equal(darkEnding(['#2'], 'goa with the boys', clips, at, 30), undefined);
  assert.equal(darkEnding(['#1'], 'end it in the club', clips, at, 30), undefined, 'asked for');
  assert.equal(darkEnding(['#1'], 'goa', [lit(1, 0.24)], at, 30), undefined, 'nothing brighter to end on');
}
console.log('endsCheck: ok');
