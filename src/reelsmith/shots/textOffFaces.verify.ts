import assert from 'node:assert/strict';
import type { AtomicAction } from '../../editor/reducerActions';
import { textStyleById } from '../director/moves';
import { textOffFaces } from './textOffFaces';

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
console.log('textOffFaces: ok');
