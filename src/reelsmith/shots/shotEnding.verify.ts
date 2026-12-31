import assert from 'node:assert/strict';
import { facesTogether, type ClipFaces, type FaceSeen } from '../../../shared/reelsmith/facePeople';
import type { Shot, ShotPlan } from '../../../shared/reelsmith/shotPlan';
import type { AssemblyClip } from '../assembler/types';
import { layoutShots, sourceSec, speedParts } from './layoutShots';
import { endingNotes, faceMoments, groupEndings, groupMoments, withBurstHits } from './shotEnding';

const fps = 30;
const face = (t: number, x: number, more: Partial<FaceSeen> = {}): FaceSeen => ({ t, box: [x, 0.3, 0.1, 0.12], q: 0.5, emb: [], ...more });
const faces = (clip: string, counts: number[]): ClipFaces => ({ clip, seconds: counts.length, step: 1, faces: counts.flatMap((n, t) => Array.from({ length: n }, (_, k) => face(t, 0.1 + k * 0.2))) });

// counting: a one-look gap is filled; small, blurred, sideways and cut-off faces are nobody
assert.deepEqual(facesTogether(faces('a', [2, 1, 2]))!.looks, [[0, 2], [1, 2], [2, 2], [3, 0]]);
assert.equal(facesTogether(faces('a', [0, 0, 0])), undefined);
assert.deepEqual(facesTogether({ clip: 'a', seconds: 1, step: 1, faces: [face(0, 0.1), face(0, 0.3, { q: 0.05 }), face(0, 0.5, { roll: 85 }), face(0, 0), face(0, 0.7, { box: [0.7, 0.3, 0.02, 0.02] })] })!.looks, [[0, 1], [1, 0]]);

// the mirror of the Goa footage, a pair in a car, a dark club selfie and a glimpse of five
const together = Object.fromEntries([['mirror', [2, 2, 3, 3, 4, 2, 2]], ['car', [2, 2, 2, 0, 0]], ['club', [5, 5, 5, 5]], ['glimpse', [0, 5, 0, 0]], ['walk', [0, 0, 2, 1, 1, 1]]].map(([c, n]) => [c, facesTogether(faces(c as string, n as number[]))!]));
const lit = (c: string) => (c === 'club' ? 0.15 : 0.6);
assert.deepEqual(groupMoments(together, lit)[0], { clip: 'mirror', from: 2, to: 5, faces: 4, start: 3 });
assert.deepEqual(groupEndings(groupMoments(together, lit)).map((g) => g.clip), ['mirror'], 'a pair is not the group when there is one');
assert.deepEqual(groupEndings(groupMoments({ car: together.car! })).map((g) => g.clip), ['car']);
assert.deepEqual(groupMoments(undefined), []);

// the burst: a hit on each plain shot, none on the plan's own, no flash on the shortest, nothing after it
const plan = (shots: Shot[], more: Partial<ShotPlan> = {}): ShotPlan => ({ version: 2, ratio: '9:16', shots, ...more });
const p = plan([{ clip: 'car', beats: 2 }, { clip: 'car', beats: 0.5, part: 'burst' }, { clip: 'walk', beats: 0.5, accents: [{ type: 'glitch', beat: 0 }] }, { clip: 'car', beats: 0.25 }, { clip: 'car', beats: 0.25, join: { type: 'whip' } }, { clip: 'walk@2', beats: 4, part: 'end', ramp: 'slow' }, { clip: 'black', beats: 1 }]);
assert.deepEqual(withBurstHits(p).shots.map((s) => s.accents?.[0]?.type), [undefined, 'punch', 'glitch', 'punch', undefined, undefined, undefined]);
assert.equal(p.shots[1]!.accents, undefined, 'the plan the agent gets back is its own');

