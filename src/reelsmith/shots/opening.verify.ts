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
console.log('opening: ok');
