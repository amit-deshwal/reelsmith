// The tiled face pass sees one face in several overlapping crops: mergeFaces keeps one box per face, the best scored.
import assert from 'node:assert/strict';
import { mergeFaces } from './peopleFinder';

const face = (x: number, y: number, score: number, w = 0.08) => ({ x, y, w, h: w * 0.75, score });
// the cave photo's blue-shirt man found in the full picture and two crops, and the man at the back once
const merged = mergeFaces([face(0.451, 0.575, 0.94), face(0.455, 0.577, 0.97), face(0.453, 0.58, 0.95), face(0.497, 0.297, 0.64, 0.066)]);
assert.equal(merged.length, 2, 'two people');
assert.deepEqual(merged[0], { x: 0.455, y: 0.577, w: 0.08, h: 0.06 }, 'the best-scored box of the three is kept');
// faces side by side are both kept
assert.equal(mergeFaces([face(0.1, 0.4, 0.9), face(0.2, 0.4, 0.9)]).length, 2);
assert.deepEqual(mergeFaces([]), []);
console.log('peopleFinderMerge.verify: ok');