// the ending: fewer friends than the footage has is named, with where the moment was spent
const clips = ['mirror', 'car', 'walk'].map((id) => ({ assetId: id, name: id, src: `/m/${id}`, kind: 'video', width: 1080, height: 1920, durationInFrames: 600, score: 1 }) as AssemblyClip);
const notes = (x: ShotPlan) => endingNotes(x, layoutShots(x, clips, (b) => b * 0.5, fps), { together, endings: groupEndings(groupMoments(together, lit)) }, fps);
const weak = notes({ ...p, layers: [{ clip: 'mirror@3', as: 'card', beat: 0, beats: 2 }] });
assert.match(weak[0]!, /left with 1 face, but mirror has 4 together at 2-5 s: end on "mirror@3" and take it out of layers\[0\]/);
assert.equal(weak.length, 1);
assert.doesNotMatch(notes({ ...p, shots: [{ clip: 'mirror@1', beats: 4 }, ...p.shots.slice(1)] })[0]!, /take it out/, 'the clip may open the reel at another second');
assert.deepEqual(notes(plan([{ clip: 'walk', beats: 2 }, { clip: 'mirror@3', beats: 4, part: 'end', ramp: 'slow' }, { clip: 'black', beats: 1 }])), []);
assert.deepEqual(endingNotes(p, layoutShots(p, clips, (b) => b * 0.5, fps), undefined, fps), [], 'faces not read: nothing said about them');

// faces for the burst: lit, the liveliest of each clip first; a burst of views is named, one with people is not
const alive = faceMoments(together, lit, (_c, t) => (t === 1 ? 0.9 : 0.1));
assert.ok(alive.every((m) => m.clip !== 'club')); assert.equal(alive.find((m) => m.clip === 'car')!.at, 1);
assert.ok(alive.every((m) => m.clip !== 'glimpse'), 'a face seen once in a clip is nobody');
assert.equal(new Set(alive.slice(0, 3).map((m) => m.clip)).size, 3, 'every clip once before any twice');
// a close face beats a far one that moves a little more; a whole-frame smear is the caller's to discount
const near: ClipFaces = { clip: 'near', seconds: 8, step: 1, faces: [face(1, 0.3, { box: [0.3, 0.3, 0.05, 0.06] }), face(2, 0.3, { box: [0.3, 0.3, 0.05, 0.06] }), face(6, 0.3, { box: [0.3, 0.2, 0.3, 0.4] })] };
assert.deepEqual(facesTogether(near)!.tall, [0, 0.06, 0.06, 0, 0, 0, 0.4, 0]);
assert.equal(faceMoments({ near: facesTogether(near)! }, () => 0.6, (_c, t) => (t === 1 ? 0.2 : 0.1))[0]!.at, 6);
const burstOf = (a: string, b: string) => plan([{ clip: 'mirror@3', beats: 2 }, { clip: a, beats: 0.5, part: 'burst' }, { clip: b, beats: 0.5 }, { clip: 'mirror@3', beats: 4, part: 'end' }]);
const seen = (x: ShotPlan) => endingNotes(x, layoutShots(x, clips, (b) => b * 0.5, fps), { together, endings: groupEndings(groupMoments(together, lit)), faces: alive }, fps).filter((n) => /burst/.test(n));
assert.match(seen(burstOf('car@10', 'walk@12'))[0]!, /no face in shots\[1\], shots\[2\].*"(car|walk)@/);
assert.deepEqual(seen(burstOf('car@1', 'walk@12')), []);

// the last picture settles: it does not race out, any other slow shot does
assert.equal(speedParts('slow', 1, 60, 15, true).at(-1)!.rate, 0.5);
assert.ok(speedParts('slow', 1, 60, 15).at(-1)!.rate > 3);
const laid = layoutShots(plan([{ clip: 'mirror@3', beats: 4, ramp: 'slow' }, { clip: 'black', beats: 1 }]), clips, (b) => b * 0.5, fps).shots[0]!;
assert.ok(sourceSec(laid, laid.end - 1, fps) < 5.2, 'it stays inside the group moment');
console.log('shotEnding: ok');
