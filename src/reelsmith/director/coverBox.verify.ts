import assert from 'node:assert/strict';
import { containShare, coverBox, coverFactor } from './coverBox';

const canvas = { width: 1080, height: 1920 };
const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-4, `${what}: ${a} vs ${b}`);

/** Where the cropped layer lands on the canvas (fractions), as the renderer draws it: scale about the centre, then move. */
function shown(t: ReturnType<typeof coverBox>) {
  const S = t.scale!, c = t.crop ?? {};
  const at = (u: number, move: number) => 0.5 + (u - 0.5) * S + move / 100;
  return { x0: at(c.left ?? 0, t.x!), x1: at(1 - (c.right ?? 0), t.x!), y0: at(c.top ?? 0, t.y!), y1: at(1 - (c.bottom ?? 0), t.y!) };
}
/** The source rect (fractions) the box shows. */
function sourceShown(t: ReturnType<typeof coverBox>, src: { width: number; height: number }) {
  const pic = containShare(src, canvas), c = t.crop ?? {};
  const pl = (1 - pic.w) / 2, pt = (1 - pic.h) / 2;
  return { x0: ((c.left ?? 0) - pl) / pic.w, x1: (1 - (c.right ?? 0) - pl) / pic.w, y0: ((c.top ?? 0) - pt) / pic.h, y1: (1 - (c.bottom ?? 0) - pt) / pic.h };
}

// the top row of a 9:16 three-row split, a 3:4 group photo: the box is filled exactly, from inside the picture
const photo = { width: 3024, height: 4032 };
const row = { x: 0, y: 0, w: 1, h: 1 / 3 };
for (const [focus, want] of [[{ x: 0.2, y: 0.05, w: 0.6, h: 0.2 }, 'top'], [{ x: 0.2, y: 0.75, w: 0.6, h: 0.2 }, 'bottom'], [undefined, 'middle']] as const) {
  const t = coverBox(row, photo, canvas, focus);
  const s = shown(t);
  near(s.x0, 0, `${want} left`); near(s.x1, 1, `${want} right`); near(s.y0, 0, `${want} top`); near(s.y1, 1 / 3, `${want} bottom`);
  const src = sourceShown(t, photo);
  assert.ok(src.x0 >= -1e-6 && src.x1 <= 1 + 1e-6 && src.y0 >= -1e-6 && src.y1 <= 1 + 1e-6, `${want}: inside the picture`);
  near(src.x1 - src.x0, 1, `${want}: the whole width of the photo`);
  if (want === 'top') near(src.y0, 0, 'the heads at the top are kept');
  if (want === 'bottom') near(src.y1, 1, 'the bottom is kept');
  if (want === 'middle') near((src.y0 + src.y1) / 2, 0.5, 'no focus: the middle');
}

// a 4:3 landscape group photo in a row: the whole group (its full width) shows, cropped top and bottom
{
  const wide = { width: 4032, height: 3024 };
  const t = coverBox({ x: 0, y: 1 / 3, w: 1, h: 1 / 3 }, wide, canvas, { x: 0, y: 0.3, w: 1, h: 0.4 });
  const src = sourceShown(t, wide);
  near(src.x0, 0, 'left edge'); near(src.x1, 1, 'right edge');
  near(shown(t).y0, 1 / 3, 'the middle row');
}

// a corner window (a picture-in-picture inset) on the right of a landscape shot
{
  const wide = { width: 1920, height: 1080 };
  const box = { x: 0.6, y: 0.1, w: 0.36, h: 0.36 * (1080 / 1920) * (16 / 9) };
  const t = coverBox(box, wide, canvas, { x: 0.8, y: 0.3, w: 0.15, h: 0.4 });
  const s = shown(t);
  near(s.x0, box.x, 'inset left'); near(s.x1, box.x + box.w, 'inset right'); near(s.y0, box.y, 'inset top'); near(s.y1, box.y + box.h, 'inset bottom');
  assert.ok(sourceShown(t, wide).x1 > 0.9, 'round the person on the right');
}

// a picture of the canvas's shape needs no more scale
near(coverFactor({ width: 1080, height: 1920 }, canvas), 1, '9:16');
near(coverFactor({ width: 3024, height: 4032 }, canvas), (3024 / 4032) / (1080 / 1920), '3:4');
near(coverFactor({ width: 1920, height: 1080 }, canvas), (1920 / 1080) / (1080 / 1920), '16:9');
console.log('coverBox.verify: ok');
