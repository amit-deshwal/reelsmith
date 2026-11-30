// RS-1286 speed: a short shaky clip is steadied whole, once, whatever span a build asks for; a longer one on whole
// seconds, so spans a frame apart (each rebuild) share one copy.
import assert from 'node:assert/strict';
import { steadyRange, WHOLE_CLIP_SEC } from './stabilize.ts';

// the run of 2026-11-30: spans of a 5.8 s clip 2.600, 2.617 and 2.633 s long each made a new copy; now one
for (const seconds of [2.6, 2.617, 2.633]) assert.deepEqual(steadyRange(5.82, 2.9, seconds), { startSec: 0, seconds: 5.82 });
assert.deepEqual(steadyRange(WHOLE_CLIP_SEC, 12, 3), { startSec: 0, seconds: WHOLE_CLIP_SEC });
// a long clip: the span widened to whole seconds, never past the end
assert.deepEqual(steadyRange(90, 40.37, 2.6), { startSec: 40, seconds: 3 });
assert.deepEqual(steadyRange(90, 40.37, 2.617), { startSec: 40, seconds: 3 });
assert.deepEqual(steadyRange(42.5, 40.2, 2.6), { startSec: 40, seconds: 2.5 });
// unknown length: the widened span
assert.deepEqual(steadyRange(0, 1.5, 2), { startSec: 1, seconds: 3 });

console.log('stabilize.verify: ok');
