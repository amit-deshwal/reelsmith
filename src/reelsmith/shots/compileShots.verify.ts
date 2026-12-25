import assert from 'node:assert/strict';
import type { ObjectTrack } from '../../../shared/reelsmith/objectTrack';
import type { Shot, ShotPlan } from '../../../shared/reelsmith/shotPlan';
import type { AssemblyClip } from '../assembler/types';
import { objectMatteSrcOf } from '../personMattes';
import { captionLines, SMALL_MIN, wordItems } from './wordItems';
import { compileShots, withShotCutouts } from './compileShots';
import { layoutShots, needKey, sourceFrame, type Tracks } from './layoutShots';

const f = { W: 1080, H: 1920 }, fps = 30;
const clip = (id: string, sec = 20, kind = 'video') => ({ assetId: id, name: `${id}.mov`, src: `/m/${id}`, kind, width: 1080, height: 1920, durationInFrames: sec * fps } as AssemblyClip);
const clips = [clip('a'), clip('b'), clip('c', 1), clip('p', 5, 'image')];
const plan = (shots: Shot[], more: Partial<ShotPlan> = {}): ShotPlan => ({ version: 2, ratio: '9:16', shots, ...more });
const lay = (shots: Shot[], more: Partial<ShotPlan> = {}) => layoutShots(plan(shots, more), clips, (b) => b * 0.5, fps);
const build = (shots: Shot[], found = true, more: Partial<ShotPlan> = {}) => {
  const laid = lay(shots, more), tracks: Tracks = new Map();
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
// RS-1329: a strobe with no lit second plays two lit halves; outline on a dark picture becomes a negative
{
  // black one sample in eight or so: any half second has some, a quarter often none
  const club = { ...clip('club'), sourceAnalysis: { minShotFrames: 1, windows: [], shotBoundariesFrame: [], lightCurve: { hz: 15, values: Array.from({ length: 300 }, (_, i) => (i % 6 < 2 ? 0.01 : 0.2)) } } } as AssemblyClip;
  const l = layoutShots(plan([{ clip: 'club@4', beats: 1, accents: [{ type: 'outline', beat: 0 }] }, { clip: 'a', beats: 1 }]), [club, ...clips], (b) => b * 0.5, fps), s = l.shots[0]!;
  assert.equal(s.parts.length, 2); assert.match(l.warnings[0]!, /flashes black at 4.0 s/);
  const black = Array.from({ length: s.end - s.start }, (_, k) => club.sourceAnalysis!.lightCurve!.values[Math.floor((sourceFrame(s, s.start + k) / fps) * 15)]!).filter((v) => v < 0.1).length;
  assert.ok(black <= 2, `${black} black frames`);
  assert.equal(s.shot.accents![0]!.type, 'negative');
  const both = layoutShots(plan([{ clip: 'club@4', beats: 1 }, { clip: 'club@4', beats: 1 }]), [club, ...clips], (b) => b * 0.5, fps).shots.flatMap((x) => x.parts.map((y) => y.src)).sort((x, y) => x - y);
  assert.equal(both.length, 4); assert.ok(both.slice(1).every((x, k) => x - both[k]! >= 7), `no piece twice: ${both.join(' ')}`);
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
  const pops = r.items.filter((i) => i.track === 'P5');
  assert.equal(cutOf(pops[0]).white, 1); assert.equal(cutOf(pops[1]).white, 0);
  assert.equal(pops[1].at + pops[1].durationInFrames, 30);
  assert.ok(pops.every((p) => objectMatteSrcOf(p) === `/mask/${needKey(1, 'man')}`));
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
  filled(r); assert.equal(r.items.filter((i) => i.track === 'V6')[0].kind, 'image');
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
// RS-1321: words land part by part, hold over a cut, and go behind the thing in each shot they cross, followed once
{
  const r = build([{ clip: 'a@2', beats: 4, accents: [{ type: 'grey', beat: 0, beats: 2, on: 'man' }, { type: 'liquid', beat: 0, around: 'man' }] }, { clip: 'b@2', beats: 4 }], true, { words: [{ text: 'par|ty', beat: 2, beats: 4, behind: 'man', sub: { text: 'पार्टी' } }] });
  const main = r.items.filter((i) => i.props.rsWords && !/पार्टी/.test(i.props.text)), copies = r.items.filter((i) => i.track === 'P1');
  assert.deepEqual(main.map((i) => [i.props.text, i.at, i.at + i.durationInFrames]), [['PAR', 30, 45], ['PARTY', 45, 90]]);
  assert.equal(main[0].props.fontSize, main[1].props.fontSize, 'a built line keeps its size');
  assert.deepEqual(copies.map((i) => [i.src, i.at, i.at + i.durationInFrames]), [['/m/a', 30, 60], ['/m/b', 60, 90]]);
  assert.equal(r.laid.needs.length, 2, 'one track for the accents and the words of a shot');
  // RS-1323: the shot carries the masks, and each effect keeps to its side
  const shot = r.items.find((i) => i.track === 'V2' && i.src === '/m/a');
  assert.deepEqual(shot.effects.map((e: any) => e.mix.region), ['subject', 'background']); assert.ok(objectMatteSrcOf(shot)); assert.equal(cutOf(shot).white, undefined);
  assert.equal(r.lines.size, 0, 'words behind a thing stay where they are');
}
// RS-1322: layers over several shots, two at once, on their own lanes; a card join that outlives its shot
{
  const r = build([{ clip: 'a@2', beats: 2 }, { clip: 'b@2', beats: 2, join: { type: 'card', beats: 5, size: 0.3, at: [0.2, 0.2] } }, { clip: 'a@9', beats: 4 }], true, { layers: [{ clip: 'p', as: 'circle', beat: 1, beats: 4 }, { clip: 'b@9', as: 'cutout', thing: 'dog', beat: 2, beats: 4, turn: 10, enter: 'white', moves: [{ beat: 2, at: [0.8, 0.8] }] }] });
  filled(r);
  const layers = r.items.filter((i) => i.props.rsLayer); assert.deepEqual([...new Set(layers.map((i) => i.track))], ['V9', 'V10']);
  assert.equal(layers[0].effects.at(-1).assetId, 'builtin:fx-circle-mask');
  assert.equal(cutOf(layers[1]).white, 1); assert.ok(layers[2].keyframes.rotation);
  assert.equal(r.items.find((i) => i.track === 'V6').durationInFrames, 75);
}
// RS-1324: a ramp plays the source on without a jump; a whip keeps the lane full; a spin turns round once
{
  const r = build([{ clip: 'a@2', beats: 4, ramp: 'in' }, { clip: 'b@2', beats: 4, join: { type: 'whip' }, accents: [{ type: 'spin', beat: 1, on: 'sign' }] }, { clip: 'a@12', beats: 4, ramp: 'stutter' }]);
  filled(r);
  const ramp = r.items.filter((i) => i.track === 'V2' && i.props.rsShot === 1); assert.equal(ramp.length, 4); assert.equal(ramp[0].playbackRate, 4);
  ramp.slice(1).forEach((x, k) => assert.ok(Math.abs(x.srcInFrame - ramp[k].srcInFrame - ramp[k].durationInFrames * ramp[k].playbackRate) <= 1));
  assert.equal(r.items.filter((i) => i.track === 'V3').length, 3, 'both halves of the whip, and the sign that spins');
  assert.equal(r.items.find((i) => i.keyframes.rotation).keyframes.rotation.at(-1).value, 360);
  const st = r.laid.shots[2]!; assert.equal(sourceFrame(st, st.start), sourceFrame(st, st.start + 8));
}
// RS-1325, RS-1327: black pauses, moments shown twice, things of two shapes
{
  const r = build([{ clip: 'a@2', beats: 2 }, { clip: 'black', beats: 2 }, { clip: 'a@2.2', beats: 2 }]);
  assert.equal(r.items.length, 2); assert.equal(r.laid.total, 90); assert.match(r.warnings.concat(r.laid.warnings).join(), /same moment/);
}
// a long caption keeps letters a phone can show, on two lines when it must
{
  const f = { W: 1080, H: 1920 } as never;
  assert.ok(!captionLines('JUST A CHILL GOA TRIP, THEY SAID', 0.45, f).includes('\n'));
  assert.equal(captionLines('IT WAS SUPPOSED TO BE A CHILL TRIP WITH THE BOYS', 0.45, f).split('\n').length, 2);
  const size = (text: string) => { const laid = { index: 0, start: 0, end: 60, hits: [0], pieces: [text], words: { text, look: 'small', beat: 0, beats: 4 } } as never; return (wordItems(laid, { f, fps: 30, frame: (b) => b * 15, id: (...p) => p.join('-'), lane: () => 'T5' })[0] as any).item.props.fontSize / 3; };
  assert.ok(size('just a chill Goa trip, they said') >= 1920 * SMALL_MIN - 1);
  assert.ok(size('it was supposed to be a chill trip with the boys') >= 1920 * SMALL_MIN - 1);
}
console.log('compileShots: ok');
