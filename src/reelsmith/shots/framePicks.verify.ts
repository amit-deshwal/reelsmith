import assert from 'node:assert/strict';
import { framePicks } from './framePicks';

// the shape of the logged runs: 32 shots, 14 words, a burst at the end, then black
const shots = Array.from({ length: 33 }, (_, i) => ({ shot: i, from: i * 0.9, to: (i + 1) * 0.9, ...(i === 32 ? { black: true } : {}) }));
const joins = shots.map((s) => ({ shot: s.shot, type: s.shot === 5 ? 'match-zoom' : s.shot % 3 ? 'cut' : 'whip' }));
const over = Array.from({ length: 14 }, (_, i) => ({ what: `words ${i}`, from: i * 1.8, to: i * 1.8 + 1.7 }));
const input = { fps: 30, totalFrames: 891, shots, burst: [26, 27, 28, 29, 30], joins, over };
const picks = framePicks(input);
assert.ok(picks.length <= 40); assert.equal(picks[0]!.frame, 0);
for (const s of shots.slice(0, 32)) assert.ok(picks.some((p) => p.frame >= s.from * 30 && p.frame < s.to * 30), `shot ${s.shot} is seen`);
assert.ok(picks.some((p) => /shot 5 match-zoom/.test(p.label)));
assert.deepEqual([...picks].sort((a, b) => a.frame - b.frame), picks);
assert.equal(new Set(picks.map((p) => p.frame)).size, picks.length);
// more shots than frames: the ends and the burst are still there
const few = framePicks({ ...input, max: 8 });
assert.equal(few.length, 8);
for (const s of [0, 31, 26, 27, 28, 29, 30]) assert.ok(few.some((p) => p.frame >= shots[s]!.from * 30 && p.frame < shots[s]!.to * 30), `shot ${s}`);
console.log('framePicks: ok');
