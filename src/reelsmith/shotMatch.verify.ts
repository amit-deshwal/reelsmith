import assert from 'node:assert/strict';
import { MATCH_EFFECT_ID, matchEffect } from './shotMatch';

// effect: neutral gain maps to the neutral wheel, gain 1.3 stays inside 0..1
const e = matchEffect([1, 1.3, 0.8]);
assert.equal(e.id, MATCH_EFFECT_ID);
assert.deepEqual((e.overrides as { gainColor: number[] }).gainColor.map((v) => Math.round(v * 1000) / 1000), [0.5, 0.7, 0.367]);
console.log('shotMatch.verify: ok');
