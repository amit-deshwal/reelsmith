// RS-1277: which items a circle drawn on the Player covers. Everything is in composition pixels.
// Director titles are full-canvas text items, so a box per item would put every title under every circle;
// the Player measures what is really drawn (the text's glyphs) and this file ranks those boxes against the circle.

export interface Ellipse { cx: number; cy: number; rx: number; ry: number }
export interface Box { x: number; y: number; width: number; height: number }

export interface DrawnItem {
  id: string;
  kind: string;
  /** what is drawn, in composition pixels */
  box: Box;
  /** paint order, higher is on top */
  z: number;
}

export interface PointedItem {
  id: string;
  kind: string;
  /** share of the item's drawn box inside the circle (0..1) */
  inside: number;
  /** share of the circle the item covers (0..1) */
  covers: number;
  box: Box;
}

/** A drag from a to b (view pixels) as the ellipse inscribed in its box, in composition pixels; null if under 8 px a side. */
export function ellipseFromDrag(
  a: { x: number; y: number },
  b: { x: number; y: number },
  view: { width: number; height: number },
  comp: { width: number; height: number },
): Ellipse | null {
  if (view.width <= 0 || view.height <= 0) return null;
  const sx = comp.width / view.width;
  const sy = comp.height / view.height;
  const clampX = (v: number) => Math.min(Math.max(v, 0), view.width);
  const clampY = (v: number) => Math.min(Math.max(v, 0), view.height);
  const x0 = clampX(Math.min(a.x, b.x)) * sx;
  const x1 = clampX(Math.max(a.x, b.x)) * sx;
  const y0 = clampY(Math.min(a.y, b.y)) * sy;
  const y1 = clampY(Math.max(a.y, b.y)) * sy;
  if (x1 - x0 < 8 || y1 - y0 < 8) return null;
  return { cx: Math.round((x0 + x1) / 2), cy: Math.round((y0 + y1) / 2), rx: Math.round((x1 - x0) / 2), ry: Math.round((y1 - y0) / 2) };
}

export const ellipseBox = (e: Ellipse): Box => ({ x: e.cx - e.rx, y: e.cy - e.ry, width: e.rx * 2, height: e.ry * 2 });

const inEllipse = (e: Ellipse, x: number, y: number) => ((x - e.cx) / e.rx) ** 2 + ((y - e.cy) / e.ry) ** 2 <= 1;

/** Share of the box inside the ellipse and share of the ellipse inside the box, by a 24x24 sample grid on each. */
export function overlap(e: Ellipse, box: Box): { inside: number; covers: number } {
  if (box.width <= 0 || box.height <= 0 || e.rx <= 0 || e.ry <= 0) return { inside: 0, covers: 0 };
  const N = 24;
  let inside = 0;
  for (let i = 0; i < N; i += 1) {
    for (let j = 0; j < N; j += 1) {
      if (inEllipse(e, box.x + ((i + 0.5) / N) * box.width, box.y + ((j + 0.5) / N) * box.height)) inside += 1;
    }
  }
  let covers = 0;
  let total = 0;
  const eb = ellipseBox(e);
  for (let i = 0; i < N; i += 1) {
    for (let j = 0; j < N; j += 1) {
      const x = eb.x + ((i + 0.5) / N) * eb.width;
      const y = eb.y + ((j + 0.5) / N) * eb.height;
      if (!inEllipse(e, x, y)) continue;
      total += 1;
      if (x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height) covers += 1;
    }
  }
  return { inside: inside / (N * N), covers: total ? covers / total : 0 };
}

/**
 * The items under the circle, the one the user means first: the item with the largest share of itself inside the circle
 * (a circled title is mostly inside it, the clip behind it is mostly outside), on top when two are level.
 */
export function rankPointed(items: readonly DrawnItem[], e: Ellipse): PointedItem[] {
  const hits = items.flatMap((item) => {
    const o = overlap(e, item.box);
    return o.inside > 0 || o.covers > 0 ? [{ item, ...o }] : [];
  });
  hits.sort((a, b) => (Math.abs(b.inside - a.inside) > 0.05 ? b.inside - a.inside : b.item.z - a.item.z));
  return hits.map(({ item, inside, covers }) => ({
    id: item.id, kind: item.kind, inside: Math.round(inside * 100) / 100, covers: Math.round(covers * 100) / 100, box: item.box,
  }));
}

/** Union of rectangles; null for none. */
export function unionBox(boxes: readonly Box[]): Box | null {
  const real = boxes.filter((b) => b.width > 0.5 && b.height > 0.5);
  if (!real.length) return null;
  const x0 = Math.min(...real.map((b) => b.x));
  const y0 = Math.min(...real.map((b) => b.y));
  const x1 = Math.max(...real.map((b) => b.x + b.width));
  const y1 = Math.max(...real.map((b) => b.y + b.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
