import assert from 'node:assert/strict';
import { detailOf, focusOfFrames, FocusReader, SHARP_CLIP } from './frameFocus.ts';

const W = 240, H = 240;
/** checks with hard edges, at a given contrast */
const picture = (contrast: number) => Uint8Array.from({ length: W * H }, (_, i) => 128 + (((Math.floor((i % W) / 9) + Math.floor(i / W / 9)) % 2) * 2 - 1) * contrast);
const blur = (src: Uint8Array, r: number) => {
  let from = src;
  for (const step of [1, W]) {
    const to = new Uint8Array(from.length);
    for (let i = 0; i < from.length; i += 1) { let sum = 0, n = 0; for (let k = -r; k <= r; k += 1) { const v = from[i + k * step]; if (v !== undefined) { sum += v; n += 1; } } to[i] = Math.round(sum / n); }
    from = to;
  }
  return from;
};
const sharp = detailOf(picture(100), W, H);
assert.ok(sharp > SHARP_CLIP, `hard edges read ${sharp}`);
assert.ok(detailOf(blur(picture(100), 2), W, H) < sharp * 0.6);
assert.ok(detailOf(blur(blur(picture(100), 4), 4), W, H) < sharp * 0.4);
// a dim picture as sharp as a bright one is nearly as sharp
assert.ok(detailOf(picture(25), W, H) > sharp * 0.9);
assert.equal(detailOf(new Uint8Array(W * H).fill(90), W, H), 0);

// against the clip's own best; a clip soft throughout is not sharp for being alike
assert.deepEqual(focusOfFrames([]), []);
assert.deepEqual(focusOfFrames([1, 1, 0.5]).map((x) => Math.round(x * 100)), [100, 100, 50]);
assert.ok(focusOfFrames([0.3, 0.3, 0.3]).every((x) => x < 0.5));

// frames cut anywhere by the pipe
const frame = (p: Uint8Array) => Buffer.concat([Buffer.from(`P5\n${W} ${H}\n255\n`), p]);
const stream = Buffer.concat([frame(picture(100)), frame(blur(picture(100), 4)), frame(picture(60))]);
const want = [picture(100), blur(picture(100), 4), picture(60)].map((p) => detailOf(p, W, H));
for (const cut of [7, 1000, 57_611, stream.length]) {
  const got: number[] = [], reader = new FocusReader(got);
  for (let i = 0; i < stream.length; i += cut) reader.push(stream.subarray(i, i + cut));
  assert.deepEqual(got, want, `pieces of ${cut}`);
}
console.log('frameFocus.verify: ok');
