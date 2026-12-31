import assert from 'node:assert/strict';
import { samplePlanKey, sceneAwareSamplePlan, sparselySampled, videoSamplePlan } from './mediaFrames';
import { DEFAULT_SAMPLING_CONFIG } from './samplingConfig';

const staticInterview = sceneAwareSamplePlan(30 * 60, []);
assert.equal(staticInterview.length, 1, 'a long locked-off shot must not burn the semantic budget on duplicate frames');
assert.equal(staticInterview[0]?.sampleTime, 15 * 60);

const withFlashCut = sceneAwareSamplePlan(120, [30, 30.5, 60, 90], 3);
assert.equal(withFlashCut.length, 3, 'scene-aware sampling obeys the total budget');
assert.ok(
  withFlashCut.some((sample) => sample.sceneStart === 30 && sample.sceneEnd === 30.5),
  'a short but meaningful shot is retained when long shots compete for the budget',
);
assert.ok(withFlashCut.every((sample) => {
  assert.ok(sample.sceneStart !== undefined);
  assert.ok(sample.sceneEnd !== undefined);
  return sample.sampleTime >= sample.sceneStart && sample.sampleTime < sample.sceneEnd;
}), 'every embedding timestamp remains inside its traceable scene range');
assert.equal(new Set(withFlashCut.map((sample) => sample.sceneId)).size, withFlashCut.length);

const manyShots = sceneAwareSamplePlan(
  1_800,
  Array.from({ length: 180 }, (_, index) => (index + 1) * 9.9),
  96,
);
assert.equal(manyShots.length, 96, 'long videos retain a bounded adaptive index size');
assert.ok(manyShots.at(-1)!.sampleTime > 1_700, 'budgeted coverage reaches the end of a long source');

// the plan every reader shares: about every 3 s, 48 at most
const times = (d: number, cuts: number[] | null = null) => videoSamplePlan(d, DEFAULT_SAMPLING_CONFIG, cuts).map((x) => x.sampleTime);
assert.deepEqual(times(9), [1.5, 4.5, 7.5]);
assert.equal(times(0.1).length, 1);
assert.equal(times(45).length, 15);
assert.equal(times(1_000).length, 48);
// an uncut take of over a minute is covered as well as a shorter one, and stays one scene in the search
const take = videoSamplePlan(65, DEFAULT_SAMPLING_CONFIG, []);
assert.ok(take.length >= 20 && take.length <= 24, `${take.length} frames`);
assert.equal(new Set(take.map((x) => x.sceneId)).size, 1);
// each shot's middle is kept, the grid fills the rest, in order and inside the scene it names
const cutUp = videoSamplePlan(90, DEFAULT_SAMPLING_CONFIG, [30, 30.5, 60]);
assert.ok(cutUp.some((x) => x.sampleTime === 30.25));
assert.ok(cutUp.length > 25 && cutUp.length <= 48);
assert.ok(cutUp.every((x, i) => (i === 0 || x.sampleTime > cutUp[i - 1]!.sampleTime) && x.sampleTime >= x.sceneStart! && x.sampleTime < x.sceneEnd!));
assert.equal(videoSamplePlan(1_800, DEFAULT_SAMPLING_CONFIG, Array.from({ length: 180 }, (_, i) => (i + 1) * 9.9)).length, 48);
// no scene detection, or a short video: the grid alone
assert.deepEqual(times(50, [10]), times(50));
// vectors of the old plan are read again, this plan's never are
assert.ok(sparselySampled([11.5], DEFAULT_SAMPLING_CONFIG));
assert.ok(sparselySampled([2, 17, 32], DEFAULT_SAMPLING_CONFIG));
for (const d of [0.1, 2, 9, 45, 65, 150, 1_000]) for (const cuts of [null, [], [d / 3]]) assert.equal(sparselySampled(times(d, cuts), DEFAULT_SAMPLING_CONFIG), false, `${d} s`);
assert.notEqual(samplePlanKey(DEFAULT_SAMPLING_CONFIG), samplePlanKey({ ...DEFAULT_SAMPLING_CONFIG, intervalSeconds: 5 }));

console.log('mediaFrames.verify: ok');
