import assert from 'node:assert/strict';
import type { ShotPlan } from '../../../shared/reelsmith/shotPlan';
import { copyNotes, readingNotes } from './wordNotes';

const at = (text: string, seconds: number, more: object = {}) => ({ words: { text, beat: 0, beats: 2, ...more } as never, start: 0, end: seconds * 30 });
assert.match(readingNotes([at('it was supposed to be a chill trip', 1)], 30)[0]!, /too fast to read/);
assert.deepEqual(readingNotes([at('GOA', 0.4), at('it was supposed to be a chill trip', 4)], 30), []);
const plan = (...texts: string[]) => ({ version: 2, ratio: '9:16', shots: [], words: texts.map((text, i) => ({ text, beat: i * 4, beats: 4 })) }) as unknown as ShotPlan;
assert.deepEqual(copyNotes(plan('bro said 1 chill day', 'NOBODY SLEPT'), 'a trip to Goa'), []);
const notes = copyNotes(plan('GOA', 'road trip with the boys', 'tag a friend'), 'our road trip with the boys').join(' ');
assert.match(notes, /hook "GOA" scores/); assert.match(notes, /repeats the user's brief/); assert.match(notes, /engagement bait/);
assert.deepEqual(copyNotes(plan('PURE BLISS'), 'put "Pure bliss" on it'), []);
console.log('wordNotes: ok');
