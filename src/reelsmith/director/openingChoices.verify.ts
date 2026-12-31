// Run: node --import tsx src/reelsmith/director/openingChoices.verify.ts
import assert from 'node:assert/strict';
import { choicesNote, mendOpening, openingChoices, type OpeningClip } from './openingChoices';
import { behindViolation } from './seenFromBehind';
import { posedViolations } from './posedHook';
import { planEndsViolations } from './endsCheck';

const num = (r: string) => Number(/^#(\d+)/.exec(r)?.[1]) || undefined;
const features = (luma = 0.5): any => ({ assetId: 'a', motionCurve: { hz: 2, values: Array(20).fill(0.3) }, windows: Array.from({ length: 5 }, (_, i) => ({ startFrame: i * 60, endFrame: (i + 1) * 60, sharpness: 0.9, exposure: 0.8, motion: 0.4, subject: 0.2, speech: false, color: { r: luma, g: luma, b: luma, luma } })) });
// the trek: a landscape group photo, two portrait ones, a small push-up video, an empty view, walkers from behind
const trek: OpeningClip[] = [
  { n: 1, seconds: 5, kind: 'image', someone: true, people: true, group: true, shape: 'landscape' },
  { n: 2, seconds: 5, kind: 'image', someone: true, people: true, group: true, shape: 'portrait' },
  { n: 3, seconds: 5, kind: 'image', someone: true, people: true, shape: 'portrait' },
  { n: 9, seconds: 60, kind: 'video', someone: true, people: true, soft: true, shape: 'landscape', doing: 0.95, features: features() },
  { n: 11, seconds: 7, kind: 'video', view: true, shape: 'portrait', features: features() },
  { n: 14, seconds: 6, kind: 'video', someone: true, shape: 'portrait', doing: 0.36, features: features() },
];
const looked: number[] = [];
const choices = await openingChoices(trek, 30, async (n) => { looked.push(n); return n === 14; });
assert.deepEqual([choices, looked], [{ refs: ['#2', '#3'], backs: [14], photos: true }, [14]], 'the photos open when the only full-size clip of people shows their backs');
assert.match(choicesNote(choices)!, /^#2, #3 \(photos\).*#14 shows people from behind/);
assert.deepEqual((await openingChoices(trek, 30, async () => false)).refs, ['#14@0'], 'from the front it opens');
assert.deepEqual((await openingChoices(trek.map((c) => (c.n === 14 ? { ...c, features: features(0.1) } : c)), 30, async () => false)).refs, ['#2', '#3'], 'too dark to read');

assert.deepEqual((await openingChoices(trek.map((c) => (c.n === 14 ? { ...c, sideways: [[0, 6]] as Array<[number, number]> } : c)), 30, async () => false)).refs, ['#2', '#3'], 'filmed with the phone turned');

const plan = (refs: string[], move = 'zoom-punch', o: object = {}): any => ({ version: 1, ratio: '9:16', sections: [{ move, beats: 4, clips: refs }, { move: 'hold', beats: 8, clips: ['#11@1'] }, { move: 'hold', beats: 8, clips: ['#3'] }], ...o });
const base = { clips: trek, clipNumber: num, choices, story: 'make a reel of our trek', tone: 'playful' };
const rules = (p: any) => [...planEndsViolations(p, { ...base, backs: choices.backs }), ...posedViolations(p, { ...base, backs: choices.backs }), ...(num(p.sections[0].clips[0]) === 14 ? [behindViolation(14, trek)!] : [])];
const mend = (p: any, o: object = {}) => { const repaired: string[] = []; const left = mendOpening(rules(p), p, { ...base, repaired, ...o }); return { clips: p.sections[0].clips, left: left.map((v) => v.rule), repaired, fixes: left.map((v) => v.fix).join(' ') }; };

// the loop: view, backs and photo each settle on the same photo, in one build
{
  const backs = mend(plan(['#14@0.5', '#11@3', '#2']));
  assert.deepEqual([backs.clips, backs.left], [['#2', '#14@0.5', '#11@3'], []], 'the hook had it already: it moves first');
  assert.match(backs.repaired[0]!, /now opens on #2/);
  assert.deepEqual(mend(plan(['#11@3', '#14@0.5', '#9@1'])), { ...mend(plan(['#11@3', '#14@0.5', '#9@1'])), clips: ['#2', '#11@3', '#14@0.5'], left: [] });
  const photo = mend(plan(['#2', '#14@0.5']));
  assert.deepEqual([photo.clips, photo.left, photo.repaired], [['#2', '#14@0.5'], [], []], 'a photo is no posed hook here');
}
// left to the agent, with openers that pass: one shot, a fix round, a kept hook, a shot the brief needs
for (const [p, o] of [[plan(['#14@0.5'], 'hold'), {}], [plan(['#14@0.5', '#11@3']), { repaired: undefined }], [plan(['#14@0.5', '#11@3'], 'cut', { keep: [{ clips: ['x'], moments: [0] }, null, null] }), {}]] as const) {
  const r = mend(p, o);
  assert.deepEqual(r.left, ['hook-behind']);
  assert.match(r.fixes, /open on #2, #3/);
  assert.equal(p.sections[0].clips[0], '#14@0.5');
}
assert.ok(mend(plan(['#14@0.5', '#11@3']), { mustUse: ['#14'] }).clips.includes('#14@0.5'), 'the shot they asked for stays in the hook');
// a landscape group in a tall hook leaves it
{
  const p = plan(['#1', '#14@0.5', '#2']), repaired: string[] = [];
  const left = mendOpening([{ rule: 'crop', sections: [0, 2], issue: 'landscape', fix: 'x' }], p, { ...base, repaired });
  assert.deepEqual([p.sections[0].clips.includes('#1'), left.map((v) => [v.rule, v.sections])], [false, [['crop', [2]]]]);
  assert.equal(p.sections[0].clips[0], '#2');
}
console.log('openingChoices: ok');
