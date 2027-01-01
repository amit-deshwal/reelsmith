import assert from 'node:assert/strict';
import { trackStep } from './objectTrack.ts';

assert.equal(trackStep(60, 120), 2, 'a long span at 60 fps');
assert.equal(trackStep(60, 31), 1, 'a fast zoom keeps every frame');
assert.equal(trackStep(30, 200), 1, 'at 30 fps the frames are already far apart');
console.log('trackStep.verify: ok');
