import assert from 'node:assert/strict';
import { onLiveDetectors, type Guarded } from './peopleFinder';

// a detector whose graphics context was dropped answers with nobody, or nonsense: it is made again and asked again
const world = (dropDuring: number[] = [], lostAtFirst = false) => {
  let made = 0, asked = 0;
  let now: Guarded<{ n: number }> | null = null, lost = false;
  const load = async () => { if (!now) { made += 1; lost = lostAtFirst && made === 1; const n = made; now = { tasks: { n }, lost: () => lost }; } return now; };
  const drop = () => { now = null; };
  const work = (t: { n: number }) => { asked += 1; if (dropDuring.includes(asked)) { lost = true; return 'nonsense'; } return `found by ${t.n}`; };
  return { load, drop, work, count: () => [made, asked] };
};
{ const w = world(); assert.equal(await onLiveDetectors(w.load, w.drop, w.work), 'found by 1'); assert.deepEqual(w.count(), [1, 1]); }
{ const w = world([], true); assert.equal(await onLiveDetectors(w.load, w.drop, w.work), 'found by 2'); assert.deepEqual(w.count(), [2, 1], 'a lost one is not asked'); }
{ const w = world([1]); assert.equal(await onLiveDetectors(w.load, w.drop, w.work), 'found by 2'); }
{ const w = world([1, 2]); await assert.rejects(onLiveDetectors(w.load, w.drop, w.work), /keeps dropping/, 'nonsense is never returned'); }
assert.equal(await onLiveDetectors(async () => null, () => {}, () => 1), null);
console.log('peopleFinderLost.verify: ok');
