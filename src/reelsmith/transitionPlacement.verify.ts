import assert from 'node:assert/strict';
import { placeLikeClip } from './transitionPlacement';

/** A canvas that only keeps its matrix, and the crop as the corners it clips to. */
function fake(W: number, H: number) {
  let m = [1, 0, 0, 1, 0, 0];
  const mul = (n: number[]) => { const [a, b, c, d, e, f] = m as [number, number, number, number, number, number], [g, h, i, j, k, l] = n as [number, number, number, number, number, number]; m = [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f]; };
  const at = (x: number, y: number) => [m[0]! * x + m[2]! * y + m[4]!, m[1]! * x + m[3]! * y + m[5]!].map((v) => Math.round(v * 100) / 100);
  const clips: number[][] = [];
  return {
    at, clips,
    ctx: {
      canvas: { width: W, height: H } as HTMLCanvasElement, translate: (x: number, y: number) => mul([1, 0, 0, 1, x, y]), scale: (x: number, y: number) => mul([x, 0, 0, y, 0, 0]),
      rotate: (r: number) => mul([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]), beginPath() {}, clip() {},
      rect: (x: number, y: number, w: number, h: number) => { clips.push([...at(x, y), ...at(x + w, y + h)]); },
    } as never,
  };
}
const placed = (item: Record<string, unknown>, frame = 0) => { const f = fake(1080, 1920); placeLikeClip(f.ctx, { durationInFrames: 30, ...item } as never, frame); return f; };

// nothing set: the picture as it was
assert.deepEqual(placed({}).at(100, 200), [100, 200]);
// a 3:4 clip (1080x1440, bars 240 px high) with the director's fill: its top edge is above the frame, no bar
const fill = placed({ transform: { scale: 4 / 3, x: 5, y: 0 } });
assert.deepEqual(fill.at(540, 240), [594, 0]);
assert.deepEqual(fill.at(540, 1680), [594, 1920]);
// keyframes win over the transform, and are read at the clip's frame
const push = { transform: { scale: 1 }, keyframes: { scale: [{ frame: 0, value: 1 }, { frame: 30, value: 1.2 }] } };
assert.deepEqual(placed(push, 0).at(0, 0), [0, 0]);
assert.ok(placed(push, 30).at(0, 0)[0]! < -100);
// crop is a share of the layer, scaled with it; rotation is about the middle
assert.deepEqual(placed({ transform: { scale: 0.5, crop: { left: 0.1, right: 0.1, top: 0.25, bottom: 0.25 } } }).clips, [[324, 720, 756, 1200]]);
assert.deepEqual(placed({ transform: { rotation: 90 } }).at(540, 0), [1500, 960]);
// the zoom effect keeps its focal point still, inside the transform
const zoom = placed({ zoom: { shape: 'instant', magnification: 2, focalPointX: 0.25, focalPointY: 0.5 } }, 10);
assert.deepEqual(zoom.at(270, 960), [270, 960]);
assert.deepEqual(zoom.at(280, 960), [290, 960]);
console.log('transitionPlacement.verify: ok');
