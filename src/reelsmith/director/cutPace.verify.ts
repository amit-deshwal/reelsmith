// RS-1310: neighbours in a run of plain cuts trade a beat when one takes longer to read; the section keeps its beats.
import assert from 'node:assert/strict';
import { parsePlan, type ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { assemble, type AssemblyClip, type AssemblyMusic } from '../assembler';
import { directorRecipe } from './assembleDirector';
import { toRead, variedCuts } from './cutPace';

const fps = 60;
const clip = (id: string, h?: number): AssemblyClip => ({
  assetId: id, name: id, src: `/${id}.mp4`, kind: 'video', width: 1080, height: 1920, durationInFrames: 600, score: 0.5,
  sourceAnalysis: { minShotFrames: 15, windows: [{ startFrame: 0, endFrame: 600, score: 0.5, ...(h ? { focusRect: { x: 0.4, y: 0.4, w: 0.2, h } } : {}) }], shotBoundariesFrame: [] },
});
const wide = clip('wide', 0.1), close = clip('close', 0.5), mid = clip('mid', 0.3), none = clip('none');
assert.deepEqual([wide, close, mid, none].map((c) => toRead(c, fps)), [1, 0, 0.5, 0.5]);
const base = { beats: 8, every: 2, fps, line: false, sec: (b: number) => b * 0.48 };
const v = (o: object) => variedCuts({ ...base, clips: [mid, wide, close, mid], ...o } as never);
assert.deepEqual(v({}), [2, 3, 1, 2], 'the wide shot takes a beat from the close one');
assert.deepEqual(v({ clips: [close, wide, mid, mid] }), [1, 3, 2, 2]);
assert.deepEqual(v({ clips: [none, none, none, none], line: true }), [3, 1, 2, 2], 'a new line is read on its first shot');
assert.deepEqual(v({ beats: 16, every: 4 }), [4, 6, 2, 4]);
assert.equal(v({ clips: [mid, mid, mid, mid] }), undefined, 'alike: even');
assert.equal(v({ given: { on: 'beats' } }), undefined, 'an even pace was asked for');
assert.equal(v({ tone: 'calm' }), undefined, 'calm stays calm');
assert.equal(v({ every: 1 }), undefined);
assert.equal(v({ beats: 10 }), undefined, 'more shots than clips');
assert.equal(v({ sec: (b: number) => b * 0.35 }), undefined, 'one beat of a fast song is too short');

// in the build: same total, cuts on the beat, kept as built by a fix; a shot list is untouched
const music: AssemblyMusic = { assetId: 'song', name: 'song', src: '/s.mp3', durationSec: 90, beatTimesSec: Array.from({ length: 180 }, (_, i) => i * 0.5), beatsPerBar: 4, downbeatIndex: 0 };
const all = [mid, wide, close, clip('m2', 0.3), clip('end', 0.3)];
const run = (raw: object, keep?: ReelPlan['keep']) => {
  const p = parsePlan(raw) as { plan: ReelPlan };
  if (keep) p.plan.keep = keep;
  const r = assemble({ recipe: { ...directorRecipe(p.plan), canvas: { ...directorRecipe(p.plan).canvas, fps: { num: fps, den: 1 } } }, clips: all, music, texts: {}, params: {}, seed: 1, plan: p.plan });
  return { plan: p.plan, report: r.report, lens: (r.action!.actions as any[]).filter((a) => a.type === 'add' && a.item.props?.rsSection?.startsWith('1-')).map((a) => a.item.durationInFrames) };
};
const raw = { music: 'song', sections: [{ move: 'cut', beats: 8, clips: ['mid', 'wide', 'close', 'm2'] }, { move: 'hold', beats: 4, clips: ['end'] }] };
const built = run(raw);
assert.deepEqual(built.lens, [60, 90, 30, 60]);
const replay = [{ clips: built.report.sectionClips![0]!, moments: built.report.sectionMoments![0]! }, null];
assert.deepEqual(run(JSON.parse(JSON.stringify({ ...raw, sections: built.plan.sections })), replay).lens, built.lens, 'a fix keeps the rhythm');
assert.deepEqual(run(raw, replay).lens, [60, 60, 60, 60], 'a reel from before keeps its even cuts');
assert.deepEqual(run({ ...raw, shotList: true }).lens, [120, 120, 120, 120].map(() => 60));
console.log('cutPace.verify ok');
