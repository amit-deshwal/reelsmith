// Flash cuts dim their white over darker moments (2026-12-08: a club shot took a 70% flash and read as a white frame).
import assert from 'node:assert/strict';
import { flashFor, lumaAt } from './moves';
import type { AssemblyClip } from '../assembler/types';

assert.deepEqual(flashFor(undefined, 5), { opacity: 0.7, frames: 5 });
assert.deepEqual(flashFor(0.8, 5), { opacity: 0.7, frames: 5 });
assert.deepEqual(flashFor(0.1, 5), { opacity: 0.25, frames: 3 });
const mid = flashFor(0.35, 5);
assert.ok(mid.opacity > 0.25 && mid.opacity < 0.7, String(mid.opacity));
assert.equal(flashFor(0.1, 2).frames, 2);

const col = (luma: number) => ({ r: luma, g: luma, b: luma, luma });
const clip = {
  assetId: 'a', name: 'a', src: '/a.mp4', kind: 'video', durationInFrames: 300, score: 0.5,
  sourceAnalysis: { minShotFrames: 10, shotBoundariesFrame: [], windows: [
    { startFrame: 0, endFrame: 60, score: 0.5, color: col(0.8) },
    { startFrame: 60, endFrame: 120, score: 0.5, color: col(0.2) },
  ] },
} as AssemblyClip;
assert.equal(lumaAt(clip, 70, 20), 0.2);
assert.equal(lumaAt(clip, 50, 20), 0.5);
assert.equal(lumaAt({ ...clip, sourceAnalysis: undefined, color: { r: 1, g: 1, b: 1 } }, 0, 10), 1);
assert.equal(lumaAt({ ...clip, sourceAnalysis: undefined }, 0, 10), undefined);
console.log('flashCuts ok');
