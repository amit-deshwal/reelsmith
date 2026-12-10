import assert from 'node:assert/strict';
import { behindViolation, fromBehind, openingMoment } from './seenFromBehind';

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
console.log('seenFromBehind: ok');
