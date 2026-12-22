import assert from 'node:assert/strict';
import type { WindowFeatures } from '../assembler/scoring';
import type { ShotLogClip } from './shotLog';
import { fitAndJoins, joinLines, unusedFirst } from './footageJoins';

const fps = 30;
const win = (startSec: number, w: Partial<WindowFeatures> = {}): WindowFeatures => ({ startFrame: startSec * fps, endFrame: (startSec + 2) * fps, sharpness: 0.7, exposure: 0.7, motion: 0.2, subject: 0.1, speech: false, ...w });
const clip = (n: number, dx: number[], scores: Record<string, number> = {}, w: Partial<WindowFeatures> = {}): ShotLogClip => ({
  n, kind: 'video', seconds: dx.length / 4, tags: { scores: scores as never, top: 'scenery' as const, confidence: 0.5, samples: 4 },
  features: { assetId: `c${n}`, dHash: '0', windows: [win(0, w), win(2, w)], panCurve: { hz: 4, dx, dy: dx.map(() => 0) } },
});
const at = (from: number, n: number, v: number) => Array.from({ length: 16 }, (_, i) => (i > from * 4 && i <= from * 4 + n ? v : 0));
const clips = [clip(1, at(1, 8, -0.05)), clip(2, at(0.5, 6, -0.05)), clip(3, at(1, 8, 0.05), { water: 0.4 }), clip(4, at(0, 0, 0), { sunrise: 0.3 })];
const [cut, place] = joinLines(clips, fps);
// two clips sweep left: they are named, longest first; the only one that sweeps right has no partner
assert.match(cut!, /left #1@1 #2@0\.5$/);
assert.equal(place, 'a new place → ripple-dissolve into #3@0');
// the project's next reel hears another way in
assert.match(joinLines(clips, fps, new Set(['ripple-dissolve']))[1]!, /light-leak into #4@0/);
// nothing sweeps, nothing suits: no line
assert.deepEqual(joinLines([clip(1, at(0, 0, 0))], fps), []);
// a dark sweep is not offered
assert.equal(joinLines([clips[0]!, clip(2, at(0.5, 6, -0.05), {}, { exposure: 0.1 })], fps).length, 0);
// what earlier reels used goes last
const fit = [{ fits: 'a big movement', features: ['velocity', 'speed-ramp', 'rewind'], refs: ['#1@1'] }];
assert.deepEqual(unusedFirst(fit, new Set(['velocity']))[0]!.features, ['speed-ramp', 'rewind', 'velocity']);
const lines = fitAndJoins(fit, clips, fps, [['velocity', 'cut', 'ripple-dissolve']]);
assert.equal(lines[0], 'a big movement → speed-ramp, rewind, velocity: #1@1');
assert.equal(lines.length, 3);
// stage 1 is near the 16k limit of a tool result: the lines on cuts stay short
assert.ok(joinLines(clips.map((c, i) => ({ ...c, n: 40 + i })), fps).join('').length < 220);
console.log('footageJoins.verify: ok');
