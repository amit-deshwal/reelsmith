// RS-1304: a picture that fills a box of the frame (a split tile, a picture-in-picture inset), cropped round its subject.
// Director reels are drawn on a contain-fit canvas (the layer is the canvas, the picture contain-fitted and centred in
// it; see runRecipe), so a box is filled by scaling the layer until the picture covers the box and cropping the layer
// to the box. Until 2026-12-12 the canvas was cover-fit and tiles used placeInSlot's centre crop of that cover: a 3:4
// group photo in a row of a 9:16 split showed its middle third (heads cut off), a 4:3 one its middle 40% (half the group
// gone), and every full-frame photo was zoomed twice (cover, then the fill transform made for contain: 1.33x too far on
// a 3:4 phone photo, 3.2x on a 16:9 one, "the sunrise photo enlarged 11x"; Ghoradeshwar runs, 2026-12-10).
import type { ClipTransform } from '../../editor/clipTypes';
import type { FocusRect } from '../cropFocus';

type Canvas = { width: number; height: number };
/** a region of the canvas, as fractions */
export interface Box { x: number; y: number; w: number; h: number }

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The share of the canvas the contain-fitted picture spans on each axis. */
export function containShare(src: { width?: number; height?: number }, canvas: Canvas): { w: number; h: number } {
  const w = src.width ?? 0, h = src.height ?? 0;
  if (!(w > 0 && h > 0)) return { w: 1, h: 1 };
  const fit = Math.min(canvas.width / w, canvas.height / h);
  return { w: (w * fit) / canvas.width, h: (h * fit) / canvas.height };
}

/**
 * The transform that fills `box` with the picture (no bars, no stretch), its subject (`focus`, source fractions) as
 * near the box's middle as the picture allows. `zoom` (>= 1) takes in less around the subject. The layer is scaled
 * about the canvas centre, cropped (layer fractions) to the box, then moved so the box lands where it should.
 */
export function coverBox(box: Box, src: { width?: number; height?: number }, canvas: Canvas, focus?: FocusRect | null, zoom = 1): ClipTransform {
  const pic = containShare(src, canvas);
  // the picture inside the layer, in layer fractions
  const pl = (1 - pic.w) / 2, pt = (1 - pic.h) / 2;
  const S = Math.max(box.w / pic.w, box.h / pic.h) * Math.max(1, zoom);
  // the window (layer fractions) the box shows: its size, then its place round the focus, kept inside the picture
  const ww = box.w / S, wh = box.h / S;
  const fx = focus ? clamp(focus.x + focus.w / 2, 0, 1) : 0.5, fy = focus ? clamp(focus.y + focus.h / 2, 0, 1) : 0.5;
  const left = clamp(pl + fx * pic.w - ww / 2, pl, pl + pic.w - ww);
  const top = clamp(pt + fy * pic.h - wh / 2, pt, pt + pic.h - wh);
  // where the window's middle lands after the scale about the centre, and the move that puts it on the box's middle
  const cx = 0.5 + (left + ww / 2 - 0.5) * S, cy = 0.5 + (top + wh / 2 - 0.5) * S;
  const tx = box.x + box.w / 2 - cx, ty = box.y + box.h / 2 - cy;
  const crop = { left: r6(Math.max(0, left)), top: r6(Math.max(0, top)), right: r6(Math.max(0, 1 - left - ww)), bottom: r6(Math.max(0, 1 - top - wh)) };
  return {
    scale: r6(S), scaleX: undefined, scaleY: undefined, x: r6(tx * 100), y: r6(ty * 100), rotation: 0,
    crop: crop.left || crop.top || crop.right || crop.bottom ? crop : undefined,
  };
}

/** How much more a layer is scaled so the picture covers the whole canvas (1 for a picture of the canvas's shape). */
export function coverFactor(src: { width?: number; height?: number }, canvas: Canvas): number {
  const pic = containShare(src, canvas);
  return Math.max(1 / pic.w, 1 / pic.h);
}
