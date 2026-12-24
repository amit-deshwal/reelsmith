import assert from 'node:assert/strict';
import { barOptions, safeBounds } from './planRepairs';
import { emptyEnds } from './endsCheck';
import { hookFinding } from './hookCheck';
import { LIVELY_MOTION, STILL_MOTION, meanMotion, movingCurve } from './stillShots';
import { unsettled, validatePlan, type PlanViolation, type ValidateInput } from './validatePlan';

// 120 bpm: a beat is half a second. The song's phrases start on reel beats 0, 16, 32 (or on `phase` for the pinned cases)
const grid = (phase = 0) => ({ beatTimesSec: Array.from({ length: 200 }, (_, i) => i / 2), downbeatIndex: phase, beatsPerBar: 4 });
const win = (exposures: number[]) => exposures.map((exposure, i) => ({ startFrame: i * 60, endFrame: (i + 1) * 60, sharpness: 0.9, exposure, motion: 0.5, subject: 0.2, speech: false }));
const clips = Array.from({ length: 9 }, (_, i) => ({ n: i + 1, seconds: 20, kind: 'video' as const, shape: 'portrait' as const, features: { assetId: `a${i + 1}`, windows: win(Array(10).fill(0.8)) } as never }));
const clipNumber = (r: string) => Number(/^#(\d+)/.exec(r)?.[1]) || undefined;
const run = (plan: any, extra: Partial<ValidateInput> = {}) => {
  const repaired: string[] = [];
  const violations = validatePlan({ plan, bpm: 120, songGrid: grid(), clips, clipNumber, fps: 30, repaired, ...extra });
  return { plan, repaired, rules: violations.map((v) => v.rule), violations };
};
const reel = (sections: any[], extra: object = {}): any => ({ version: 1, ratio: '9:16', music: 'song', musicStart: 0, sections, ...extra });
const hook = (extra: object = {}) => ({ move: 'zoom-punch', beats: 4, clips: ['#1@0', '#2@0', '#3@0', '#4@0'], params: { every: 1 }, text: 'THE BOYS NEVER *SLEPT*? OK', textStyle: 'punch-caps', ...extra });
const tail = () => [{ move: 'velocity', beats: 8, clips: ['#5@0'] }, { move: 'hold', beats: 8, clips: ['#6@0'] }];

// hook time: a 5-word line has 2.0 s and needs 2.2; the hold after it gives two beats, and nothing later moves
{
  const r = run(reel([hook(), { move: 'hold', beats: 4, clips: ['#7@0'] }, ...tail()]));
  assert.deepEqual(r.plan.sections.map((s: any) => s.beats), [6, 2, 8, 8]);
  assert.equal(r.plan.sections[0].params.every, 1.5, 'four shots still, none twice');
  assert.match(r.repaired.join('\n'), /\[hook time\] the hook is 6 beats, not 4/);
  assert.equal(r.plan.sections[0].text, 'THE BOYS NEVER *SLEPT*? OK', 'the words are the agent\'s');
  // without `repaired` (a fix in the user's words, a dry check) nothing changes
  const dry = reel([hook(), { move: 'hold', beats: 4, clips: ['#7@0'] }, ...tail()]);
  validatePlan({ plan: dry, bpm: 120, clips, clipNumber });
  assert.deepEqual(dry.sections.map((s: any) => s.beats), [4, 4, 8, 8]);
}
// left alone: the cut is on a phrase or the drop, the next section has its own line, is too short, would lose a clip, or was kept
{
  const beats = (sections: any[], extra: object = {}, input: Partial<ValidateInput> = {}) => run(reel(sections, extra), input).plan.sections.slice(0, 2).map((s: any) => s.beats);
  const next = { move: 'hold', beats: 4, clips: ['#7@0'] };
  assert.deepEqual(beats([hook(), next, ...tail()], {}, { songGrid: grid(4) }), [4, 4], 'a phrase starts on that cut');
  assert.deepEqual(beats([hook(), next, ...tail()], {}, { songGrid: { ...grid(), dropSec: 2 } }), [4, 4], 'the drop is on that cut');
  assert.deepEqual(beats([hook(), { ...next, text: 'then this' }, ...tail()]), [4, 4]);
  assert.deepEqual(beats([hook(), { ...next, beats: 2 }, ...tail()]), [4, 2]);
  assert.deepEqual(beats([hook(), { move: 'cut', beats: 4, clips: ['#7@0', '#8@0'], params: { every: 2 } }, ...tail()]), [4, 4], 'both clips keep their shot');
  assert.deepEqual(beats([hook(), next, ...tail()], { keep: [null, { clips: ['a7'], moments: [0] }, null, null] }), [4, 4]);
  assert.deepEqual(beats([hook(), next, ...tail()], { shotList: true }), [4, 4]);
  assert.deepEqual(beats([hook({ text: 'NEVER *SLEPT*?' }), next, ...tail()]), [4, 4], 'a line that can be read');
}
// hook flash: off for the first frame, unless the plan or the user asks for flashes; later flash runs keep theirs
{
  const flash = (params: object = {}) => ({ move: 'flash-cuts', beats: 4, clips: ['#1@0', '#2@0', '#3@0', '#4@0'], params: { every: 1, ...params } });
  const first = (p: object, input: Partial<ValidateInput> = {}) => run(reel([flash(p), ...tail(), flash()]), input).plan.sections;
  assert.equal(first({})[0].params.flash, false);
  assert.equal(first({})[3].params.flash, undefined);
  assert.equal(first({ flash: true })[0].params.flash, true);
  assert.equal(first({}, { story: 'start with camera flashes' })[0].params.flash, undefined);
}
// transition: next to a quarter-second flash cut or a velocity slice it would play a few frames; next to full shots it stays
{
  const r = run(reel([{ move: 'flash-cuts', beats: 4, clips: ['#1@0', '#2@0', '#3@0'] }, { move: 'hold', beats: 4, clips: ['#7@0'], transition: 'whip-blur' }, { move: 'hold', beats: 8, clips: ['#8@0'], transition: 'whip-blur' }, { move: 'velocity', beats: 8, clips: ['#5@0'], transition: 'zoom-through' }]));
  assert.deepEqual(r.plan.sections.map((s: any) => s.transition), [undefined, undefined, 'whip-blur', undefined]);
  // the only thing that marks the drop stays (the build's note still says it is short)
  const d = run(reel([{ move: 'flash-cuts', beats: 4, clips: ['#1@0', '#2@0', '#3@0'] }, { move: 'hold', beats: 4, clips: ['#7@0'], transition: 'whip-blur' }, ...tail()]), { songGrid: { ...grid(), dropSec: 2 } });
  assert.equal(d.plan.sections[1].transition, 'whip-blur');
}
// safe zone: 0.8 goes to the line itself; a placed line inside it, and the style's own place (no y), stay
{
  const b = safeBounds('9:16')!;
  const line = (params: object) => ({ move: 'hold', beats: 8, clips: ['#8@0'], text: 'the caves', textStyle: 'caption', params });
  const r = run(reel([hook({ text: undefined }), line({ y: 0.8 }), line({ x: 0.5, y: 0.5 })]));
  assert.equal(r.plan.sections[1].params.y, b.yMax);
  assert.deepEqual(r.plan.sections[2].params, { x: 0.5, y: 0.5 });
  assert.ok(!r.rules.includes('safe-zone'));
  assert.ok(run(reel([hook({ text: undefined }), line({ y: 0.8 }), line({})]), { repaired: undefined }).rules.includes('safe-zone'), 'still a rule where nothing is repaired');
}
// crop, hook-fit: a landscape group after the hook is shown whole, the hook fills; a landscape group in the hook is asked about
{
  const wide = clips.map((c) => (c.n === 6 ? { ...c, shape: 'landscape' as const, people: true } : c));
  const r = run(reel([hook({ text: undefined, fit: 'whole' }), { move: 'velocity', beats: 8, clips: ['#5@0'] }, { move: 'hold', beats: 8, clips: ['#6@0'] }]), { clips: wide });
  assert.deepEqual(r.plan.sections.map((s: any) => s.fit), [undefined, undefined, 'whole']);
  assert.ok(!r.rules.includes('crop') && !r.rules.includes('hook-fit'));
  const h = run(reel([hook({ text: undefined, clips: ['#6@0', '#2@0', '#3@0', '#4@0'] }), { move: 'velocity', beats: 8, clips: ['#5@0'] }, { move: 'hold', beats: 8, clips: ['#7@0'] }]), { clips: wide });
  assert.equal(h.plan.sections[0].fit, undefined);
  const crop = h.violations.find((v) => v.rule === 'crop')!;
  assert.doesNotMatch(crop.fix, /`fit: "whole"`/, 'the hook-fit rule would refuse that');
}
// crop: wide group shots in a row become stacked rows, not strips between blurred bands; a line keeps its one shot
{
  const wide = clips.map((c) => ([5, 6].includes(c.n) ? { ...c, shape: 'landscape' as const, people: true } : c));
  const at = (s: object) => run(reel([hook({ text: undefined }), { move: 'flash-cuts', beats: 4, clips: ['#5@0', '#6@0'], ...s }, { move: 'hold', beats: 8, clips: ['#7@0'] }]), { clips: wide }).plan.sections[1];
  assert.deepEqual([at({}).move, at({}).params, at({}).fit], ['split', { layout: 'split2v' }, undefined]);
  assert.deepEqual([at({ fit: 'whole' }).move, at({ fit: 'whole' }).fit], ['split', undefined], 'also when the plan asked for the bands');
  assert.deepEqual([at({ text: 'the gang' }).move, at({ text: 'the gang' }).fit], ['flash-cuts', 'whole']);
  assert.equal(at({ clips: ['#5@0', '#8@0'] }).move, 'flash-cuts');
}
// ends: the shots it offers for the opening are not ones hook-posed refuses
{
  const e = (doing: number) => emptyEnds({ hook: [1], ending: [2], clips: [{ n: 1, kind: 'video', view: true }, { n: 2, kind: 'image', someone: true }, { n: 3, kind: 'image', someone: true }, { n: 4, kind: 'video', someone: true, doing }] })!.fix;
  assert.match(e(0.9), /\(#4 show people\)/);
  assert.match(e(0), /\(#4, #2, #3 show people\)/);
}
// beats: every 2.5 over 10 beats cuts every 2; seconds go to whole beats
{
  const r = run(reel([hook({ text: undefined, beats: 6 }), { move: 'cut', beats: 10, clips: ['#5@0', '#6@0', '#7@0', '#8@0'], params: { every: 2.5 } }, { move: 'velocity', beats: 8, clips: ['#9@0'] }]));
  assert.equal(r.plan.sections[1].params.every, 2);
  assert.ok(!r.rules.includes('beats'));
  const s = run(reel([{ move: 'hold', seconds: 2.1, clips: ['#1@0'] }, { move: 'hold', seconds: 1.9, clips: ['#2@0'] }, { move: 'velocity', seconds: 3.9, clips: ['#3@0'] }]));
  assert.deepEqual(s.plan.sections.map((x: any) => [x.beats, x.seconds]), [[4, undefined], [4, undefined], [8, undefined]]);
  // half beats are a burst's own
  assert.equal(run(reel([hook({ text: undefined, params: { every: 1.5 }, beats: 6 }), ...tail()])).plan.sections[0].params.every, 1.5);
}
// bar: the last hold takes the two beats, unless the brief's length says no
{
  assert.deepEqual(barOptions(30, 4, 0.5, {}), [28, 32]);
  assert.deepEqual(barOptions(30, 4, 0.5, { maxSeconds: 15 }), [28]);
  assert.deepEqual(barOptions(32, 4, 0.5, {}), []);
  const sections = () => [hook({ text: undefined }), ...tail(), { move: 'hold', beats: 6, clips: ['#8@0'] }];
  assert.equal(run(reel(sections())).plan.sections[3].beats, 8);
  assert.equal(run(reel(sections()), { brief: { maxSeconds: 13 } }).plan.sections[3].beats, 4);
}
// dark: two dark moments of one clip take two lit ones, a second apart; a flash run drops one that has none left
{
  const night = { ...clips[0]!, n: 1, features: { assetId: 'a1', windows: win([0.05, 0.9, 0.05, 0.05, 0.85, 0.05]) } as never };
  const r = run(reel([hook({ text: undefined, clips: ['#1@0', '#2@0', '#3@0', '#4@0'] }), { move: 'flash-cuts', beats: 4, clips: ['#1@6', '#5@0', '#6@0', '#7@0'] }, ...tail()]), { clips: [night, ...clips.slice(1)] });
  const cast = r.plan.sections.flatMap((s: any) => s.clips).filter((x: string) => x.startsWith('#1@'));
  const at = cast.map((x: string) => Number(x.split('@')[1])).sort((a: number, b: number) => a - b);
  assert.equal(at.length, 2);
  assert.ok(at.every((t: number) => (t >= 2 && t < 4) || (t >= 8 && t < 10)), `lit moments: ${at}`);
  assert.ok(at[1]! - at[0]! >= 1, `a second apart: ${at}`);
  assert.ok(!r.rules.includes('dark'));
  const one = { ...night, features: { assetId: 'a1', windows: win([0.05, 0.9, 0.05, 0.05]) } as never };
  const plan = () => reel([hook({ text: undefined }), { move: 'flash-cuts', beats: 4, clips: ['#1@6', '#5@0', '#6@0', '#7@0'] }, ...tail()]);
  assert.deepEqual(run(plan(), { clips: [one, ...clips.slice(1)] }).plan.sections[1].clips, ['#5@0', '#6@0', '#7@0']);
  // a clip the user asked for is never dropped: the agent is asked
  const must = run(plan(), { clips: [one, ...clips.slice(1)], brief: { mustUse: ['#1'] } });
  assert.equal(must.plan.sections[1].clips.length, 4);
  assert.ok(must.rules.includes('dark'));
}
// dark, a long hold in a clip lit only in parts: the lightest stretch the rule passes, starting on a lit picture; else asked
{
  const part = (ex: number[]) => [{ ...clips[0]!, features: { assetId: 'a1', windows: win(ex) } as never }, ...clips.slice(1)];
  const end = () => reel([hook({ text: undefined, clips: ['#2@0', '#3@0', '#4@0', '#7@0'] }), { move: 'hold', beats: 8, clips: ['#1@6'] }, { move: 'velocity', beats: 8, clips: ['#5@0'] }]);
  const r = run(end(), { clips: part([0.05, 0.4, 0.05, 0.05, 0.05]) });
  assert.deepEqual(r.plan.sections[1].clips, ['#1@2']);
  assert.ok(!r.rules.includes('dark'));
  assert.match(r.repaired.join('\n'), /\[dark\] section 1: #1@6 is nearly black, cast #1@2 \(the lightest stretch/);
  const none = run(reel(end().sections.map((s: any) => (s.move === 'hold' ? { ...s, clips: ['#1@2'] } : s))), { clips: part([0.05, 0.05, 0.05, 0.05, 0.4]) });
  assert.deepEqual(none.plan.sections[1].clips, ['#1@2'], 'lit only at its end: too short for the hold');
  assert.ok(none.rules.includes('dark'));
  // the reel's last picture is asked about, not patched
  const close = run(reel([hook({ text: undefined, clips: ['#2@0', '#3@0', '#4@0', '#7@0'] }), { move: 'velocity', beats: 8, clips: ['#5@0'] }, { move: 'hold', beats: 8, clips: ['#1@6'] }]), { clips: part([0.05, 0.4, 0.05, 0.05, 0.05]) });
  assert.deepEqual(close.plan.sections[2].clips, ['#1@6']);
  assert.ok(close.rules.includes('dark'));
}
// still: a slow pan moves (the shot log says so), a locked view does not, and a clip that pans only at its end is still before it
{
  const curve = { hz: 4, values: Array(48).fill(0.02) };
  const pan = (from: number) => ({ hz: 4, dx: Array.from({ length: 48 }, (_, i) => (i >= from ? 0.015 : 0)), dy: Array(48).fill(0) });
  assert.ok(meanMotion(movingCurve(curve, pan(0)), 1, 3)! >= STILL_MOTION);
  assert.equal(movingCurve(curve, { hz: 4, dx: Array(48).fill(0), dy: Array(48).fill(0) }), curve);
  assert.ok(meanMotion(movingCurve(curve, pan(32)), 0, 3)! < STILL_MOTION);
  assert.ok(meanMotion(movingCurve(curve, pan(32)), 8.5, 3)! >= STILL_MOTION);
  assert.equal(Math.max(...movingCurve({ hz: 4, values: Array(48).fill(0.6) }, pan(0))!.values), 0.6, 'livelier than a pan stays as it is');
  assert.ok(LIVELY_MOTION > STILL_MOTION);
  const view = (dx: number) => ({ ...clips[6]!, seconds: 12, features: { assetId: 'a7', windows: win(Array(6).fill(0.8)), motionCurve: curve, panCurve: { hz: 4, dx: Array(48).fill(dx), dy: Array(48).fill(0) } } as never });
  const held = (dx: number) => run(reel([hook({ text: undefined }), { move: 'hold', beats: 8, clips: ['#7@3'] }, ...tail()]), { clips: [...clips.slice(0, 6), view(dx), ...clips.slice(7)] }).rules;
  assert.ok(!held(0.015).includes('still'));
  assert.ok(held(0).includes('still'));
}
// hook words: a filmed time in the kicker is the time the check asks for; the words' own faults still count
{
  assert.ok(hookFinding('WE NEVER SLEPT.', ''));
  assert.equal(hookFinding('WE NEVER SLEPT.', '', '4:24 am'), undefined);
  assert.ok(hookFinding('chasing the sunrise', '', 'Goa'));
  assert.ok(hookFinding('memories of a journey we will never ever forget', '', '4:24 am'));
}
// a fix round is not asked about sections it kept; a phrase its new beats broke is still named
{
  const v = (rule: PlanViolation['rule'], sections: number[]): PlanViolation => ({ rule, sections, issue: '', fix: '' });
  const keep = [null, { clips: [], moments: [] }, { clips: [], moments: [] }] as never;
  assert.deepEqual(unsettled([v('still', [1]), v('still', [0, 1]), v('phrase', [2]), v('dark', [0])], keep).map((x) => [x.rule, x.sections]), [['still', [0, 1]], ['phrase', [2]], ['dark', [0]]]);
  assert.equal(unsettled([v('still', [1])], undefined).length, 1);
}
// RS-1316: a run of photos shows each once; clips may come round with another moment
{
  const photos = clips.map((c, i) => (i >= 5 ? { ...c, kind: 'image' as const, features: null } : c)) as typeof clips;
  const burst = (refs: string[]) => run(reel([hook(), { move: 'flash-cuts', beats: 4, clips: refs, params: { every: 0.5 } }, { move: 'velocity', beats: 8, clips: ['#5@0'] }]), { clips: photos });
  const r = burst(['#6', '#7', '#8', '#9']);
  assert.equal(r.plan.sections[1].params.every, 1);
  assert.ok(r.repaired.some((n) => /^\[repeat\] section 1: 4 photos/.test(n)));
  assert.equal(burst(['#2@3', '#7', '#8', '#9']).plan.sections[1].params.every, 0.5);
}
console.log('planRepairs.verify: ok');
