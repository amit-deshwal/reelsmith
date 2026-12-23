// RS-1314: which seconds of a clip are looked at for faces, and that a clip without reactions costs nothing.
import assert from 'node:assert/strict';
import { reactionSpans } from '../../shared/reelsmith/reactionFaces.ts';
import { reactionFaces } from './reactionFaces.ts';

const m = (tag: string, from: number, to: number, peak = 0.7) => ({ tag, from, to, peak }) as never;
assert.deepEqual(reactionSpans(undefined, 10), []);
assert.deepEqual(reactionSpans([m('talking', 1, 3), m('splash', 4, 5)], 10), []);
assert.deepEqual(reactionSpans([m('shouting', 20, 21.5)], 30), [{ from: 19, to: 22.2 }], 'a second before the sound');
assert.deepEqual(reactionSpans([m('laughter', 0.5, 9.9)], 10), [{ from: 0, to: 5.5 }], 'five seconds of a long roar');
assert.deepEqual(reactionSpans([m('laughter', 2, 3), m('cheering', 3.5, 4)], 10), [{ from: 1, to: 4.7 }], 'joined');
assert.equal(reactionSpans([1, 11, 21, 31, 41, 51].map((s) => m('laughter', s, s + 1, s / 100)), 60).length, 4, 'the strongest four');
assert.equal(await reactionFaces('/no/such/file.mp4', undefined), undefined);
assert.deepEqual(await reactionFaces('/no/such/file.mp4', [m('talking', 1, 2)]), []);
assert.equal(await reactionFaces('/no/such/file.mp4', [m('laughter', 1, 2)]), undefined, 'unreadable: not said to be empty');
console.log('reactionFaces.verify ok');
