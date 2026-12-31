import assert from 'node:assert/strict';
import type { AtomicAction } from '../../editor/reducerActions';
import { MATCH_EFFECT_ID, matchEffect, type Gain } from '../shotMatch';
import { BRIGHT_ROOM, COLOUR_ROOM, evenShotColour, gentleGain } from './shotColour';

// brightness is held, the colour part survives in its own direction
const g = gentleGain([1.2, 1.4, 1.4]);
assert.ok(g[1] / g[0] > 1.05, `the cast is corrected: ${g}`); assert.equal(g[1], g[2]);
const luma = 0.2126 * g[0] + 0.7152 * g[1] + 0.0722 * g[2];
assert.ok(Math.abs(luma - (1 + BRIGHT_ROOM)) < 1e-9); assert.ok(g.every((v) => Math.abs(v / luma - 1) <= COLOUR_ROOM + 1e-9));
assert.deepEqual(gentleGain([1, 1, 1]), [1, 1, 1]);

const item = (id: string, rsShot: number | undefined, gain?: Gain, n = 30): AtomicAction => ({ type: 'add', startFrame: 0, item: { id, track: 'V2', kind: 'video', durationInFrames: n, props: { ...(rsShot ? { rsShot } : {}) }, effects: [...(gain ? [matchEffect(gain)] : []), { id: 'fx', assetId: 'x' }] } } as never);
const out = evenShotColour([item('a', 1, [1.075, 1.075, 1.075]), item('b', 1, [0.925, 0.925, 0.925]), item('cut', 1), item('c', 2, [1.05, 1.05, 1.05]), item('d', undefined, [0.95, 0.95, 0.95])]).map((a) => (a as any).item);
const wheel = (i: any) => i.effects.find((e: any) => e.id === MATCH_EFFECT_ID)?.overrides.gainColor;
assert.equal(wheel(out[0]), undefined, 'the pieces of one shot cancel out'); assert.deepEqual(wheel(out[0]), wheel(out[1])); assert.deepEqual(wheel(out[1]), wheel(out[2]));
assert.ok(wheel(out[3])[0] > 0.5 && wheel(out[4])[0] < 0.5); assert.equal(out[3].effects[0].id, MATCH_EFFECT_ID); assert.equal(out[3].effects.length, 2);
console.log('shotColour: ok');
