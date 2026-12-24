import assert from 'node:assert/strict';
import { parseShotPlan } from './shotPlan';
import { boxAt, steadyBoxAt, type ObjectTrack } from './objectTrack';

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
console.log('shotPlan: ok');
