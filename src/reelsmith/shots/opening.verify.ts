import assert from 'node:assert/strict';
import type { Shot, ShotPlan } from '../../../shared/reelsmith/shotPlan';
import type { AssemblyClip } from '../assembler/types';
import { layoutShots } from './layoutShots';
import { keepOpeningFace } from './opening';

const fps = 30, clip = { assetId: 'a', name: 'a.mov', src: '/m/a', kind: 'video', width: 1080, height: 1920, durationInFrames: 600 } as AssemblyClip;
const run = async (shot: Partial<Shot>, face: (sec: number) => boolean) => {
  const plan: ShotPlan = { version: 2, ratio: '9:16', shots: [{ clip: 'a@5', beats: 4, ...shot }] };
  let looks = 0;
  const r = await keepOpeningFace(plan, layoutShots(plan, [clip], (b) => b * 0.5, fps), fps, async ({ sec }) => { looks += 1; return face(sec) ? [{ x: 0.3, y: 0.2, w: 0.4, h: 0.7, score: 1, face: { x: 0.4, y: 0.2, w: 0.2, h: 0.15 } }] : []; }, ['a@9', 'b@3']);
  return { ...r, looks };
};
assert.deepEqual([(await run({}, () => true)).moved, (await run({}, () => true)).note], [false, undefined]);
assert.equal((await run({}, () => false)).looks, 1, 'no face to lose: one look');
const gone = await run({}, (s) => s < 5.45);
assert.equal(gone.plan.shots[0]!.clip, 'a@4.5'); assert.match(gone.note!, /0.5 s earlier/);
const tied = await run({ accents: [{ type: 'grey', beat: 0, on: 'man' }] }, (s) => s < 5.45);
assert.equal(tied.moved, false); assert.match(tied.note!, /hangs on that second.*b@3/); assert.doesNotMatch(tied.note!, /a@9/);
const never = await run({}, (s) => s === 5);
assert.equal(never.moved, false); assert.match(never.note!, /b@3 could open/); assert.ok(never.looks <= 12);

// a line over the first second: a face that leans in and fills the frame between the usual looks (Goa v4)
const lean = async (tall: (sec: number) => number, words: object = { text: 'early nights', beat: 0, beats: 3 }, shot: Partial<Shot> = {}) => {
  const plan = { version: 2, ratio: '9:16', shots: [{ clip: 'a@5', beats: 4, ...shot }], words: [words] } as ShotPlan;
  let looks = 0;
  const r = await keepOpeningFace(plan, layoutShots(plan, [clip], (b) => b * 0.5, fps), fps, async ({ sec }) => { looks += 1; const h = tall(sec); return h ? [{ x: 0.3, y: 0.2, w: 0.4, h: 0.7, score: 1, face: { x: 0.4, y: 0.2, w: 0.2, h } }] as never : []; }, ['a@9', 'b@3']);
  return { ...r, looks };
};
const close = (from: number, to: number) => (s: number) => (s > from && s < to ? 0.42 : 0.18);
assert.equal((await lean(() => 0.18)).note, undefined);
const freed = await lean(close(5.55, 5.7));
assert.equal(freed.plan.shots[0]!.clip, 'a@4.5'); assert.match(freed.note!, /filled the frame.*0.5 s earlier, where the line has room\.$/);
const nowhere = await lean((s) => close(0, 99)(s));
assert.equal(nowhere.moved, false); assert.match(nowhere.note!, /open on a wider shot.*b@3 could open/);
assert.equal((await lean(close(5.55, 5.7), { text: 'later', beat: 2, beats: 2 })).note, undefined, 'no line over the first beat: the close-up is fine');
assert.match((await lean(close(5.55, 5.7), undefined, { accents: [{ type: 'grey', beat: 0, on: 'man' }] })).note!, /open on a wider shot/);
// the face leaves, and the only start where it stays is a close-up: moved, and said
const both = await lean((s) => (s > 5.4 ? 0 : s > 4.6 && s < 5 ? 0.4 : 0.18));
assert.equal(both.moved, true); assert.match(both.note!, /left within a second.*(where it stays\.|has no height clear)/);
// 0.5 s later the finder sees faces in the blur at the three main looks, and none at one between: not a start
const blur = await lean((s) => (s > 5.1 && s < 5.3 ? 0.42 : Math.abs(s - 6.25) < 0.04 ? 0 : s < 4.99 ? 0 : 0.18));
assert.notEqual(blur.plan.shots[0]!.clip, 'a@5.5');
console.log('opening: ok');
