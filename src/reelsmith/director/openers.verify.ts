import assert from 'node:assert/strict';
import { openerMoments, openersText, quietOpening, strikes, strongerOpening, type OpenerClip } from './openers';
import { repairHook } from './hookRepair';

const clip = (n: number, sounds: object[] = [], o: { face?: number; sharp?: number; light?: number[]; extra?: Partial<OpenerClip> } = {}): OpenerClip => ({
  n, seconds: 10, kind: 'video', someone: true, ...o.extra,
  features: { assetId: `a${n}`, dHash: `${n}`.repeat(16), sounds, ...(o.light ? { lightCurve: { hz: 15, values: o.light } } : {}),
    windows: [0, 2, 4, 6, 8].map((s) => ({ startFrame: s * 30, endFrame: (s + 2) * 30, sharpness: o.sharp ?? 1, exposure: 0.7, motion: 0.4, subject: 0.2, speech: false, face: o.face ?? 0.05, color: { luma: 0.5 } })) } as never,
});
const laugh = (from: number, peak = 0.8) => ({ tag: 'laughter', from, to: from + 1, peak });
const fps = 30, num = (r: string) => Number(/^#(\d+)/.exec(r)?.[1]) || undefined;

// a reaction with a readable face, best first; not a far face, a soft clip, a photo, talk, or a black picture
const quiet = clip(1), loud = clip(2, [laugh(4)]), shout = clip(3, [{ tag: 'shouting', from: 2, to: 3, peak: 0.95 }]);
assert.deepEqual(openerMoments([quiet, loud, shout], fps).map((o) => [o.n, o.tag]), [[3, 'shouting'], [2, 'laughter']]);
const at = openerMoments([loud], fps)[0]!.at;
assert.ok(at >= 4 && at <= 5.7, `at ${at}`);
for (const c of [clip(4, [laugh(4)], { face: 0.004 }), clip(4, [laugh(4)], { sharp: 0.1 }), clip(4, [laugh(4)], { extra: { soft: true } }), clip(4, [laugh(4)], { extra: { kind: 'image' } }),
  clip(4, [{ ...laugh(4), tag: 'talking' }]), clip(4, [laugh(4)], { light: Array(150).fill(0.03) })]) assert.deepEqual(openerMoments([c], fps), []);
// a dark club: no strobe, still nothing to see
assert.deepEqual(openerMoments([clip(4, [laugh(4)], { light: Array(150).fill(0.17) })], fps), []);
// the part of a long laugh with the closest face
{
  const c = clip(4, [{ tag: 'laughter', from: 2, to: 6, peak: 0.8 }]);
  c.features!.windows[2]!.face = 0.07;
  const { at: t } = openerMoments([c], fps)[0]!;
  assert.ok(t > 3.3 && t < 6, `at ${t}`);
}
// the lit part of the laugh is the one named
assert.ok(openerMoments([clip(4, [{ tag: 'laughter', from: 2, to: 6, peak: 0.8 }], { light: Array.from({ length: 150 }, (_, i) => (i < 60 ? 0.03 : 0.3)) })], fps)[0]!.at >= 4);
assert.equal(openersText([]), undefined);
assert.match(openersText(openerMoments([loud], fps))!, /^#2@[\d.]+ \(laughter\)$/);

assert.equal(strikes('#1@2', quiet), false);
assert.equal(strikes('#2@4', loud), true);
assert.equal(strikes('#2@8', loud), false, 'long after the laugh');
assert.equal(strikes('#1@2', { ...quiet, doing: 1 }), true, 'doing something is no quiet picture');
assert.equal(strikes('#1', quiet), true, 'the build picks the moment');

const i = { clips: [quiet, loud, shout, clip(5)], clipNumber: num, fps };
assert.match(quietOpening('#1@2', i)!.fix, /#3@/);
assert.equal(quietOpening('#2@4', i), undefined);
assert.equal(quietOpening('#1@2', { ...i, clips: [quiet, clip(5)] }), undefined, 'nothing better to offer');

const plan = (hook: string[], later: string[] = ['#5@6'], extra: object = {}): any => ({ version: 1, ratio: '9:16', sections: [{ move: 'zoom-punch', beats: 4, clips: hook, text: 'THREE DAYS' }, { move: 'cut', beats: 4, clips: later }, { move: 'hold', beats: 4, clips: ['#5@8'] }, { move: 'hold', beats: 4, clips: ['#1@8'] }], ...extra });
const no = () => false;
// one the hook already has comes first; else the best of the footage takes the last shot's place
assert.deepEqual(strongerOpening(plan(['#1@2', '#5@1', '#2@4.5']), i, no)!.clips, ['#2@4.5', '#1@2', '#5@1']);
const put = strongerOpening(plan(['#1@2', '#5@1']), i, no)!;
assert.deepEqual([num(put.clips[0]!), put.clips.slice(1)], [3, ['#1@2']]);
// a moment shown later is not teased twice; a shot that is needed stays
const shown = `#3@${openerMoments([shout], fps)[0]!.at}`;
assert.equal(num(strongerOpening(plan(['#1@2', '#5@1'], [shown]), i, no)!.first), 2);
assert.equal(strongerOpening(plan(['#1@2', '#5@1']), i, () => true), undefined);
assert.equal(strongerOpening(plan(['#2@4', '#5@1']), i, no), undefined);

// in the build: mended once and said; not in a calm reel, a clock-time hook or a fix round
const input = { clips: i.clips, clipNumber: num, story: 'a day out with friends', tone: 'hype', fps } as never as Parameters<typeof repairHook>[1];
const p = plan(['#1@2', '#5@1']);
const notes = repairHook(p, input);
assert.equal(num(p.sections[0].clips[0]), 3);
assert.ok(notes.some((n) => /nobody reacts/.test(n)));
assert.deepEqual(repairHook(p, input), []);
for (const [q, over] of [[plan(['#1@2', '#5@1']), { tone: 'calm' }], [plan(['#1@2', '#5@1']), { keepMoments: true }], [plan(['#1@2', '#5@1']), { clock: true }]] as const) {
  if ('clock' in over) q.sections[0].text = '4:24 AM, STILL OUT';
  repairHook(q, { ...input, ...over } as never);
  assert.equal(q.sections[0].clips[0], '#1@2', JSON.stringify(over));
}
console.log('openers.verify ok');
