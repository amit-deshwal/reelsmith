import assert from 'node:assert/strict';
import type { AtomicAction } from '../../editor/reducerActions';
import { textStyleById } from '../director/moves';
import { lintSafeZone, textBox } from '../safeZone';
import { textOffFaces, wordsInSafeArea } from './textOffFaces';
import { wordItems } from './wordItems';

const canvas = { width: 1080, height: 1920 }, fps = 30;
const build = (shiftY: number) => {
  const actions: AtomicAction[] = [{ type: 'add', startFrame: 0, item: { id: 'v', track: 'V2', kind: 'video', src: '/m/a', sourceAssetId: 'a', width: 1080, height: 1920, durationInFrames: 60, transform: { x: 0, y: 0 },
    keyframes: { x: [{ frame: 0, value: 0 }], y: [{ frame: 0, value: shiftY }], scaleX: [{ frame: 0, value: 1.6 }], scaleY: [{ frame: 0, value: 1.6 }] } } } as never];
  const lines = new Set<string>();
  textStyleById('big-title')!.build({ W: 1080, H: 1920, fps, start: 0, end: 60, beats: 4, text: '3:28 AM', params: {}, seed: 1, beatFrame: (b) => b * 15, id: (...p) => p.join('-'), lane: () => 'T1', emit: (a) => { actions.push(a); if (a.type === 'add') lines.add(a.item.id); }, warn: () => undefined });
  return { actions, lines };
};
const yOf = (a: AtomicAction[]) => (a.at(-1) as any).item.transform?.y ?? 0;
const face = async () => [{ x: 0.4, y: 0.44, w: 0.2, h: 0.12 }] as never;
const assets = [{ id: 'a', src: '/m/a', kind: 'video', width: 1080, height: 1920 }];

const on = build(0), was = yOf(on.actions);
await textOffFaces(on.actions, on.lines, assets, canvas, fps, face);
assert.notEqual(yOf(on.actions), was, 'the title leaves the face in the middle of the frame');
assert.equal((on.actions[0] as any).item.keyframes.scaleY[0].value, 1.6, 'the shot itself is untouched');
const off = build(-28), before = yOf(off.actions);
await textOffFaces(off.actions, off.lines, assets, canvas, fps, face);
assert.equal(yOf(off.actions), before, 'the keyframes put the face elsewhere, so the title stays');
const kept = build(0), stay = yOf(kept.actions);
await textOffFaces(kept.actions, new Set(), assets, canvas, fps, face);
assert.equal(yOf(kept.actions), stay, 'words that go behind a thing are not moved');

// a shot plan's own words: measured as drawn, moved whole by their keyframes
const say = (w: object, extra: object = {}) => {
  const words = { text: 'chill trip', beat: 0, beats: 4, ...w } as any, pieces = words.text.split('|');
  const items = wordItems({ index: 0, start: 0, end: 60, hits: pieces.map((_: string, k: number) => k * 10), pieces, words }, { f: { W: 1080, H: 1920 }, fps, frame: (b) => b * 15, id: (...p) => p.join('-'), lane: () => 'T5' }) as any[];
  return { items, actions: [{ ...build(0).actions[0]!, ...extra }, ...items] as AtomicAction[], lines: new Set<string>(items.map((a) => a.item.id)) };
};
const box = (a: any) => { const b = textBox(a.item, canvas); return { top: b.y / 1920, bottom: (b.y + b.h) / 1920, w: b.w / 1080 }; };
const at = (y0: number, h: number) => async () => [{ x: 0.42, y: y0, w: 0.16, h, face: { x: 0.42, y: y0, w: 0.16, h } }] as never;
// (the shot is zoomed 1.6 about its middle)
const small = say({ look: 'small', at: [0.5, 0.72] });
assert.ok(box(small.items[0]).top > 0.68 && box(small.items[0]).bottom < 0.76 && box(small.items[0]).w < 0.6, 'the box is where the letters are');
const clearKeys = JSON.stringify(small.items[0].item.keyframes.y);
await textOffFaces(small.actions, small.lines, assets, canvas, fps, at(0.45, 0.06));
assert.equal(JSON.stringify(small.items[0].item.keyframes.y), clearKeys, 'a face it is clear of leaves it alone');
const on2 = say({ text: 'NO |SLEEP', at: [0.5, 0.5], size: 0.5, sub: { text: '4:24 am' } }), gaps = on2.items.map((a) => box(a).top - box(on2.items[0]).top);
const said = await textOffFaces(on2.actions, on2.lines, assets, canvas, fps, at(0.46, 0.08));
const face2: [number, number] = [0.5 + (0.46 - 0.5) * 1.6, 0.5 + (0.54 - 0.5) * 1.6];
for (const a of on2.items) assert.ok(box(a).bottom <= face2[0] || box(a).top >= face2[1], `${a.item.id} is off the face`);
on2.items.forEach((a, k) => assert.ok(Math.abs(box(a).top - box(on2.items[0]).top - gaps[k]!) < 1e-3 || said.join().includes('smaller'), 'the line keeps its shape'));
assert.match(said.join(), /moved to y/);
const full = say({ text: 'NO SLEEP', at: [0.5, 0.5] });
assert.match((await textOffFaces(full.actions, full.lines, assets, canvas, fps, at(0.1, 0.8))).join(), /covers a head/);

