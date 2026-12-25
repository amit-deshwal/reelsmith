import assert from 'node:assert/strict';
import { parseShotPlan } from './shotPlan';
import { boxAt, OUTLINE, outlineLikeness, steadyBoxAt, type ObjectTrack } from './objectTrack';

const ok = parseShotPlan({ shots: [{ clip: 'a@1', beats: 2 }, { clip: 'b', beats: 2, join: { type: 'match-zoom', from: 'sign', to: 'mirror' }, accents: [{ type: 'punch', beat: 1 }] }] });
assert.ok(ok.ok && ok.plan.ratio === '9:16' && ok.plan.version === 2);
const errors = (shots: unknown, more = {}) => { const r = parseShotPlan({ shots, ...more }); return r.ok ? '' : r.errors.join('\n'); };
assert.match(errors([]), /needs shots/);
assert.match(errors([{ clip: 'a', beats: 2, join: { type: 'pop-in', to: 'man' } }]), /first shot has nothing to join from/);
assert.match(errors([{ clip: 'a', beats: 1 }, { clip: 'b', beats: 1, join: { type: 'match-zoom', from: 'sign' } }]), /needs `to`/);
assert.match(errors([{ clip: 'a', beats: 1 }, { clip: 'b', beats: 1, join: { type: 'into' } }]), /needs `from`/);
assert.match(errors([{ clip: 'a', beats: 1 }, { clip: 'b', beats: 1, join: { type: 'swirl' } }]), /join.type/);
assert.match(errors([{ clip: 'a', beats: 1 }, { clip: 'b', beats: 1, join: { type: 'pop-in', to: 'man', toBox: [0, 0, 2, 1] } }]), /toBox/);
assert.match(errors([{ clip: 'a', beats: 0 }]), /beats/);
assert.match(errors([{ clip: 'a', beats: 1, accents: [{ type: 'boom', beat: 0 }] }]), /accents\[0\]/);
assert.match(errors([{ clip: 'a', beats: 1, text: { text: ' ', style: 'poster' } }]), /text/);
assert.match(errors([{ clip: 'a', beats: 1 }], { ratio: '7:3' }), /ratio/);

const track: ObjectTrack = { src: 'm', phrase: 'sign', rate: 30, fromFrame: 30, boxes: [[0.1, 0.1, 0.2, 0.2], null, [0.3, 0.1, 0.2, 0.2]], score: 0.9, fill: 0.8 };
assert.deepEqual(boxAt(track, 1), [0.1, 0.1, 0.2, 0.2]);
assert.ok(steadyBoxAt(track, 1 + 1 / 30), 'a frame that lost the thing borrows its neighbours');

// words, layers, parts, ramps and aimed accents (RS-1321..1325)
const full = { shots: [
  { clip: 'a@1', beats: 4, part: 'intro', ramp: 'in', camera: 'push', accents: [{ type: 'glitch', beat: 1, beats: 1.5, on: 'man' }, { type: 'liquid', beat: 0, beats: 2, around: 'man' }] },
  { clip: 'black', beats: 4, part: 'title' }, { clip: 'b@2', beats: 2, part: 'drop' }, { clip: 'd@2', beats: 2, join: { type: 'whip' } },
], words: [{ text: 'PAR|TY', beat: 1, beats: 5, hits: [0, 1], behind: 'man', sub: { text: 'Goa', look: 'name' }, moves: [{ beat: 3, at: [0.5, 0.3] }] }],
layers: [{ clip: 'c@1', as: 'card', beat: 8, beats: 2 }, { clip: 'c@4', as: 'cutout', thing: 'man', beat: 8, beats: 2, enter: 'white' }] };
const got = parseShotPlan(full);
assert.ok(got.ok, got.ok ? '' : got.errors.join('; '));
assert.equal(got.plan.words!.length, 1); assert.equal(got.plan.layers!.length, 2);
const bad = (change: (p: any) => void) => { const p = structuredClone(full) as any; change(p); const r = parseShotPlan(p); return r.ok ? '' : r.errors.join('\n'); };
assert.match(bad((p) => { p.words[0].text = ''; }), /words\[0\]/);
assert.match(bad((p) => { p.words[0].look = 'neon'; }), /words\[0\]/);
assert.match(bad((p) => { p.words[0].beat = -1; }), /words\[0\]/);
assert.match(bad((p) => { p.layers[0].as = 'star'; }), /layers\[0\]/);
assert.match(bad((p) => { delete p.layers[1].thing; }), /layers\[1\]/);
assert.match(bad((p) => { p.shots[0].ramp = 'warp'; }), /ramp/);
assert.match(bad((p) => { p.shots[0].part = 'chorus'; }), /part/);
assert.match(bad((p) => { p.shots[0].accents[0].beats = -1; }), /accents\[0\]/);
// a mirror masked as a thin, broken rim is still round; a wheel seen from the side is not
const draw = (on: (x: number, y: number) => boolean) => Array.from({ length: OUTLINE ** 2 }, (_, i) => (on(((i % OUTLINE) + 0.5) / OUTLINE * 2 - 1, (Math.floor(i / OUTLINE) + 0.5) / OUTLINE * 2 - 1) ? '1' : '0')).join('');
const disc = draw((x, y) => Math.hypot(x, y) < 1), rim = draw((x, y) => Math.hypot(x, y) < 1 && Math.hypot(x, y) > 0.88 && !(x > 0.2 && y > 0.75));
assert.ok(outlineLikeness({ outline: disc, aspect: 1 }, { outline: rim, aspect: 1 }) > 0.85);
assert.ok(outlineLikeness({ outline: disc, aspect: 1 }, { outline: disc, aspect: 0.4 }) < 0.7);
console.log('shotPlan: ok');
