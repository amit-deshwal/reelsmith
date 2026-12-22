import assert from 'node:assert/strict';
import type { AssemblyClip } from '../assembler/types';
import { carryStart, headingBefore, headingOf, sweepsOf, whipWay } from './carryMotion';

const fps = 30, o = { fps, W: 1080, H: 1920 };
/** A clip whose picture moves `dx` of its width in each quarter second. */
const clip = (id: string, dx: number[], extra: { dy?: number[]; motion?: number[]; exposure?: number[]; cuts?: number[] } = {}): AssemblyClip => {
  const seconds = dx.length / 4;
  return {
    assetId: id, name: id, src: `/${id}.mp4`, kind: 'video', width: 1080, height: 1920, durationInFrames: seconds * fps, score: 0.5,
    sourceAnalysis: {
      minShotFrames: 15, shotBoundariesFrame: extra.cuts ?? [],
      windows: Array.from({ length: Math.ceil(seconds / 2) }, (_, k) => ({ startFrame: k * 60, endFrame: Math.min(seconds, k * 2 + 2) * fps, score: 0.5, exposure: extra.exposure?.[k] ?? 0.8 })),
      motionCurve: { hz: 4, values: extra.motion ?? dx.map(() => 0.1) }, panCurve: { hz: 4, dx, dy: extra.dy ?? dx.map(() => 0) },
    },
  } as AssemblyClip;
};
const still = (n: number) => new Array<number>(n).fill(0);
const sweep = (n: number, v: number) => new Array<number>(n).fill(v);
// 4 s: still, then two seconds of the picture going left (the camera pans right)
const left = clip('left', [...still(8), ...sweep(8, -0.05)]);
const right = clip('right', [...still(8), ...sweep(8, 0.05)]);

// a sweep has one way; drift, a turn, a bounce and a strobe have none
assert.deepEqual(headingOf(left.sourceAnalysis, 2.5, 3), { way: 'left', speed: 0.2 });
assert.equal(headingOf(left.sourceAnalysis, 0.5, 1), undefined);
assert.equal(headingOf(clip('drift', sweep(8, 0.02)).sourceAnalysis, 0, 1), undefined);
assert.equal(headingOf(clip('turn', [0, 0.08, 0.08, 0.08, -0.02]).sourceAnalysis, 0, 1.25), undefined);
assert.equal(headingOf(clip('walk', sweep(8, 0.05), { dy: sweep(8, 0.05) }).sourceAnalysis, 0, 1), undefined);
assert.equal(headingOf(clip('strobe', sweep(8, 0.05), { motion: sweep(8, 0.7) }).sourceAnalysis, 0, 1), undefined);
assert.equal(headingOf(undefined, 0, 1), undefined, 'a clip read before the pan curve');
assert.deepEqual(sweepsOf(left.sourceAnalysis).map((s) => [s.way, s.from, s.to]), [['left', 1.75, 3.75]]);
assert.deepEqual(sweepsOf(clip('short', [...still(4), ...sweep(2, 0.06), ...still(4)]).sourceAnalysis), [], 'too short to hold a shot');

// the whip goes the way the camera goes out of the first shot, else into the second; a named direction is not touched
const shot = (c: AssemblyClip, startFrame: number, src: number, frames = 30) => ({ startFrame, item: { kind: 'video', sourceAssetId: c.assetId, srcInFrame: src, durationInFrames: frames } });
const all = [left, right];
assert.equal(whipWay('whip-blur', shot(right, 0, 80), shot(left, 30, 0), all, o), 'right');
assert.equal(whipWay('whip-blur', shot(right, 0, 0), shot(left, 30, 65), all, o), 'left');
assert.equal(whipWay('whip-blur', shot(right, 0, 0), shot(left, 30, 0), all, o), undefined, 'nothing moves: the catalogue direction');
assert.equal(whipWay('swipe-up', shot(right, 0, 80), shot(left, 30, 0), all, o), undefined);
assert.equal(headingBefore(shot(right, 0, 80), 31, all, o), undefined, 'the shot before does not touch the cut');

// the next shot starts in its sweep when the last one ended in one, at most half a second away
const base = { ...o, move: 'hold', frames: 30, taken: [] };
assert.equal(carryStart(left, { ...base, start: 45, from: 'left' }), 53);
assert.equal(carryStart(left, { ...base, start: 60, from: 'left' }), 60, 'it already does');
assert.equal(carryStart(left, { ...base, start: 10, from: 'left' }), 10, 'nothing near sweeps');
assert.equal(carryStart(right, { ...base, start: 45, from: 'left' }), 45, 'not into the opposite way');
assert.equal(carryStart(right, { ...base, start: 53, from: 'left' }), 46, 'out of a turn of direction');
assert.equal(carryStart(left, { ...base, start: 45 }), 45, 'nothing to match');
assert.equal(carryStart(left, { ...base, start: 45, from: 'left', move: 'velocity' }), 45);
assert.equal(carryStart(left, { ...base, start: 45, from: 'left', speed: 2 }), 45);
// the last shot before a whip ends in its sweep
assert.equal(carryStart(left, { ...base, start: 28, whipsOut: true }), 36);
// never into the dark, over a cut inside the clip, or onto a stretch already in the reel (its own note aside)
assert.equal(carryStart(clip('dark', left.sourceAnalysis!.panCurve!.dx, { exposure: [0.3, 0] }), { ...base, start: 38, from: 'left' }), 38);
assert.equal(carryStart(clip('cut', left.sourceAnalysis!.panCurve!.dx, { cuts: [80] }), { ...base, start: 45, from: 'left' }), 45);
assert.equal(carryStart(left, { ...base, start: 45, from: 'left', taken: [[76, 110]] }), 45);
assert.equal(carryStart(left, { ...base, start: 45, from: 'left', taken: [[45, 75]] }), 53);
console.log('carryMotion.verify: ok');
