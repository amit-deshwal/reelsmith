import assert from 'node:assert/strict';
import { tallyPair, type PairAnswer } from './compare.mts';

const all = (s: PairAnswer['overall'], firstIs: 'a' | 'b') => ({ opening: s, story: s, look: s, overall: s, why: '', firstIs });
assert.equal(tallyPair([all('second', 'a'), all('first', 'b')]).overall, 1, 'B wins from either side');
assert.equal(tallyPair([all('first', 'a'), all('first', 'b')]).overall, 0.5, 'a judge that always says "first" decides nothing');
assert.equal(tallyPair([all('same', 'a'), all('second', 'a')]).overall, 0.75);
console.log('directorEval compare: ok');
