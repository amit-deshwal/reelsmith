// The dark rule on the last picture and in fix rounds (run 4, 2026-12-22): the reel closed on a club shot that averages as
// lit and ends black, and a fix brought in #21@28 (exposure 0.10) that nobody judged.
import assert from 'node:assert/strict';
import { endsDark } from './pickAudit';
import { validatePlan } from './validatePlan';

const fps = 30;
type Win = [from: number, to: number, exposure: number, luma: number];
const clip = (n: number, wins: Win[], extra: object = {}) => ({
  n, seconds: wins.at(-1)![1], kind: 'video' as const, shape: 'portrait' as const, someone: true, ...extra,
  features: { assetId: `a${n}`, dHash: `${n}`, windows: wins.map(([a, b, exposure, luma]) => ({ startFrame: a * fps, endFrame: b * fps, sharpness: 0.9, exposure, motion: 0.5, subject: 0.2, speech: false, color: { luma } })) } as never,
});
const day: Win[] = [[0, 5, 0.7, 0.5], [5, 10, 0.7, 0.5]];
// #7 the club: lit, then black before it ends, with nowhere four seconds long that stays lit; #8 the same club with a steady stretch
const fading: Win[] = [[0, 2.5, 0.5, 0.4], [2.5, 4, 0.05, 0.04], [4, 6.5, 0.5, 0.4], [6.5, 8, 0.05, 0.04]];
const clips = [...[1, 2, 3, 4, 5, 6].map((n) => clip(n, day)), clip(7, fading), clip(8, [[0, 2.5, 0.5, 0.4], [2.5, 4, 0.05, 0.04], [4, 9, 0.6, 0.4]]), clip(9, day, { someone: false })];
const clipNumber = (r: string) => Number(/^#(\d+)/.exec(r)?.[1]) || undefined;
const reel = (end: string, middle = '#4@0', extra: object = {}): any => ({ version: 1, ratio: '9:16', music: 'song', sections: [
  { move: 'cut', beats: 4, clips: ['#1@0', '#2@0'] }, { move: 'hold', beats: 4, clips: ['#3@0'] }, { move: 'cut', beats: 4, clips: [middle, '#5@0'] }, { move: 'hold', beats: 8, clips: [end] }], ...extra });
const run = (plan: any, fix = false, repair = true) => {
  const repaired: string[] = [];
  const dark = validatePlan({ plan, bpm: 120, clips, clipNumber, fps, ...(repair ? { repaired } : {}), ...(fix ? { keepMoments: true } : {}) } as never).filter((v) => v.rule === 'dark');
  return { plan, dark, repaired: repaired.filter((x) => x.startsWith('[dark]')), end: plan.sections[3].clips[0] as string };
};

// lit on average, black at its end, nothing else in the clip: refused, with people in steady light the reel does not show
{
  assert.ok(endsDark(clips[6]!.features, 0, 4 * fps, fps));
  const r = run(reel('#7@0'));
  assert.equal(r.end, '#7@0');
  assert.deepEqual(r.dark[0]?.sections, [3]);
  assert.match(r.dark[0]!.issue, /#7@0 \(section 3, exposure 0\.3\d, nearly black by its end\)/);
  const named = /steady light \(([^)]*)\)/.exec(r.dark[0]!.fix)![1]!.split(', ');
  assert.ok(named.length > 0 && named.length <= 4);
  for (const ref of named) {
    assert.ok(![7, 9].includes(clipNumber(ref)!), `${ref}: neither the club nor a clip of nobody`);
    assert.ok(!reel('#7@0').sections.flatMap((s: any) => s.clips).includes(ref), `${ref} is not in the reel yet`);
  }
}
// the same clip has a stretch that stays lit: the build takes it
{
  const r = run(reel('#8@0'));
  assert.match(r.end, /^#8@(4|5)$/);
  assert.match(r.repaired[0]!, /nearly black by its end, the last picture of the reel/);
  assert.deepEqual(r.dark, []);
}
// the same fading shot in the middle of the reel is judged by its average, as before
assert.deepEqual(run(reel('#6@0', '#7@0')).dark, []);
// a fix round: a black moment in a section it wrote anew is mended, one in a section it kept is replayed as it was
{
  const kept = { clips: [], moments: [] };
  const anew = run(reel('#6@0', '#8@2.6', { keep: [kept, kept, null, kept] }), true);
  assert.match(anew.repaired[0]!, /section 2: #8@2\.6 is nearly black, cast #8@/);
  const same = run(reel('#6@0', '#8@2.6', { keep: [kept, kept, kept, kept] }), true);
  assert.deepEqual([same.repaired, same.dark, same.plan.sections[2].clips[0]], [[], [], '#8@2.6']);
  // a dry check of a fix (no `repaired`) asks nothing
  assert.deepEqual(run(reel('#6@0', '#8@2.6', { keep: [kept, kept, null, kept] }), true, false).dark, []);
}
console.log('planMoments.verify: ok');

// run 5: a held shot heard for its laughter keeps its moment though the picture hardly moves; unheard, it is moved as before
{
  const curve = { hz: 4, values: Array.from({ length: 40 }, (_, i) => (i < 20 ? 0.6 : 0.01)) };
  const still = { ...clip(4, day), features: { ...(clip(4, day).features as object), motionCurve: curve, sounds: [{ tag: 'laughter', from: 5, to: 9, peak: 0.9 }] } as never };
  const cast = (extra: object) => { const p = reel('#6@0'); p.sections[2] = { move: 'hold', beats: 8, clips: ['#4@5.5'], ...extra }; validatePlan({ plan: p, bpm: 120, clips: clips.map((c) => (c.n === 4 ? still : c)), clipNumber, fps, repaired: [] } as never); return p.sections[2].clips[0]; };
  assert.equal(cast({ naturalSound: 'under' }), '#4@5.5');
  assert.notEqual(cast({}), '#4@5.5');
}
