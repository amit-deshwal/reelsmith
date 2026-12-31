import assert from 'node:assert/strict';
import type { ObjectBox } from '../../../shared/reelsmith/objectTrack';
import { boxOnCanvas, coverRect, coverScale, fillScale, inFrame, keepCovered, meet, pictureOn, poseFor, poseKeyframes, thin, towards, type Pose, type Picture } from './pose';

const f = { W: 1080, H: 1920 };
const near = (a: number, b: number, tol = 0.5) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`);
const covers = (p: Picture, q: Pose) => { near(Math.max(0, f.W / 2 - (p.w * q.s) / 2 + Math.abs(q.x)), 0); near(Math.max(0, f.H / 2 - (p.h * q.s) / 2 + Math.abs(q.y)), 0); };
const tall = pictureOn(f, 1080, 1920), wide = pictureOn(f, 1920, 1080), flipped = pictureOn(f, 1920, 1080, true);
near(coverScale(f, tall), 1, 1e-9); near(coverScale(f, wide), 1920 / 607.5, 1e-6);

const sign: ObjectBox = [0.33, 0.24, 0.48, 0.36], mirror: ObjectBox = [0.06, 0.16, 0.72, 0.41];
for (const [pa, pb] of [[tall, tall], [tall, wide], [flipped, tall]] as const) {
  const m = meet(f, pa, sign, pb, mirror), a = boxOnCanvas(f, pa, m.a, sign), b = boxOnCanvas(f, pb, m.b, mirror);
  near(a.x + a.w / 2, b.x + b.w / 2); near(a.y + a.h / 2, b.y + b.h / 2);
  near(Math.sqrt(a.w * a.h), Math.sqrt(b.w * b.h), 1);
  covers(pa, m.a); covers(pb, m.b);
  assert.ok(m.cx >= 0 && m.cx <= f.W && m.cy >= 0 && m.cy <= f.H, 'they meet where it can be seen');
}
// things in opposite corners still leave no black edge
{ const m = meet(f, tall, [0, 0, 0.1, 0.1], tall, [0.9, 0.9, 0.1, 0.1]); covers(tall, m.a); covers(tall, m.b); }
// a mirrored picture mirrors where its box lands
near(boxOnCanvas(f, flipped, { s: 1, x: 0, y: 0 }, [0, 0, 0.2, 0.2]).x + boxOnCanvas(f, wide, { s: 1, x: 0, y: 0 }, [0, 0, 0.2, 0.2]).x + 0.2 * wide.w, f.W);

const own = keepCovered(f, tall, { s: 1.1, x: 900, y: 0 }); covers(tall, own);
assert.deepEqual(towards(f, tall, own, sign, { s: 3, cx: 540, cy: 960 }, 0).s, own.s);
const held = boxOnCanvas(f, tall, towards(f, tall, own, sign, { s: 3, cx: 540, cy: 960 }, 1), sign); near(held.x + held.w / 2, 540); near(held.y + held.h / 2, 960);

// a thing filling the frame does: its solid middle is larger than the canvas
const r = boxOnCanvas(f, tall, poseFor(f, tall, sign, fillScale(f, tall, sign, 0.8), 540, 960), sign);
assert.ok(r.w * 0.68 >= f.W - 1 && r.h * 0.68 >= f.H - 1);
// the picture inside covers the hole
const hole = inFrame(f, { x: 300, y: 1000, w: 260, h: 150 }), q = coverRect(f, tall, own, hole);
assert.ok(f.W / 2 + q.x - (tall.w * q.s) / 2 <= hole.x + 0.5 && f.W / 2 + q.x + (tall.w * q.s) / 2 >= hole.x + hole.w - 0.5);
assert.ok(f.H / 2 + q.y - (tall.h * q.s) / 2 <= hole.y + 0.5 && f.H / 2 + q.y + (tall.h * q.s) / 2 >= hole.y + hole.h - 0.5);

// a picture with baked-in bars: every pose keeps the bars out, whatever the join asks for
{
  const barred = pictureOn(f, 1080, 1920, false, [0, 0.25, 1, 0.5]), inside = (q: Pose) => { const b = boxOnCanvas(f, barred, q, [0, 0.25, 1, 0.5]); assert.ok(b.x <= 0.5 && b.y <= 0.5 && b.x + b.w >= f.W - 0.5 && b.y + b.h >= f.H - 0.5, JSON.stringify(b)); };
  near(coverScale(f, barred), 2, 1e-9);
  inside(keepCovered(f, barred, { s: 1, x: 500, y: -900 })); inside(meet(f, barred, [0.4, 0.3, 0.2, 0.1], tall, mirror).a); inside(coverRect(f, barred, { s: 2.4, x: 100, y: 80 }, { x: 0, y: 0, w: f.W, h: f.H }));
}

assert.equal(thin(Array.from({ length: 60 }, (_, i) => i * 2), 0.01).length, 2, 'a straight line needs its ends');
const curve = Array.from({ length: 40 }, (_, i) => Math.sin(i / 6)), keys = thin(curve, 0.01);
assert.ok(keys.length < 30);
curve.forEach((v, i) => { const k = keys.findIndex((x) => x.frame >= i), b = keys[k]!, a = keys[Math.max(0, k - 1)]!; const at = b.frame === a.frame ? b.value : a.value + ((b.value - a.value) * (i - a.frame)) / (b.frame - a.frame); near(at, v, 0.0102); });
assert.ok(poseKeyframes(f, [{ s: 2, x: 0, y: 0 }], true).scaleX[0]!.value === -2);
console.log('pose: ok');
