// RS-1273: a look that drains a shot is turned down on that shot only; looks that take colour out on purpose, shots with no
// colour to lose, hand-added effects and a failed render are left alone; shots of one file keep one strength.
import assert from 'node:assert/strict';
import type { AgentContext } from '../agent/context';
import { emptyProjectDoc } from '../app/appShell';
import type { AtomicAction } from '../editor/reducerActions';
import { historyReduce, type History } from '../editor/reduce';
import { activeTimeline, type TimelineState } from '../editor/types';
import { meanChroma } from '../../shared/reelsmith/shotColor';
import { execReelsTool, type ReelsDeps } from './agent/reelsTools';
import { keepLookColour, MAX_COLOUR_LOSS, strengthFor } from './lookColour';
import { lookById, lookEffects } from './looks';

// the reading: grey has no chroma, and it does not depend on the pixel step
assert.ok(meanChroma([128, 128, 128, 40, 40, 40], 3) < 0.01);
assert.ok(Math.abs(meanChroma([200, 30, 30], 3) - meanChroma([200, 30, 30, 255], 4)) < 1e-9 && meanChroma([200, 30, 30], 3) > 60);

// the strength
assert.equal(strengthFor(20, 25), 1, 'a look that adds colour stays');
assert.equal(strengthFor(20, 20 * (1 - MAX_COLOUR_LOSS) + 0.01), 1, 'inside the limit stays');
assert.ok(Math.abs(strengthFor(20, 15.2) - 0.5) < 1e-9, '24% lost: half strength');
assert.equal(strengthFor(20, 1), 0.35, 'never below the floor');
assert.equal(strengthFor(2.4, 1.8), 1, 'a dark club has no colour to lose');

let h: History = { past: [], present: emptyProjectDoc(), future: [] };
const add = (id: string, src: string, startFrame: number, durationInFrames: number, extra: object = {}): AtomicAction => ({ type: 'add', startFrame, item: { id, track: 'V1', kind: 'video', name: id, src, durationInFrames, ...extra } }) as never;
const state = () => activeTimeline(h.present);
const graded = (look: string) => ({ effects: [{ id: 'fx_mine', assetId: 'builtin:fx-sepia', overrides: {} }, ...lookEffects(lookById(look)!)] });
/** /red loses 24% under a look, in proportion to its strength; /worse loses more when it is turned down; /sea gains. The
 *  probe holds one clip at a time. */
let calls = 0;
const chroma = async (s: TimelineState, frames: number[]) => {
  calls += 1;
  return frames.map((f) => {
    const on = s.items.filter((i) => f >= i.startFrame && f < i.startFrame + i.durationInFrames);
    assert.equal(on.length, 1, 'one clip under each frame');
    const look = on[0]!.effects!.filter((e) => e.id.startsWith('look_'));
    assert.equal(on[0]!.effects![0]!.mix, undefined, 'other effects are on in both frames');
    const k = look[0]!.mix?.amount ?? 1;
    assert.ok(look.every((e) => (e.mix?.amount ?? 1) === k), 'the whole look moves together');
    if (k === 0) return 20;
    return on[0]!.src === '/red.mp4' ? 20 - 4.8 * k : on[0]!.src === '/worse.mp4' ? (k === 1 ? 15.2 : 14) : 24;
  });
};
const amounts = (a: AtomicAction) => ((a as unknown as { item: { effects: Array<{ id: string; mix?: { amount?: number; region?: string } }> } }).item.effects);

// a director build: two shots of the red car, one of the sea
const actions = [add('r1', '/red.mp4', 0, 30, graded('cinematic-travel')), add('r2', '/red.mp4', 30, 60, { srcInFrame: 90, ...graded('cinematic-travel') }), add('s', '/sea.mp4', 90, 30, graded('cinematic-travel'))];
const notes = await keepLookColour(actions, state(), chroma);
assert.match(notes[0] ?? '', /2 shots.*50%/);
assert.ok(amounts(actions[0]!).slice(1).every((e) => e.mix?.amount === 0.5) && amounts(actions[1]!).slice(1).every((e) => e.mix?.amount === 0.5), 'both shots of the file');
assert.equal(amounts(actions[0]!)[1]!.mix?.region, 'land', 'the look keeps off the sky as before');
assert.equal(amounts(actions[0]!)[0]!.mix, undefined, 'a hand-added effect is left alone');
assert.ok(amounts(actions[2]!).every((e) => e.mix?.amount === undefined), 'the sea keeps the full look');
assert.equal(state().items.length, 0, 'only the actions change');

// a fix round builds the same shots: read from memory
const again = [add('r9', '/red.mp4', 0, 60, { srcInFrame: 90, ...graded('cinematic-travel') })];
await keepLookColour(again, state(), chroma);
assert.equal(calls, 2, 'measured, then measured again turned down; the second build reads neither');
assert.equal(amounts(again[0]!)[1]!.mix?.amount, 0.5);

// on purpose, no look, no reader, a failed render
const bleach = [add('b', '/red.mp4', 0, 60, graded('moody-bleach'))];
assert.deepEqual(await keepLookColour(bleach, state(), chroma), []);
assert.deepEqual(await keepLookColour([add('p', '/red.mp4', 0, 60)], state(), chroma), []);
assert.deepEqual(await keepLookColour([add('n', '/red.mp4', 0, 60, graded('neon-night'))], state(), chroma), [], 'a tint is not a loss');
assert.equal(calls, 2, 'nothing rendered for them');
const worse = [add('w', '/worse.mp4', 0, 60, graded('cinematic-travel'))];
assert.deepEqual(await keepLookColour(worse, state(), chroma), []);
assert.equal(amounts(worse[0]!)[1]!.mix?.amount, undefined, 'turning it down did not help: the look stays');
const other = () => [add('o', '/other.mp4', 0, 60, graded('soft-pastel'))];
assert.deepEqual(await keepLookColour(other(), state(), undefined), []);
const warn = console.warn; console.warn = () => {};
assert.deepEqual(await keepLookColour(other(), state(), async () => { throw new Error('no renderer'); }), []);
console.warn = warn;

// the look tool: still one undo step, with the note
h = historyReduce(h, { type: 'batch', label: 'clips', actions: [add('v1', '/red.mp4', 0, 60), add('v2', '/sea.mp4', 60, 60)] } as never);
const ctx: AgentContext = {
  commands: { batch: (list: AtomicAction[], label?: string) => { h = historyReduce(h, { type: 'batch', label, actions: list }); } } as never,
  getState: () => state(), getDoc: () => h.present, getCreativeMode: () => null, templates: [], audio: [], getProjectId: () => 'p',
};
const before = h.past.length;
const out = await execReelsTool('reels_apply_look', { look: 'cinematic-travel' }, ctx, { api: {} as never, frameChroma: async (s, f) => (await chroma({ ...s, items: s.items.map((i) => ({ ...i, effects: [{ id: 'x', assetId: 'x' } as never, ...i.effects!] })) }, f)) } as ReelsDeps) as { ok?: boolean; notes?: string[] };
assert.ok(out.ok && out.notes?.length === 1);
assert.equal(h.past.length, before + 1, 'one undo step');
const fx = (id: string) => state().items.find((i) => i.id === id)!.effects!;
assert.ok(fx('v1').every((e) => e.mix?.amount === 0.5) && fx('v2').every((e) => e.mix?.amount === undefined));
console.log('lookColour.verify ok');
