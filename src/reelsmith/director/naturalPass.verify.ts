// RS-1309: the song dips where something is heard, not for the whole section, and never for a splash nobody can hear.
import assert from 'node:assert/strict';
import { parsePlan, type ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { assemble, type AssemblyClip, type AssemblyMusic } from '../assembler';
import { volumeAtFrame } from '../../editor/keyframes';
import type { SoundMoment } from '../../../shared/reelsmith/clipSounds';
import { directorRecipe } from './assembleDirector';
import { heardStretches } from './naturalPass';

const fps = 60;
const analysis = (level: number, sounds?: SoundMoment[], speech = false) => ({ minShotFrames: 15, shotBoundariesFrame: [], windows: Array.from({ length: 30 }, (_, i) => ({ startFrame: i * 120, endFrame: (i + 1) * 120, score: 0.5, level, speech })), ...(sounds ? { sounds } : {}) });
const m = (tag: SoundMoment['tag'], from: number, to: number): SoundMoment => ({ tag, from, to, peak: 0.8 });
// the Goa pool clip (#18): splashing at 32.5-34.5 s, -40 dB; laughter at 51.5-54.5 s, -18 dB
assert.deepEqual(heardStretches(analysis(-40, [m('splash', 32.5, 34.5)]) as never, 32 * fps, 36 * fps, fps), { spans: [], voice: false, tooQuiet: 'splash' });
assert.deepEqual(heardStretches(analysis(-20, [m('splash', 32.5, 34.5)]) as never, 32 * fps, 38 * fps, fps).spans, [[1938, 2082]]);
assert.deepEqual(heardStretches(analysis(-18, [m('laughter', 51.5, 54.5)]) as never, 51 * fps, 55 * fps, fps).spans, [[51 * fps, 55 * fps]], 'heard for most of it: the whole shot');
assert.deepEqual(heardStretches(analysis(-18, [m('laughter', 1, 2), m('laughter', 2.6, 3)]) as never, 0, 10 * fps, fps).spans, [[48, 192]], 'two laughs, one dip');
// nothing measured, or nothing named: as before
for (const a of [analysis(-20), analysis(-20, [m('music', 0, 9)])]) assert.deepEqual(heardStretches(a as never, 0, 600, fps).spans, [[0, 600]]);
assert.ok(heardStretches(analysis(-38, [m('talking', 1, 2)]) as never, 0, 600, fps).voice, 'a quiet voice is still heard');

const clip = (id: string, a: ReturnType<typeof analysis>): AssemblyClip => ({ assetId: id, name: id, src: `/${id}.mp4`, kind: 'video', width: 1080, height: 1920, durationInFrames: 3600, score: 0.5, sourceAnalysis: a });
const clips = [clip('view', analysis(-45)), clip('pool', analysis(-40, [m('splash', 32.5, 34.5)])), clip('laugh', analysis(-18, [m('laughter', 3, 4)]))];
const music: AssemblyMusic = { assetId: 'song', name: 'song', src: '/s.mp3', durationSec: 90, beatTimesSec: Array.from({ length: 180 }, (_, i) => i * 0.5), beatsPerBar: 4, downbeatIndex: 0 };
const run = (section: object, tone?: string) => {
  const p = parsePlan({ music: 'song', ...(tone ? { tone } : {}), sections: [{ move: 'hold', beats: 4, clips: ['view'] }, section, { move: 'hold', beats: 4, clips: ['view@20'] }] }) as { plan: ReelPlan };
  const r = assemble({ recipe: { ...directorRecipe(p.plan), canvas: { ...directorRecipe(p.plan).canvas, fps: { num: fps, den: 1 } } }, clips, music, texts: {}, params: {}, seed: 1, plan: p.plan });
  const adds = (r.action!.actions as any[]).filter((a) => a.type === 'add');
  const song = adds.find((a) => a.item.track === 'A1').item;
  return { r, adds, vol: (sec: number) => (song.keyframes?.volume ? volumeAtFrame(song, Math.round(sec * fps)) : song.volume) };
};
// run 1's peak: a rewind on the chorus keeps the song
const pool = run({ move: 'rewind', beats: 8, clips: ['pool@32'], naturalSound: 'under' });
assert.ok([2.1, 3, 4, 5, 5.9].every((t) => pool.vol(t) === pool.vol(0.5)), 'the chorus plays through');
assert.ok(pool.r.report.warnings.some((w) => /splashing is too quiet to hear, so the song plays on/.test(w)), pool.r.report.warnings.join('; '));
// the review does not ask for it either
assert.ok(!run({ move: 'hold', beats: 8, clips: ['pool@32'] }).r.report.heard?.length);
assert.equal(run({ move: 'hold', beats: 8, clips: ['laugh@1'] }).r.report.heard?.[0]?.sound, 'laughter');
// a laugh one second into a four second hold: the song is down for it and back before the cut
const laugh = run({ move: 'hold', beats: 8, clips: ['laugh@1'], naturalSound: 'under' });
const at = laugh.r.report.sectionMoments![1]![0]! / fps, l = 2 + (3.5 - at);
assert.equal(laugh.vol(l), laugh.vol(0.5) * 0.25, 'down on the laugh');
assert.equal(laugh.vol(5.8), laugh.vol(0.5), 'back up after it');
assert.ok(laugh.adds.some((a) => a.item.sourceAssetId === 'laugh' && a.item.kind === 'video' && a.item.volume > 0));
// a calm reel dips once for the shot; solo is the whole section
assert.equal(run({ move: 'hold', beats: 8, clips: ['laugh@1'], naturalSound: 'under' }, 'calm').vol(5.5), 0.25 * laugh.vol(0.5));
assert.equal(run({ move: 'hold', beats: 8, clips: ['laugh@1'], naturalSound: 'solo' }).vol(5.5), 0);
console.log('naturalPass.verify ok');
