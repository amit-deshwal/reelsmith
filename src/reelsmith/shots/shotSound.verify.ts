import assert from 'node:assert/strict';
import { parseShotPlan, type Shot, type ShotPlan } from '../../../shared/reelsmith/shotPlan';
import type { SoundMoment } from '../../../shared/reelsmith/clipSounds';
import type { AssemblyClip } from '../assembler/types';
import { songDuck, VOICE_ONLY_PROP } from '../director/naturalSound';
import { layoutShots } from './layoutShots';
import { heardSounds, shotSound } from './shotSound';

const fps = 30;
const clip = (id: string, sounds?: SoundMoment[], level = -20, kind = 'video') => ({ assetId: id, name: `${id}.mov`, src: `/m/${id}`, kind, width: 1080, height: 1920, durationInFrames: 20 * fps,
  sourceAnalysis: { minShotFrames: 1, shotBoundariesFrame: [], windows: [{ startFrame: 0, endFrame: 600, level }], ...(sounds ? { sounds } : {}) } } as unknown as AssemblyClip);
const m = (tag: SoundMoment['tag'], from: number, to: number, peak = 0.8): SoundMoment => ({ tag, from, to, peak });
const clips = [clip('quiet', []), clip('laugh', [m('laughter', 5, 7)]), clip('laugh2', [m('laughter', 5, 7, 0.9)]), clip('dive', [m('splash', 5, 7)]), clip('far', [m('splash', 5, 7)], -38),
  clip('car', [m('music', 0, 20), m('laughter', 5, 7)]), clip('surf', [m('splash', 0, 20), m('waves', 0, 20)]), clip('passing', [m('laughter', 5, 7), m('music', 5, 7, 0.5)]), clip('stereo', [m('music', 0, 20)]), clip('photo', undefined, 0, 'image')];
// 120 bpm: a beat is 15 frames
const run = (shots: Shot[], more: Partial<ShotPlan> = {}) => {
  const plan: ShotPlan = { version: 2, ratio: '9:16', shots, ...more }, laid = layoutShots(plan, clips, (b) => b * 0.5, fps);
  return { laid, ...heardSounds(plan, laid, fps), out: shotSound(plan, laid, [{ frame: 70, cue: 'thud' }, { frame: 70, cue: 'hit' }], fps, (...p) => p.join('-')) };
};
const items = (r: ReturnType<typeof run>) => r.out.actions.map((a: any) => ({ at: a.startFrame, ...a.item }));

