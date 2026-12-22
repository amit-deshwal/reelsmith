import assert from 'node:assert/strict';
import { repairHook, scenesOf, type HookClip } from './hookRepair';
import { validatePlan } from './validatePlan';

// a trip like the Goa one: #1-#3 one night's club (dark), #4-#5 a beach day before it, #6 the pool the next day, #7 the drive home
const H = 3_600_000, day = Date.UTC(2026, 1, 7);
const clip = (n: number, hour: number, luma: number, extra: Partial<HookClip> = {}): HookClip => ({
  n, seconds: 10, kind: 'video', someone: true, ...extra,
  features: { assetId: `a${n}`, dHash: `${n}`.repeat(16), captureTimeMs: day + hour * H, windows: [0, 2, 4, 6, 8].map((s) => ({ startFrame: s * 30, endFrame: (s + 2) * 30, sharpness: 1, exposure: 0.7, motion: 0.4 + s / 100, subject: 0.2, speech: false, color: { luma } })) } as never,
});
const clips = [clip(1, 24, 0.1), clip(2, 25, 0.19), clip(3, 26, 0.12), clip(4, 12, 0.5), clip(5, 14, 0.55, { someone: false }), clip(6, 41, 0.45), clip(7, 60, 0.4)];
const clipNumber = (r: string) => Number(/^#(\d+)/.exec(r)?.[1]) || undefined;
const story = 'Goa trip with the boys: the road trip, the beach, pool jumps, and clubbing all night';
const input = { clips, clipNumber, story, tone: 'hype', fps: 30 };
const plan = (hook: string[], extra: object = {}): any => ({ version: 1, ratio: '9:16', sections: [
  { move: 'zoom-punch', beats: 4, clips: hook, text: 'NOBODY SLEEPS', params: { every: 1, kicker: '2:35 am' } },
  { move: 'cut', beats: 4, clips: ['#5@0', '#4@0'] }, { move: 'hold', beats: 4, clips: ['#6@2'] }, { move: 'cut', beats: 4, clips: ['#1@6', '#3@4'] }, { move: 'hold', beats: 4, clips: ['#7@0'] }], ...extra });

assert.deepEqual([...scenesOf(clips)].sort((a, b) => a[0] - b[0]).map((x) => x[1]), [1, 1, 1, 0, 0, 2, 3]);

// four club shots, the first nearly black: the hook shows the trip, opens on a lit shot, and drops the untrue clock tag
const club = plan(['#2@5', '#2@0', '#3@0', '#1@2']);
const notes = repairHook(club, input);
const hook = club.sections[0].clips as string[];
assert.equal(hook.length, 4);
assert.deepEqual([...new Set(hook.map(clipNumber))].sort(), [2, 4, 6, 7], `a shot of each part: ${hook}`);
assert.ok(hook.includes('#2@5'), 'the shot the agent opened on is still in the burst');
assert.notEqual(clipNumber(hook[0]!), 2, 'a lit frame opens');
assert.equal(club.sections[0].params.kicker, '');
assert.equal(notes.length, 3);
// the teased moments are not shown again later
const later = club.sections.slice(1).flatMap((s: any) => s.clips) as string[];
for (const r of hook.slice(0, 3)) for (const l of later) if (clipNumber(r) === clipNumber(l)) assert.ok(Math.abs(Number(r.split('@')[1]) - Number(l.split('@')[1])) >= 1, `${r} and ${l}`);
// mended once: a second pass changes nothing
assert.deepEqual(repairHook(club, input), []);

// a fix round that recast the hook "as-listed" keeps its murky opener; not one with nothing to see, and not a new build
{
  const recast = (first: string, order?: string) => { const p = plan([first, '#4@2', '#6@5']); if (order) p.sections[0].order = order; return p; };
  const opens = (p: any, keepMoments?: boolean) => { repairHook(p, { ...input, ...(keepMoments ? { keepMoments } : {}) }); return p.sections[0].clips[0]; };
  assert.equal(opens(recast('#2@5', 'as-listed'), true), '#2@5');
  assert.notEqual(opens(recast('#1@2', 'as-listed'), true), '#1@2', 'luma 0.10: nothing to see');
  assert.notEqual(opens(recast('#2@5'), true), '#2@5');
  assert.notEqual(opens(recast('#2@5', 'as-listed')), '#2@5');
}

// a hook that already spans the trip and opens on a lit shot is left alone, clock tag and all
const good = plan(['#4@2', '#2@5', '#6@5']);
assert.deepEqual(repairHook(good, input), []);
assert.equal(good.sections[0].params.kicker, '2:35 am');

// left alone: the user's own opening, a calm reel, a shot list, a hook a fix kept, a trip of one evening
for (const [p, i] of [
  [plan(['#2@5', '#3@0', '#1@2']), { ...input, story: 'open in the club, then our Goa trip' }],
  [plan(['#2@5', '#3@0', '#1@2']), { ...input, tone: 'calm' }],
  [plan(['#2@5', '#3@0', '#1@2'], { shotList: true }), input],
  [plan(['#2@5', '#3@0', '#1@2'], { keep: [{ clips: [], moments: [] }] }), input],
  [plan(['#2@5', '#3@0', '#1@2']), { ...input, clips: clips.map((c) => ({ ...c, features: { ...c.features!, captureTimeMs: undefined } })) }],
] as const) assert.deepEqual([repairHook(p, i as never), p.sections[0].clips], [[], ['#2@5', '#3@0', '#1@2']]);
// a clip the user asked for that only the hook shows stays
const must = plan(['#1@2', '#3@0', '#2@5']);
repairHook(must, { ...input, brief: { mustUse: ['#2'] } });
assert.ok(must.sections[0].clips.includes('#2@5'), `${must.sections[0].clips}`);

// the build mends (it passes `repaired`); a check without it changes nothing
const checked = plan(['#2@5', '#2@0', '#3@0', '#1@2']);
validatePlan({ ...input, plan: checked } as never);
assert.deepEqual(checked.sections[0].clips, ['#2@5', '#2@0', '#3@0', '#1@2']);
const repaired: string[] = [];
validatePlan({ ...input, plan: checked, repaired } as never);
assert.ok(repaired.some((r) => r.startsWith('[hook]')));
// 2026-12-22 review of the repair
const club4 = ['#2@5', '#2@0', '#3@0', '#1@2'];
const scenesIn = (refs: string[], cs: readonly HookClip[]) => new Set(refs.map((x) => scenesOf(cs).get(clipNumber(x)!))).size;
const hookOf = (hookRefs: string[], over: object = {}, extra: object = {}) => { const p = plan(hookRefs, extra); const n = repairHook(p, { ...input, ...over } as never); return { hook: p.sections[0].clips as string[], notes: n, plan: p }; };
// words that are no wish about the opening do not turn it off, the wishes still do
for (const s of ['Goa trip in an open Thar with the boys', 'the trip starts in Pune and ends in Goa', 'start with a strong hook, then our Goa trip', 'give it a great hook', 'we start at 6 am and party till 4', 'open roof, open sea, all night club'])
  assert.ok(hookOf(club4, { story: s }).notes.length, `mended: ${s}`);
for (const s of ['open with the club', 'start the reel in the club', 'opening shot: the dance floor', 'use the club as the hook', 'hook: club, then the trip', 'Begin on the DJ', 'first shot should be the bar'])
  assert.deepEqual(hookOf(club4, { story: s }).notes, [], `left alone: ${s}`);
// a clock that was never set is no time: no scene of its own
assert.equal(scenesOf([...clips, { ...clip(8, 0, 0.5), features: { ...clip(8, 0, 0.5).features!, captureTimeMs: Date.UTC(1970, 0, 1) } }]).has(8), false);
// a hook that previews three parts of the reel stands, though all of it was filmed in one day
{
  const oneDay = [1, 2, 3].map((n) => clip(n, 10 + n / 2, 0.5)).concat([clip(4, 40, 0.5), clip(5, 60, 0.5), clip(6, 80, 0.5)]);
  const p: any = { version: 1, ratio: '9:16', sections: [{ move: 'cut', beats: 4, clips: ['#1@1', '#2@1', '#3@1'] }, { move: 'cut', beats: 4, clips: ['#1@5', '#4@0'] }, { move: 'cut', beats: 4, clips: ['#2@5', '#5@0'] }, { move: 'cut', beats: 4, clips: ['#3@5', '#6@0'] }] };
  assert.deepEqual(repairHook(p, { ...input, clips: oneDay }), []);
}
// all but one of four shots from the club: run 1's first build; the odd one stays, its scene is not teased again
{
  const r = hookOf(['#2@5', '#2@0', '#6@7', '#1@2']);
  assert.ok(r.hook.includes('#6@7') && r.hook.includes('#2@5'), `${r.hook}`);
  assert.deepEqual(r.hook.filter((x) => clipNumber(x) === 6), ['#6@7']);
  assert.deepEqual(new Set(r.hook.map(clipNumber)), new Set([2, 4, 6, 7]));
}
// the brief's moment, not only its clip: #1@2 is in the hook alone, though the reel shows #1 again at 6 s
assert.ok(hookOf(['#2@5', '#2@0', '#3@0', '#1@2'], { brief: { mustUse: ['#1@2'] } }).hook.includes('#1@2'));
// a moment the ending holds on is not teased while the clip has another: #7 plays 0-6 s, 8 s is free
{
  const p = plan(club4); p.sections[4] = { move: 'hold', beats: 12, clips: ['#7@0'] };
  repairHook(p, input);
  const at = Number((p.sections[0].clips as string[]).find((x) => clipNumber(x) === 7)!.split('@')[1]);
  assert.ok(at >= 6, `#7@${at} plays in the ending`);
}
// a landscape shot of people is not teased into a tall frame (the rule crop would refuse the plan)
assert.ok(!hookOf(club4, { clips: clips.map((c) => (c.n === 7 ? { ...c, shape: 'landscape', people: true } : c)) }).hook.some((x) => clipNumber(x) === 7));
// the opener: a murky shot of people is not swapped for a lit one of nobody, a black one is, and never for an empty view
{
  const nobody = clips.map((c) => (c.n === 5 ? { ...c, someone: false } : c));
  const three = (first: string, cs: readonly HookClip[]) => { const p = plan([first, '#5@6']); repairHook(p, { ...input, clips: cs }); return (p.sections[0].clips as string[])[0]; };
  assert.equal(three('#2@5', nobody), '#2@5', 'murky (0.19) with people stays');
  assert.equal(three('#1@2', nobody), '#5@6', 'nearly black (0.1): anything lit is better');
  assert.equal(three('#1@2', nobody.map((c) => (c.n === 5 ? { ...c, view: true } : c))), '#1@2', 'an empty view first would be refused (ends)');
}
// a split shows its clips at once and a world swap's first clip is its person: their order is not touched
for (const move of ['split', 'world-swap']) { const p = plan(['#1@2', '#4@6']); p.sections[0].move = move; assert.deepEqual(repairHook(p, input), [], move); }
// photos in the hook are neither read as dark nor used as a tease
{
  const withPhoto = clips.map((c) => (c.n === 6 ? { ...c, kind: 'image' as const } : c));
  assert.ok(!hookOf(club4, { clips: withPhoto }).hook.some((x) => clipNumber(x) === 6));
  assert.deepEqual(hookOf(['#6', '#4@6'], { clips: withPhoto }).hook, ['#6', '#4@6']);
}
// run 4 (2026-12-22): three club shots and that night's dinner are two scenes of a longer trip, so the hook still teases
{
  const night = [...clips, clip(8, 30, 0.31)];
  const r = hookOf(['#2@5', '#1@2', '#3@0', '#8@1'], { clips: night });
  assert.match(r.notes[0]!, /showed only two parts of the trip/);
  assert.ok(r.hook.includes('#2@5') && r.hook.includes('#8@1'), `one shot of each scene stays: ${r.hook}`);
  assert.equal(scenesIn(r.hook, night), 4);
  // two of the club's shots and two later scenes are three already: left alone
  assert.deepEqual(hookOf(['#4@6', '#2@5', '#3@0', '#6@6']).notes, []);
}
// the opener is not read off one bright flash: a strobing clip is neither chosen to open nor kept first
{
  const flash = (n: number, hour: number): HookClip => { const c = clip(n, hour, 0.46); return { ...c, features: { ...c.features!, windows: c.features!.windows.map((w, i) => ({ ...w, startFrame: i * 15, endFrame: (i + 1) * 15, color: { luma: i % 2 ? 0.08 : 0.46 } })) } as never }; };
  const withFlash = clips.map((c) => (c.n === 4 ? flash(4, 12) : c));
  // read at its bright flash (0.46) it beats #7 (0.4) on light alone
  const wide = (refs: string[]) => { const p = plan(refs); const notes = repairHook(p, { ...input, clips: withFlash }); return { first: (p.sections[0].clips as string[])[0], notes }; };
  assert.equal(wide(['#1@2', '#4@0', '#7@8']).first, '#7@8', 'murky opener: the steady shot, not the flash');
  const kept = wide(['#4@0', '#7@8']);
  assert.equal(kept.first, '#7@8');
  assert.match(kept.notes[0]!, /under a strobe/);
}
// of two lit shots of people, the one doing something opens, though the other is brighter
assert.equal(hookOf(['#1@2', '#4@6', '#7@8'], { clips: clips.map((c) => (c.n === 7 ? { ...c, doing: 1 } : c)) }).hook[0], '#7@8');
// a scene is teased by the section that tells it, not by its one shot in a section of something else
{
  const beach = [...clips, clip(8, 13, 0.5)];
  const p = plan(club4);
  p.sections[1] = { move: 'cut', beats: 4, clips: ['#8@0', '#7@4'] };
  p.sections.splice(2, 0, { move: 'cut', beats: 4, clips: ['#4@0', '#5@0'] });
  repairHook(p, { ...input, clips: beach });
  assert.ok((p.sections[0].clips as string[]).some((x) => clipNumber(x) === 4) && !(p.sections[0].clips as string[]).some((x) => clipNumber(x) === 8), `${p.sections[0].clips}`);
}
console.log('hookRepair.verify: ok');

// run 5 (2026-12-22): a cold open that was meant stays in its one scene; a dark first frame is still changed
{
  assert.deepEqual(hookOf(['#2@5', '#2@0', '#3@0'], { keepMoments: true }, { }).notes.length > 0, true, 'a fix without as-listed is mended');
  const recast = plan(club4); recast.sections[0].order = 'as-listed';
  assert.deepEqual([repairHook(recast, { ...input, keepMoments: true } as never), recast.sections[0].clips], [[], club4]);
  const clock = plan(club4); clock.sections[0].text = '4:24 AM, STILL OUT';
  repairHook(clock, input);
  assert.equal(scenesIn(clock.sections[0].clips, clips), 1, `${clock.sections[0].clips}`);
  assert.equal(scenesIn(hookOf(club4, { plannedHook: ['#2@5', '#3@0'] }).hook, clips), 1);
  // a treatment that planned the beach in the hook did not mean four club shots
  assert.ok(scenesIn(hookOf(club4, { plannedHook: ['#2@5', '#4@0'] }).hook, clips) >= 3);
}
