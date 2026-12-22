import assert from 'node:assert/strict';
import { parsePlan, type ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { assemble, type AssemblyClip, type AssemblyMusic } from '../assembler';
import { directorRecipe } from './assembleDirector';
import { namedStretches, playsOn } from './pinnedMoments';

const fps = 30;
// a clip that comes round again plays on; not past its end, not into the dark
assert.equal(playsOn([], 30, 10, 200), 30);
assert.equal(playsOn([[30, 40]], 30, 10, 200), 40);
assert.equal(playsOn([[40, 50], [30, 40]], 30, 10, 200), 50, 'a third time');
assert.equal(playsOn([[100, 110]], 30, 10, 200), 30, 'another moment of the clip');
assert.equal(playsOn([[30, 40]], 30, 10, 35), 30, 'no room left: the same frames');
assert.equal(playsOn([[30, 40]], 30, 10, 200, (s) => s < 40), 30, 'dark after it');

const clip = (id: string, sec: number, extra: Partial<AssemblyClip> = {}): AssemblyClip => ({ assetId: id, name: id, src: `/media/uploads/${id}.mp4`, kind: 'video', width: 1080, height: 1920, durationInFrames: sec * fps, score: 0.5, ...extra });
// the best stretch of 'sea' is 4-6 s
const windows = [0, 2, 4, 6, 8].map((s) => ({ startFrame: s * fps, endFrame: (s + 2) * fps, score: s === 4 ? 0.9 : s === 6 ? 0.6 : 0.3, exposure: 0.8 }));
const clips = [clip('club', 20), clip('bar', 20), clip('sea', 10, { sourceAnalysis: { minShotFrames: 10, windows, shotBoundariesFrame: [] } }), clip('car', 20)];
const music: AssemblyMusic = { assetId: 'song', name: 'song', src: '/song.mp3', durationSec: 90, beatTimesSec: Array.from({ length: 180 }, (_, i) => i * 0.5), beatsPerBar: 4, downbeatIndex: 0 };
const build = (sections: unknown[]) => {
  const parsed = parsePlan({ ratio: '9:16', music: 'song', sections });
  assert.ok(parsed.ok);
  const plan = (parsed as { plan: ReelPlan }).plan;
  return assemble({ recipe: directorRecipe(plan), clips, music, texts: {}, params: {}, seed: 5, plan }).report.momentUse!;
};
type Use = { assetId: string; inFrame: number; frames: number };
const twice = (uses: readonly Use[]) => uses.flatMap((a, i) => uses.slice(i + 1).filter((b) => a.assetId === b.assetId && Math.min(a.inFrame + a.frames, b.inFrame + b.frames) > Math.max(a.inFrame, b.inFrame)).map((b) => `${a.assetId} ${a.inFrame} ${b.inFrame}`));

// run 1's club burst (2026-12-22): four clips over eight half-beat flashes were the same four flashes, twice
const burst = build([{ move: 'flash-cuts', beats: 4, clips: ['club@5', 'bar@3'] }, { move: 'hold', beats: 4, clips: ['car@2'] }]);
assert.equal(burst.filter((u) => u.section === 0).length, 8);
assert.deepEqual(twice(burst), []);
assert.equal(burst[0]!.inFrame, 5 * fps, 'the first time it is the moment named');

// a clip named with its moment later in the reel: an earlier use without one takes another stretch, not the same
const mixed = build([{ move: 'hold', beats: 2, clips: ['sea'] }, { move: 'hold', beats: 2, clips: ['car@2'] }, { move: 'hold', beats: 2, clips: ['sea@4.5'] }]);
assert.deepEqual(twice(mixed), []);
assert.equal(mixed[2]!.inFrame, 4.5 * fps);
// photos and unnamed moments take nothing
assert.equal(namedStretches([{ clips: ['a'] }, {}], () => clips[0], fps).size, 0);
console.log('pinnedMoments.verify: ok');
