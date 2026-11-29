import assert from 'node:assert/strict';
import { chromaFrames, CHROMA_HOP_SEC } from './songChroma.ts';

const SR = 11025;
const tone = (freqs: number[], sec: number) => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => freqs.reduce((s, f) => s + 0.2 * Math.sin((2 * Math.PI * f * i) / SR), 0));
const top = (v: number[], n: number) => v.map((x, i) => [x, i] as const).sort((a, b) => b[0] - a[0]).slice(0, n).map(([, i]) => i).sort((a, b) => a - b);

// A4 (440 Hz): pitch class 9 is the strongest in every frame past the edges
const a = chromaFrames(tone([440], 2));
assert.equal(a.length, Math.ceil(2 / CHROMA_HOP_SEC));
for (const f of a.slice(2, -2)) { assert.equal(f.length, 12); assert.equal(f[9], 1); }
// a C major chord (C4 E4 G4): its three notes are the top classes
const c = chromaFrames(tone([261.63, 329.63, 392], 2));
for (const f of c.slice(2, -2)) assert.deepEqual(top(f, 3), [0, 4, 7]);
// a chord and the same chord an octave up look alike; a different chord does not
const cos = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i]!, 0) / Math.sqrt(x.reduce((s, v) => s + v * v, 0) * y.reduce((s, v) => s + v * v, 0));
const up = chromaFrames(tone([523.25, 659.25, 783.99], 2));
const am = chromaFrames(tone([220, 261.63, 329.63].map((f) => f * 1.5), 2)); // E minor-ish: E B G#? (a different chord)
assert.ok(cos(c[4]!, up[4]!) > 0.9);
assert.ok(cos(c[4]!, am[4]!) < cos(c[4]!, up[4]!) - 0.2);
// silence is all zeros
assert.ok(chromaFrames(new Float32Array(SR)).every((f) => f.every((x) => x === 0)));
console.log('songChroma.verify: ok');
