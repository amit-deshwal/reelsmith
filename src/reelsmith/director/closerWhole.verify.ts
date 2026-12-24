import assert from 'node:assert/strict';
import { withCropFocus } from '../runRecipe';
import type { FoundPerson } from './aimMarkers';
import { closeInOnPeople, closerFit } from './closerWhole';

const canvas = { width: 1080, height: 1920 };
const people = (...spans: Array<[number, number]>): FoundPerson[] => spans.map(([a, b]) => ({ x: a, y: 0.3, w: b - a, h: 0.5, score: 0.9, face: { x: (a + b) / 2 - 0.02, y: 0.3, w: 0.04, h: 0.06 } }));
const add = (id: string, extra: object = {}, startFrame = 0): any => ({ type: 'add', startFrame, item: { id, track: 'V2', kind: 'image', name: `${id}.jpg`, src: `/${id}.jpg`, sourceAssetId: id, width: 1600, height: 1200, durationInFrames: 60, backgroundFill: true, props: { rsSection: '3-cut', rsFit: 'blur', rsFillBase: true }, ...extra } });

// where a picture's edges and a point of it land across the frame (0..1)
const across = (item: any, x: number, scale: number) => 0.5 + (item.transform?.x ?? 0) / 100 + (x - 0.5) * scale;
{
  const a = add('group');
  assert.equal(await closeInOnPeople([a], [], canvas, 30, async () => people([0.3, 0.45], [0.6, 0.8])), 1);
  const s = a.item.transform.scale;
  assert.ok(s > 1.7 && s < 1.8, `scale ${s}`);
  assert.ok(across(a.item, 0.3, s) >= 0 && across(a.item, 0.8, s) <= 1, 'nobody is cut off');
  assert.ok(across(a.item, 0, s) <= 0 && across(a.item, 1, s) >= 1, 'no picture edge shows');
}
{ // people at one side: the picture's own edge stays at the frame's
  const a = add('side');
  await closeInOnPeople([a], [], canvas, 30, async () => people([0, 0.5]));
  assert.ok(Math.abs(across(a.item, 0, a.item.transform.scale)) < 0.01);
}
{ // left whole: a group from edge to edge, nobody found, a finder that fails, a clip that fills the frame
  for (const find of [async () => people([0.02, 0.2], [0.8, 0.98]), async () => [], async () => { throw new Error('x'); }]) {
    const a = add('wide');
    assert.equal(await closeInOnPeople([a], [], canvas, 30, find), 0);
    assert.equal(a.item.transform, undefined);
  }
  const filled = add('filled', { backgroundFill: undefined });
  assert.equal(await closeInOnPeople([filled], [], canvas, 30, async () => people([0.4, 0.6])), 0);
}
{ // a zoom keeps its shape and nobody leaves at its largest; the cut-out in front grows with the picture, once
  const zoom = { keyframes: { scale: [{ frame: 0, value: 1.1 }, { frame: 59, value: 1 }] } };
  const base = add('p', zoom), front = add('p', { name: 'p.jpg (3D front)', backgroundFill: undefined, props: { rsSection: '3-cut', rsFront: true }, keyframes: { scale: [{ frame: 0, value: 1 }, { frame: 59, value: 1.2 }] } });
  await closeInOnPeople([base, front], [], canvas, 30, async () => people([0.3, 0.7]));
  const [b, f] = [base, front].map((a) => a.item.keyframes.scale.map((k: any) => k.value));
  assert.ok(Math.abs(b[0] / b[1] - 1.1) < 1e-6 && Math.abs(f[0] - b[1]) < 1e-6, JSON.stringify([b, f]));
  assert.ok(across(front.item, 0.3, f[1]) >= 0 && across(front.item, 0.7, f[1]) <= 1);
  assert.equal(base.item.transform.x, front.item.transform.x);
}
{ // the pieces of a ramp (one a slowed copy without its asset) are enlarged alike, for everybody in any of them
  const one = add('ramp', { kind: 'video' }), two = add('ramp', { kind: 'video', src: '/ramp.slow.mp4', sourceAssetId: undefined }, 60);
  await closeInOnPeople([one, two], [], canvas, 30, async (s) => (s.src.includes('slow') ? people([0.2, 0.3]) : people([0.5, 0.7])));
  assert.deepEqual(one.item.transform, two.item.transform);
  assert.ok(across(one.item, 0.2, one.item.transform.scale) >= 0 && across(one.item, 0.7, one.item.transform.scale) <= 1);
}
// a small clip is not enlarged past what stays sharp, and never past filling the frame
assert.ok(closerFit({ width: 1024, height: 576 }, canvas, [0.45, 0.55])!.scale * (1080 / 1024) <= 2.001);
assert.ok(closerFit({ width: 4000, height: 3000 }, canvas, [0.45, 0.55])!.scale <= (1920 / 1080) * (4 / 3) + 0.001);
assert.equal(closerFit({ width: 1080, height: 1920 }, canvas, [0.4, 0.6]), null);

// the person cut out in front of a photo-3d picture has no blurred copy: drawn over the photo, it hid all but the people
{
  const clip: any = { assetId: 'p', name: 'p.jpg', src: '/p.jpg', kind: 'image', width: 1600, height: 1200, durationInFrames: 300, score: 1 };
  const mk = (id: string, props: object): any => ({ type: 'add', startFrame: 0, item: { id, track: 'V2', kind: 'image', src: '/p.jpg', sourceAssetId: 'p', durationInFrames: 60, props: { rsFit: 'blur', ...props } } });
  const [photo, person] = withCropFocus([mk('a', {}), mk('b', { rsFront: true })], [clip], canvas, 'auto') as any[];
  assert.equal(photo.item.backgroundFill, true);
  assert.equal(person.item.backgroundFill, undefined);
  assert.equal(person.item.transform, undefined, 'and stays where the photo is');
}
console.log('closerWhole.verify ok');
