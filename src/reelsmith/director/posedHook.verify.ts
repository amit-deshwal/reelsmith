import assert from 'node:assert/strict';
import { doingScore, posedHook, posedViolations, type PosedClip } from './posedHook';

// the Ghoradeshwar clips, by the visual model's tags (2026-12-11)
const tags = (scores: Record<string, number>): any => ({ scores, top: 'x', confidence: 1, samples: 1 });
assert.ok(doingScore({ kind: 'video', tags: tags({ workout: 0.95 }) }) > 0.9);
assert.equal(doingScore({ kind: 'image', tags: tags({ workout: 0.7 }) }), 0, 'a group photo the model calls a workout');
assert.equal(doingScore({ kind: 'video' }), 0);
const curve = { hz: 4, values: Array.from({ length: 40 }, (_, i) => (i >= 20 && i < 26 ? 0.6 : 0.05)) };
const clips: PosedClip[] = [
  { n: 1, kind: 'image', someone: true, seconds: 5, doing: 0 },
  { n: 6, kind: 'image', someone: false, seconds: 5, doing: 0 },
  { n: 9, kind: 'video', someone: true, seconds: 10, doing: 0.95, features: { motionCurve: curve } as never },
  { n: 14, kind: 'video', someone: true, seconds: 6, doing: 0.4 },
  { n: 10, kind: 'video', someone: false, seconds: 6, doing: 0 },
];
const f = posedHook(1, clips)!;
assert.match(f.issue, /posed photo \(#1\)/);
assert.match(f.fix, /#9@(4\.75|5), #14\)/, 'the liveliest moment of the clip that does most');
assert.equal(posedHook(9, clips), undefined);
assert.equal(posedHook(6, clips), undefined, 'a view is the ends rule');
assert.equal(posedHook(1, clips, { tone: 'calm' }), undefined);
assert.equal(posedHook(1, clips, { story: 'our trek. Start with the group photo' }), undefined);
assert.ok(posedHook(1, clips, { story: 'our first trek, photos and clips with the gang' }), 'the word first alone is no wish');
assert.equal(posedHook(1, clips, { story: 'first the group photo, then the climb' }), undefined);
assert.equal(posedHook(1, clips.filter((c) => !c.doing)), undefined, 'nothing better to open on');

const plan = (first: string, o: object = {}): any => ({ sections: [{ move: 'photo-3d', clips: [first] }, { move: 'hold', clips: ['#9'] }], ...o });
const input = { clips, clipNumber: (r: string) => Number(/^#(\d+)/.exec(r)?.[1]) };
assert.equal(posedViolations(plan('#1'), input)[0]!.rule, 'hook-posed');
assert.deepEqual(posedViolations(plan('#1', { shotList: true }), input), []);
assert.deepEqual(posedViolations(plan('#9@2'), input), []);
// RS-1307: a small clip is named after a sharp one, with how to show it
{
  const soft = clips.map((c) => (c.doing ? { ...c, soft: true } : c));
  const sharp = { n: 20, kind: 'video' as const, someone: true, doing: 0.4, seconds: 6 };
  assert.equal(posedHook(1, soft), undefined, 'RS-1316: nothing sharp to open on instead: the photo may open');
  const f = posedHook(1, [...soft, sharp])!;
  assert.match(f.fix, /\(#20[^,]*, #\d+[^)]*\(small: as a split with layout rows/);
}
console.log('posedHook: ok');