// a laugh is heard in time with its picture, a moment before the cut, with the song down for it
{
  const r = run([{ clip: 'quiet@1', beats: 4 }, { clip: 'laugh@5', beats: 4 }, { clip: 'quiet@8', beats: 8 }]), [it] = items(r);
  assert.equal(r.heard.length, 1); assert.deepEqual([r.heard[0]!.from, r.heard[0]!.to], [60, 120]);
  assert.equal(it.at, 54); assert.equal(it.srcInFrame, 144, 'the lead-in comes from just before the shot'); assert.equal(it.srcInFrame + 60 - it.at, 150, 'frame 60 of the reel hears second 5');
  assert.ok(it.at + it.durationInFrames > 120, 'and rings past its end');
  const v = it.keyframes.volume; assert.equal(v[0].value, 0); assert.equal(v.at(-1).value, 0); assert.equal(v.at(-1).frame, it.durationInFrames); assert.ok(v[1].value > 1, 'a clip at -20 dB is raised');
  assert.ok(v.every((k: any, i: number) => !i || k.frame > v[i - 1].frame));
  assert.deepEqual(r.out.sfx.map((e) => e.cue), ['hit'], 'no thud on a laugh');
  const duck = songDuck(r.out.windows, 1, r.laid.total, fps); assert.ok(duck.some((k) => k.frame === 60 && k.value < 0.3)); assert.equal(duck.at(-1)!.value, 1);
  assert.match(r.out.notes[0]!, /laughter in shots\[1\]/);
}
// a slowed shot keeps normal-speed sound, together with the picture in its middle
{
  const r = run([{ clip: 'quiet@1', beats: 4 }, { clip: 'laugh@4.5', beats: 4, ramp: 'slow' }, { clip: 'quiet@8', beats: 8 }]);
  assert.equal(r.heard.length, 1); assert.equal(items(r)[0].playbackRate, undefined);
}
// left alone: the drop, the burst, a clip with its own music, a splash too quiet to hear, off
for (const [what, shots, more] of [
  ['drop', [{ clip: 'laugh@5', beats: 4, part: 'drop' }], {}], ['burst', [{ clip: 'laugh@5', beats: 1, part: 'burst' }], {}], ['music', [{ clip: 'car@5', beats: 4 }], {}],
  ['surf', [{ clip: 'surf@5', beats: 4 }], {}], ['short', [{ clip: 'laugh@6.8', beats: 4 }], {}], ['quiet', [{ clip: 'far@5', beats: 4 }], {}], ['off', [{ clip: 'laugh@5', beats: 4, sound: 'off' }], {}], ['all off', [{ clip: 'laugh@5', beats: 4 }], { sound: 'off' }], ['photo', [{ clip: 'photo', beats: 4 }], {}],
] as Array<[string, Shot[], Partial<ShotPlan>]>) assert.equal(run([...shots, { clip: 'quiet@1', beats: 12 }], more).out.actions.length, 0, what);
// the long last shot after a burst is not the burst
assert.equal(run([{ clip: 'quiet@1', beats: 1, part: 'burst' }, { clip: 'quiet@3', beats: 12 }, { clip: 'laugh@5', beats: 4 }]).heard.length, 1);
// a faint tune under a clear laugh does not silence it; a reel that hears nothing is told where to listen
assert.equal(run([{ clip: 'passing@5', beats: 4 }, { clip: 'quiet@1', beats: 12 }]).heard.length, 1);
assert.match(run([{ clip: 'laugh@12', beats: 4 }, { clip: 'car@1', beats: 4 }, { clip: 'far@1', beats: 4 }]).out.notes[0]!, /in these clips: laughter "laugh@5";/);
// not one after another: the surer of two neighbours, and one for every 7 s
{
  assert.deepEqual(run([{ clip: 'laugh@5', beats: 4 }, { clip: 'laugh2@5', beats: 4 }, { clip: 'quiet@1', beats: 32 }]).heard.map((h) => h.shot), [1]);
  assert.equal(run([{ clip: 'laugh@5', beats: 4 }, { clip: 'quiet@1', beats: 8 }, { clip: 'dive@5', beats: 4 }]).heard.length, 1, 'an 8 s reel has room for one');
  assert.equal(run([{ clip: 'laugh@5', beats: 4 }, { clip: 'quiet@1', beats: 24 }, { clip: 'dive@5', beats: 4 }]).heard.length, 2);
}
// asked for: solo stops the song, a voice over the car's stereo plays alone, a stereo alone stays silent, a photo cannot
{
  const solo = run([{ clip: 'quiet@1', beats: 4 }, { clip: 'laugh@5', beats: 4, sound: 'solo' }, { clip: 'quiet@1', beats: 4 }]);
  assert.equal(songDuck(solo.out.windows, 1, solo.laid.total, fps).find((k) => k.frame === 60)!.value, 0);
  assert.equal(items(run([{ clip: 'car@5', beats: 4, sound: 'on' }]))[0].props[VOICE_ONLY_PROP], true);
  const s = run([{ clip: 'stereo@5', beats: 4, sound: 'on' }, { clip: 'photo', beats: 4, sound: 'on' }]);
  assert.equal(s.out.actions.length, 0); assert.match(s.notes[0]!, /is music/); assert.match(s.notes[1]!, /photo has no sound/);
  assert.match(run([{ clip: 'far@5', beats: 4, sound: 'on' }]).notes[0]!, /too quiet/);
  // two in a row meet and never overlap
  const two = items(run([{ clip: 'laugh@5', beats: 4, sound: 'on' }, { clip: 'laugh2@5', beats: 4, sound: 'on' }]));
  assert.ok(two[0].at + two[0].durationInFrames <= two[1].at);
}
assert.equal(parseShotPlan({ shots: [{ clip: 'a', beats: 1, sound: 'on' }], sound: 'off' }).ok, true);
for (const bad of [{ shots: [{ clip: 'a', beats: 1, sound: 'loud' }] }, { shots: [{ clip: 'a', beats: 1, sound: 'toString' }] }, { shots: [{ clip: 'a', beats: 1 }], sound: 'on' }]) assert.equal(parseShotPlan(bad).ok, false);
console.log('shotSound: ok');
