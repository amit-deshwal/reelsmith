import assert from 'node:assert/strict';
import { OUTLINE, outlineLikeness, outlineOf } from '../../../shared/reelsmith/objectTrack';
import type { ShotPlan } from '../../../shared/reelsmith/shotPlan';
import type { AssemblyMusic } from '../assembler/types';
import { LIKE } from './compileShots';
import { dropStart, shapeNotes, wholeDrop } from './shotShape';

const plan = (more: Partial<ShotPlan> = {}): ShotPlan => ({ version: 2, ratio: '9:16', shots: [{ clip: 'a', beats: 8 }, { clip: 'black', beats: 4, part: 'title' }, { clip: 'b', beats: 24, part: 'drop' }], ...more });
// a quiet bar before beat 64 and a loud song after it; a smaller step at beat 16
const energy = Array.from({ length: 128 }, (_, i) => (i < 16 ? 0.2 : i >= 60 && i < 64 ? 0.05 : i >= 64 ? 0.4 : 0.28));
const song = { durationSec: 64, beatTimesSec: energy.map((_, i) => i * 0.5), beatsPerBar: 4, downbeatIndex: 0, energyPerBeat: energy } as AssemblyMusic;
assert.equal(dropStart(plan(), song), (64 - 12) * 0.5);
assert.equal(dropStart(plan({ musicStart: 3 }), song), null, 'a second the plan names is kept');
assert.equal(dropStart(plan({ shots: [{ clip: 'a', beats: 8 }] }), song), null);

const uneven = wholeDrop(plan({ shots: [{ clip: 'a', beats: 4.5 }, { clip: 'b', beats: 4, part: 'drop' }], words: [{ text: 'x', beat: 1, beats: 1 }, { text: 'y', beat: 4.5, beats: 1 }] }));
assert.equal(uneven.shots[0]!.beats, 5); assert.deepEqual(uneven.words!.map((w) => w.beat), [1, 5]);
assert.equal(wholeDrop(plan({ musicStart: 3, shots: [{ clip: 'a', beats: 4.5 }, { clip: 'b', beats: 4, part: 'drop' }] })).shots[0]!.beats, 4.5);

const notes = shapeNotes(plan());
assert.match(notes[0]!, /shots\[1\] is 4 beats of plain black/); assert.match(notes[1]!, /beats 0 to 8, beats 12 to 36/); assert.match(notes[2]!, /words as a layer/);
// the end may close on black, and a blink of it is a cut
assert.deepEqual(shapeNotes(plan({ shots: [{ clip: 'a', beats: 2 }, { clip: 'black', beats: 1 }, { clip: 'b', beats: 3 }, { clip: 'black', beats: 2 }] })), []);
assert.deepEqual(shapeNotes(plan({ shots: [{ clip: 'a', beats: 2 }, { clip: 'b', beats: 3 }] })), []);

// outlines: a disc on a disc is alike at any size, a disc on a thin ellipse is not
const disc = (() => { const m = new Uint8Array(96 * 96); for (let y = 0; y < 96; y += 1) for (let x = 0; x < 96; x += 1) if (Math.hypot(x - 47.5, y - 47.5) < 40) m[y * 96 + x] = 255; return outlineOf(m, 96, 96, [8 / 96, 8 / 96, 80 / 96, 80 / 96]); })();
assert.equal(disc.length, OUTLINE ** 2);
assert.ok(outlineLikeness({ outline: disc, aspect: 1 }, { outline: disc, aspect: 0.95 }) > 0.9);
assert.ok(outlineLikeness({ outline: disc, aspect: 1 }, { outline: disc, aspect: 0.35 }) < LIKE);
console.log('shotShape: ok');
