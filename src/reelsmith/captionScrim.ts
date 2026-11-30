// RS-1288: does a caption page need a scrim? White words with an outline read well on a plain wall or a dark street;
// over a bright sky, white sand or a busy crowd they do not. A scrim on every page dims the picture for nothing, so
// each page's picture is measured where its words sit: how bright it is (white text needs a dark behind it) and how
// busy (edges and texture under thin letters). Pure functions over RGBA pixels, shared by the app and the tests.

export interface Pixels { width: number; height: number; data: ArrayLike<number> }
export interface FracRect { x: number; y: number; w: number; h: number }

export interface PictureStats {
  /** mean luma 0..1 */
  luma: number;
  /** share of the area brighter than BRIGHT_LUMA */
  bright: number;
  /** mean luma step between neighbouring samples on a grid ~GRID wide: 0 a flat wall, ~0.1 leaves or a crowd */
  texture: number;
}

const GRID = 96;
const BRIGHT_LUMA = 0.72;

/**
 * Thresholds, from 52 frames of the Goa clips (the caption band of each, 360 px wide): bright sky, sea and sand read
 * bright 0.3-0.8; grass, rocks, palms and crowds in daylight texture 0.07-0.18; club and night shots, tables and walls
 * texture 0.003-0.047. Texture over a darker picture (luma under SCRIM_MID_LUMA) is let off more: white words with an
 * outline still read on it.
 */
export const SCRIM_BRIGHT = 0.3;
export const SCRIM_LUMA = 0.62;
export const SCRIM_TEXTURE = 0.07;
export const SCRIM_MID_TEXTURE = 0.05;
export const SCRIM_MID_LUMA = 0.45;

const lumaAt = (p: Pixels, x: number, y: number): number => {
  const k = (Math.min(p.height - 1, Math.max(0, y)) * p.width + Math.min(p.width - 1, Math.max(0, x))) * 4;
  return (0.2126 * p.data[k]! + 0.7152 * p.data[k + 1]! + 0.0722 * p.data[k + 2]!) / 255;
};

/** Brightness and busyness of a region of the picture (fractions of it); null when the region is off the picture. */
export function pictureStats(p: Pixels, r: FracRect): PictureStats | null {
  const x0 = Math.max(0, r.x), y0 = Math.max(0, r.y), x1 = Math.min(1, r.x + r.w), y1 = Math.min(1, r.y + r.h);
  if (x1 - x0 < 0.01 || y1 - y0 < 0.005) return null;
  const pxW = (x1 - x0) * p.width, pxH = (y1 - y0) * p.height;
  const step = Math.max(1, pxW / GRID);
  const cols = Math.max(2, Math.floor(pxW / step)), rows = Math.max(2, Math.floor(pxH / step));
  let sum = 0, bright = 0, diff = 0, diffs = 0;
  const grid: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const l = lumaAt(p, Math.round(x0 * p.width + (i + 0.5) * step), Math.round(y0 * p.height + (j + 0.5) * step));
      grid.push(l); sum += l; if (l > BRIGHT_LUMA) bright++;
      if (i > 0) { diff += Math.abs(l - grid[grid.length - 2]!); diffs++; }
      if (j > 0) { diff += Math.abs(l - grid[grid.length - 1 - cols]!); diffs++; }
    }
  }
  const n = cols * rows;
  return { luma: sum / n, bright: bright / n, texture: diffs ? diff / diffs : 0 };
}

/** Whether white caption words over this picture need the scrim. */
export function needsScrim(s: PictureStats | null): boolean {
  if (!s) return false;
  return s.bright > SCRIM_BRIGHT || s.luma > SCRIM_LUMA || s.texture > SCRIM_TEXTURE || (s.texture > SCRIM_MID_TEXTURE && s.luma > SCRIM_MID_LUMA);
}
