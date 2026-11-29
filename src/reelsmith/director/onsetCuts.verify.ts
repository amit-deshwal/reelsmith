import assert from 'node:assert/strict';
import { parsePlan, type ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { assemble, type AssemblyClip, type AssemblyMusic } from '../assembler';
import { directorRecipe } from './assembleDirector';
import { onsetCuts, sectionOnsets } from './onsetCuts';
import { validatePlan } from './validatePlan';

const fps = 30;
const clip = (id: string): AssemblyClip => ({ assetId: id, name: id, src: `/media/uploads/${id}.mp4`, kind: 'video', width: 1080, height: 1920, durationInFrames: 20 * fps, score: 0.5 });
const clips = Array.from({ length: 24 }, (_, i) => clip(`c${i}`));

// 120 bpm from 0.2 s. A sparse verse (song 0.2-8.2 s: a kick every 2 beats, ghost notes) and a busy chorus (8.2-16.2 s:
// hits on every beat and the off-beats, some pushed off the grid like a real groove)
const beatAt = (b: number) => 0.2 + b * 0.5;
const hits: Array<[number, number]> = [];
for (let b = 0; b < 16; b += 2) hits.push([beatAt(b) + 0.013, 0.9]);
for (let b = 1; b < 16; b += 2) hits.push([beatAt(b) + 0.21, 0.15]); // ghost notes: too soft to cut on
for (let b = 16; b < 32; b += 1) { hits.push([beatAt(b) + 0.008, 0.95]); hits.push([beatAt(b + 0.5) + (b % 3 === 0 ? 0.06 : -0.02), 0.7]); }
hits.sort((a, b) => a[0] - b[0]);
const onsets = { sec: hits.map((h) => h[0]), strength: hits.map((h) => h[1]) };
const music: AssemblyMusic = { assetId: 'song', name: 'song', src: '/song.mp3', durationSec: 60, beatTimesSec: Array.from({ length: 120 }, (_, i) => beatAt(i)), beatsPerBar: 4, downbeatIndex: 0, onsets };

const build = (raw: object) => {
  const parsed = parsePlan(raw);
  assert.ok(parsed.ok, parsed.ok ? '' : parsed.errors.join('; '));
  const plan = (parsed as { plan: ReelPlan }).plan;
  return assemble({ recipe: directorRecipe(plan), clips, music, texts: {}, params: {}, seed: 3, plan });
};
const cutsOf = (res: ReturnType<typeof assemble>, section: number) => (res.action!.actions as any[])
  .filter((a) => a.type === 'add' && a.item.kind === 'video' && a.item.props?.rsSection === `${section + 1}-cut`).map((a) => a.startFrame as number).sort((a, b) => a - b);

// the check: verse and chorus as two cut sections on the hits (`every: "onsets"` as the backlog writes it, and `on`)
const res = build({ ratio: '9:16', music: 'song', musicStart: 'firstDownbeat', sections: [{ move: 'cut', beats: 16, params: { every: 'onsets' } }, { move: 'cut', beats: 16, params: { on: 'onsets' } }] });
assert.ok(res.action, res.report.warnings.join('; '));
assert.ok(!res.report.warnings.some((w) => /onsets|every/.test(w)), res.report.warnings.join('; '));
const verse = cutsOf(res, 0), chorus = cutsOf(res, 1);
// the chorus cuts at least twice as often as the verse
assert.ok(chorus.length >= 2 * verse.length, `verse ${verse.length} cuts, chorus ${chorus.length}`);
assert.ok(verse.length >= 2 && verse.length <= 8, `verse ${verse.length}`);
// every cut inside a section lands within 1 frame of an onset (the section starts are on the beat grid)
const reelOnsets = onsets.sec.map((s) => (s - 0.2) * fps);
for (const f of [...verse.slice(1), ...chorus.slice(1)]) assert.ok(reelOnsets.some((o) => Math.abs(o - f) <= 1), `cut at frame ${f} is not on a hit`);
// ghost notes never get a cut of their own, and no shot is shorter than ~0.28 s
const ghost = hits.filter((h) => h[1] < 0.3).map((h) => (h[0] - 0.2) * fps);
assert.ok(!verse.some((f) => ghost.some((g) => Math.abs(g - f) <= 1)));
const all = [...verse, ...chorus, res.report.totalFrames].sort((a, b) => a - b);
all.slice(1).forEach((f, i) => assert.ok(f - all[i]! >= Math.floor(0.28 * fps), `shot of ${f - all[i]!} frames`));
// it casts one clip per shot (no clip repeats inside the section)
const ids = (res.action!.actions as any[]).filter((a) => a.type === 'add' && a.item.props?.rsSection === '2-cut').map((a) => a.item.sourceAssetId);
assert.equal(new Set(ids).size, ids.length);

// the agent's picks play first; the shots past them get cast clips instead of repeats
const picked = build({ ratio: '9:16', music: 'song', musicStart: 'firstDownbeat', sections: [{ move: 'cut', beats: 16, clips: ['c5', 'c6'], params: { on: 'onsets' } }] });
const pIds = (picked.action!.actions as any[]).filter((a) => a.type === 'add' && a.item.props?.rsSection === '1-cut').sort((a, b) => a.startFrame - b.startFrame).map((a) => a.item.sourceAssetId);
assert.deepEqual(pIds.slice(0, 2), ['c5', 'c6']);
assert.equal(new Set(pIds).size, pIds.length);

// a sparse stretch holds at most `hold` beats: with no hits at all the cuts fall every 4 beats (or `hold`)
const sec = (b: number) => b * 0.5;
assert.deepEqual(onsetCuts([], 16, sec), [0, 4, 8, 12]);
assert.deepEqual(onsetCuts([], 12, sec, { hold: 2 }), [0, 2, 4, 6, 8, 10]);
// a weak hit in a long gap is used before a bare beat
assert.deepEqual(onsetCuts([{ beat: 3.3, strength: 0.1 }], 7, sec), [0, 3.3]);
// hits right on top of each other: the stronger one wins, the other is too close
assert.deepEqual(onsetCuts([{ beat: 2, strength: 0.6 }, { beat: 2.3, strength: 0.9 }], 4, sec), [0, 2.3]);
// sectionOnsets maps song seconds to section beats with the song's start
const so = sectionOnsets(onsets, 0.2, (b) => b * 0.5, 16, 18);
assert.ok(so.length === 4 && Math.abs(so[0]!.beat - 0.016) < 1e-3, JSON.stringify(so));

// without the song's hits (an old analysis) it falls back to the beat grid and says so
const old = assemble({ ...(() => { const p = (parsePlan({ ratio: '9:16', music: 'song', musicStart: 'firstDownbeat', sections: [{ move: 'cut', beats: 8, params: { on: 'onsets', every: 2 } }] }) as { plan: ReelPlan }).plan; return { recipe: directorRecipe(p), plan: p }; })(), clips, music: { ...music, onsets: undefined }, texts: {}, params: {}, seed: 3 });
assert.equal(cutsOf(old, 0).length, 4);
assert.ok(old.report.warnings.some((w) => /onsets/.test(w)));

// the plan check takes the pace as the song's: no "off the beat" or short-shot finding
const plan = (parsePlan({ ratio: '9:16', music: 'song', sections: [{ move: 'cut', beats: 16, clips: ['#1', '#2', '#3'], params: { on: 'onsets' } }, { move: 'cut', beats: 8, clips: ['#4', '#5'], params: { every: 'onsets' } }] }) as { plan: ReelPlan }).plan;
const v = validatePlan({ plan, bpm: 120, clips: [1, 2, 3, 4, 5].map((n) => ({ n, seconds: 10 })) as never, clipNumber: (r: string) => Number(r.replace('#', '').split('@')[0]) });
assert.ok(!v.some((x) => x.rule === 'beats' || x.rule === 'short-shot'), JSON.stringify(v));
console.log('onsetCuts.verify: ok');
