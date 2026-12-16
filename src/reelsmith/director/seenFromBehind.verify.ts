import assert from 'node:assert/strict';
import { behindViolation, fromBehind, lookAtOpening, openingMoment } from './seenFromBehind';

// back prompt on axis 0, front on axis 1; the model's real similarities run 0.3-0.43, so most of a picture is neither
const back = [[1, 0, 0]], front = [[0, 1, 0]];
const picture = (b: number, f: number) => [b, f, Math.sqrt(1 - b * b - f * f)];
assert.ok(fromBehind(picture(0.466, 0.389), back, front), 'the trail walkers');
assert.ok(!fromBehind(picture(0.4, 0.371), back, front), 'side on');
assert.ok(!fromBehind(picture(0.37, 0.3), back, front), 'a view with nobody close');
assert.ok(!fromBehind(picture(0.396, 0.36), back, front), 'a man facing the camera before a view');
assert.ok(!fromBehind(picture(0.421, 0.389), back, front), 'a dance floor');
assert.ok(!fromBehind(picture(0.39, 0.42), back, front), 'a group photo');

const plan = (first: string, o: object = {}): any => ({ sections: [{ move: 'cut', clips: [first, '#1'] }, { move: 'hold', clips: ['#2'] }], ...o });
const input = { clipNumber: (r: string) => Number(/^#(\d+)/.exec(r)?.[1]), story: 'make a reel of our trek' };
assert.deepEqual(openingMoment(plan('#14@0.5'), input), { n: 14, atSec: 0.5 });
assert.equal(openingMoment(plan('#14'), input), undefined, 'no moment pinned: the build picks it');
assert.equal(openingMoment(plan('#14@0', { shotList: true }), input), undefined);
assert.equal(openingMoment(plan('#14@0'), { ...input, tone: 'calm' }), undefined);
assert.equal(openingMoment(plan('#14@0'), { ...input, story: 'start with us walking into the woods' }), undefined);

const v = behindViolation(14, [{ n: 1, someone: true }, { n: 5 }, { n: 14, someone: true }])!;
assert.equal(v.rule, 'hook-behind');
assert.match(v.fix, /\(#1 show people\)/);
assert.equal(behindViolation(14, [{ n: 5 }, { n: 14, someone: true }]), undefined, 'nothing better to open on');
// RS-1307: a soft clip (blown up past 2x) is named last
assert.match(behindViolation(14, [{ n: 13, someone: true, soft: true }, { n: 2, someone: true }])!.fix, /\(#2, #13 show people\)/);

// RS-1307: the trail walk, tagged an empty view, seen from behind: one hook-behind, and no 'ends' for the opening
{
  const clips = [{ n: 1, someone: true }, { n: 2, someone: true }, { n: 3, someone: true }, { n: 12, view: true }, { n: 9, view: true }];
  const p: any = { sections: [{ move: 'cut', clips: ['#12@1', '#1'] }, { move: 'hold', clips: ['#2'] }, { move: 'hold', clips: ['#9@1'] }] };
  const ends = { rule: 'ends' as const, sections: [0, 2], issue: 'x', fix: 'y' };
  const looked: number[] = [];
  const look = async (n: number) => { looked.push(n); return true; };
  const out = await lookAtOpening([ends], p, { ...input, clips, refused: [] }, look);
  assert.deepEqual(looked, [12], 'one look at the opening frame');
  assert.deepEqual(out.map((x) => x.rule).sort(), ['ends', 'hook-behind']);
  const e = out.find((x) => x.rule === 'ends')!;
  assert.deepEqual(e.sections, [2], 'only the ending (all views) is left');
  assert.doesNotMatch(e.issue, /first picture/);
  // hook-behind already refused: still looked at for 'ends', and the hook half goes
  const again = await lookAtOpening([{ ...ends, sections: [0] }], p, { ...input, clips, refused: ['hook-behind'] }, look);
  assert.ok(!again.some((x) => x.sections?.includes(0)), 'nothing left on the opening');
  // nobody from behind in it: unchanged
  const same = await lookAtOpening([ends], p, { ...input, clips, refused: [] }, async () => false);
  assert.deepEqual(same, [ends]);
}
console.log('seenFromBehind: ok');