// a shot that punches in late: the face is clear of the line at first and under it at the end
{
  const line = say({ text: 'NO SLEEP', look: 'white', size: 0.5, at: [0.5, 0.3] }), v = line.actions[0] as any;
  const zoom = [{ frame: 0, value: 1 }, { frame: 44, value: 1 }, { frame: 46, value: 2.4 }];
  v.item = { ...v.item, keyframes: { ...v.item.keyframes, scaleX: zoom, scaleY: zoom } };
  const top = (k: number) => 0.5 + (0.42 - 0.5) * k, bottom = (k: number) => 0.5 + (0.5 - 0.5) * k, was = box(line.items[0]);
  assert.ok(was.bottom < top(1) && was.bottom > top(2.4), 'only the close framing reaches the line');
  await textOffFaces(line.actions, line.lines, assets, canvas, fps, at(0.42, 0.08));
  const now = box(line.items[0]);
  assert.ok(now.bottom <= top(2.4) + 1e-6 || now.top >= bottom(1), `off the face in both framings: ${now.top}-${now.bottom}`);
}

// under Instagram's caption: just inside, as wide as it was; the lint agrees
const low = say({ text: 'THE BOYS', at: [0.5, 0.8] }), wide = box(low.items[0]).w;
const lint = () => lintSafeZone(low.items.map((a) => ({ ...a.item, startFrame: 0 })), canvas);
assert.equal(lint().length, 1); assert.match(lint()[0]!.message, /"THE BOYS".*\(bottom\)/);
wordsInSafeArea(low.actions, low.lines, canvas);
assert.deepEqual(lint(), []); assert.equal(box(low.items[0]).w, wide);
const split = say({ text: 'THE| BOYS', at: [0.5, 0.95], sub: { text: 'again' } });
assert.equal(lintSafeZone(split.items.map((a) => ({ ...a.item, startFrame: 0 })), canvas).length, 1, 'one line, one warning');

// white words on a white wall get an outline; two lines at one place part
const wall = async () => ({ people: [], hands: [], pixels: { width: 8, height: 8, data: new Uint8ClampedArray(256).fill(255) } });
const two = say({ text: 'hello there', look: 'white', size: 0.5, at: [0.5, 0.5] }), other = say({ text: 'who is this', look: 'small', at: [0.5, 0.5] });
other.items.forEach((a) => { a.item.id += 'b'; a.item.props = { ...a.item.props, rsLine: 'words-2', rsWords: 2 }; });
const both = [...two.actions, ...other.items], every = new Set([...two.lines, ...other.items.map((a) => a.item.id as string)]);
await textOffFaces(both, every, assets, canvas, fps, async () => [], wall as never);
assert.ok(two.items[0].item.props.strokeWidth > 0);
assert.ok(box(two.items[0]).bottom <= box(other.items[0]).top || box(two.items[0]).top >= box(other.items[0]).bottom);
console.log('textOffFaces: ok');
