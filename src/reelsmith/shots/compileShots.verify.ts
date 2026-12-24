import assert from 'node:assert/strict';
import type { ObjectTrack } from '../../../shared/reelsmith/objectTrack';
import type { Shot, ShotPlan } from '../../../shared/reelsmith/shotPlan';
import type { AssemblyClip } from '../assembler/types';
import { objectMatteSrcOf } from '../personMattes';
import { compileShots, withShotCutouts } from './compileShots';
import { layoutShots, needKey, type Tracks } from './layoutShots';

const f = { W: 1080, H: 1920 }, fps = 30;
const clip = (id: string, sec = 20, kind = 'video') => ({ assetId: id, name: `${id}.mov`, src: `/m/${id}`, kind, width: 1080, height: 1920, durationInFrames: sec * fps } as AssemblyClip);
const clips = [clip('a'), clip('b'), clip('c', 1), clip('p', 5, 'image')];
const plan = (shots: Shot[]): ShotPlan => ({ version: 2, ratio: '9:16', shots });
const lay = (shots: Shot[]) => layoutShots(plan(shots), clips, (b) => b * 0.5, fps);
const build = (shots: Shot[], found = true) => {
  const laid = lay(shots), tracks: Tracks = new Map();
  if (found) for (const n of laid.needs) tracks.set(n.key, { src: `/mask/${n.key}`, phrase: n.phrase, rate: fps, fromFrame: Math.round(n.fromSec * fps), boxes: Array.from({ length: Math.round((n.toSec - n.fromSec) * fps) + 1 }, () => [0.3, 0.3, 0.4, 0.3]), score: 0.9, fill: 0.8 } as ObjectTrack);
  const out = compileShots(laid, tracks, f, fps, 1);
  return { laid, ...out, items: withShotCutouts(out.actions).flatMap((x) => (x.type === 'add' ? [{ ...x.item, at: x.startFrame ?? 0 } as any] : [])) };
};
const cutOf = (it: any) => it.effects?.at(-1)?.overrides;
/** every frame of the reel has a full picture on V2 or V3 */
const filled = (r: ReturnType<typeof build>) => { for (let k = 0; k < r.laid.total; k += 1) assert.ok(r.items.some((it) => it.track === 'V2' && it.at <= k && k < it.at + it.durationInFrames), `frame ${k} is empty`); };

// timing: shots sit on their beats, starts leave room for the joins
{
  const l = lay([{ clip: 'a@2', beats: 2 }, { clip: 'b@0', beats: 4, join: { type: 'pop-in', to: 'man' } }, { clip: 'a@19.9', beats: 2, join: { type: 'card' } }]);
  assert.deepEqual(l.shots.map((s) => [s.start, s.end]), [[0, 30], [30, 90], [90, 120]]);
  assert.equal(l.shots[1]!.inFrame, l.shots[1]!.lead, 'a pop-in needs footage before its beat');
  assert.ok(l.shots[1]!.tail > 0, 'a card needs footage after the shot before');
  assert.ok(l.shots[2]!.inFrame + 30 <= 600);
  assert.ok(l.warnings.some((w) => /starts at/.test(w)));
  assert.match(lay([{ clip: 'zz', beats: 1 }, { clip: 'a', beats: 1 }]).warnings[0]!, /no clip zz/);
  assert.match(lay([{ clip: 'c@0', beats: 8 }]).warnings[0]!, /too short/);
}
// match zoom: both shots on the cut, blurred, no extra lanes
{
  const r = build([{ clip: 'a@2', beats: 2 }, { clip: 'b@2', beats: 2, join: { type: 'match-zoom', from: 'sign', to: 'mirror' } }]);
  filled(r); assert.equal(r.items.length, 2); assert.deepEqual(r.joins.map((j) => j.asked), ['sign → mirror']);
  const last = r.items[0].keyframes.scaleX.at(-1).value, first = r.items[1].keyframes.scaleX[0].value;
  assert.ok(Math.abs(last - first) < 0.01, 'equal things meet at equal scale');
  assert.ok(last > 1.5);
}
// pop-in: a silhouette then the thing, both masked, gone on the beat
{
  const r = build([{ clip: 'a@2', beats: 2 }, { clip: 'b@2', beats: 2, join: { type: 'pop-in', to: 'man' } }]);
  filled(r);
  const pops = r.items.filter((i) => i.track === 'V4');
  assert.equal(cutOf(pops[0]).white, 1); assert.equal(cutOf(pops[1]).white, 0);
  assert.equal(pops[1].at + pops[1].durationInFrames, 30);
  assert.ok(pops.every((p) => objectMatteSrcOf(p) === `/mask/${needKey(1, 'in')}`));
}
// a shot inside a thing, both ways: a hole on V3 over the picture on V2, for the join only
for (const type of ['out-of', 'into'] as const) {
  const r = build([{ clip: 'a@2', beats: 4 }, { clip: 'b@2', beats: 4, join: { type, [type === 'into' ? 'from' : 'to']: 'screen' } }]);
  filled(r);
  const hole = r.items.find((i) => i.track === 'V3'); assert.equal(cutOf(hole).invert, 1);
  assert.equal(type === 'into' ? hole.at + hole.durationInFrames : hole.at, 60, 'the join touches the beat');
  assert.equal(hole.src, type === 'into' ? '/m/a' : '/m/b');
  const lane = r.items.filter((i) => i.track === 'V2').sort((x, y) => x.at - y.at);
  lane.slice(1).forEach((x, k) => assert.equal(x.at, lane[k].at + lane[k].durationInFrames, 'one picture at a time on V2'));
}
// card, a photo, a mirrored shot and a thing that is not there
{
  const r = build([{ clip: 'p', beats: 2 }, { clip: 'b@2', beats: 4, flip: true, join: { type: 'card' } }]);
  filled(r); assert.equal(r.items.filter((i) => i.track === 'V4')[0].kind, 'image');
  assert.ok(r.items.find((i) => i.src === '/m/b').keyframes.scaleX.every((k: any) => k.value < 0));
  const lost = build([{ clip: 'a', beats: 2 }, { clip: 'b@2', beats: 2, join: { type: 'pop-in', to: 'yeti' } }], false);
  filled(lost); assert.equal(lost.items.length, 2); assert.equal(lost.joins.length, 0); assert.match(lost.warnings[0]!, /"yeti" was not found/);
}
// accents on their beat, the poster word behind a thing
{
  const r = build([{ clip: 'a@2', beats: 4, accents: [{ type: 'negative', beat: 0 }, { type: 'punch', beat: 2 }], text: { text: 'goa', style: 'poster', behind: 'man' } }]);
  const fx = r.items.find((i) => i.track === 'V2').effects;
  assert.deepEqual(fx.map((e: any) => e.mix.span[0]), [0, 1]);
  assert.ok(r.sfx.some((s) => s.frame === 30 && s.cue === 'hit'));
  assert.equal(r.items.find((i) => i.track === 'T1').props.text, 'GOA');
  assert.equal(cutOf(r.items.find((i) => i.track === 'P1')).invert, 0);
  assert.match(build([{ clip: 'a', beats: 2, text: { text: 'x', style: 'nope' } }]).warnings[0]!, /does not exist/);
}
console.log('compileShots: ok');
