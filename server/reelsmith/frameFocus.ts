// How sharp a frame is, at a size where blur shows. `sharpness` is read on a 64x64 thumbnail, where a frame blurred past
// use still scores 1.00 (four Goa frames, 2026-12-31). Here the frame is 480 px on its short side, and the fine detail of
// its strongest-edged tiles is held against those edges, so a dim or plain picture is not called soft for having little in it.
//
// Measured on 104 frames of the 26 Goa clips, as filmed and blurred (gaussian, sigma at 1080 px): as filmed, the middle
// 80% read 0.56-1.20; sigma 2, 0.34-0.60; sigma 4, 0.24-0.39; sigma 8, 0.18-0.25. A picture smeared one way (a whip pan)
// keeps its edges the other way and is not caught by this; the motion curve tells those (stillShots.ts PAN_LOST).

const TILE = 24;
/** Share of the tiles, strongest edges first, that decide. */
const TOP = 0.1;
/** Keeps a flat tile's noise from reading as detail. */
const NOISE = 8;
/** What a sharp clip reaches at least: a clip soft from end to end is held to this, not to its own soft best. */
export const SHARP_CLIP = 0.7;

/** Fine detail against edges in the frame's strongest tiles: about 0.2 blurred away, 0.8 sharp. */
export function detailOf(gray: Uint8Array, w: number, h: number): number {
  const tiles: Array<[edge: number, detail: number]> = [];
  for (let y = 1; y + TILE < h; y += TILE) {
    for (let x = 1; x + TILE < w; x += TILE) {
      let sum = 0, sq = 0, edge = 0;
      for (let j = y; j < y + TILE; j += 1) {
        for (let k = j * w + x; k < j * w + x + TILE; k += 1) {
          const lap = 4 * gray[k]! - gray[k - 1]! - gray[k + 1]! - gray[k - w]! - gray[k + w]!;
          const gx = gray[k + 1]! - gray[k - 1]!, gy = gray[k + w]! - gray[k - w]!;
          sum += lap; sq += lap * lap; edge += gx * gx + gy * gy;
        }
      }
      const n = TILE * TILE;
      tiles.push([edge / n, sq / n - (sum / n) ** 2]);
    }
  }
  if (!tiles.length) return 0;
  const top = tiles.sort((a, b) => b[0] - a[0]).slice(0, Math.max(1, Math.round(tiles.length * TOP)));
  return top.reduce((n, [edge, detail]) => n + Math.sqrt(detail / (edge + NOISE)), 0) / top.length;
}

/** Each frame against the clip's own best (its 95th percentile, and at least a sharp clip's), 0..1. */
export function focusOfFrames(details: readonly number[]): number[] {
  if (!details.length) return [];
  const sorted = [...details].sort((a, b) => a - b);
  const best = Math.max(SHARP_CLIP, sorted[Math.round(0.95 * (sorted.length - 1))]!);
  return details.map((d) => Math.min(1, d / best));
}

/** Takes a stream of binary PGM frames and adds each one's detail to `out`, keeping no frame. */
export class FocusReader {
  private held: Buffer[] = [];
  private size = 0;
  private want = 0;
  private readonly out: number[];
  constructor(out: number[]) { this.out = out; }

  push(chunk: Buffer): void {
    this.held.push(chunk);
    this.size += chunk.length;
    while (this.size > 0 && this.size >= this.want) {
      const all = this.held.length === 1 ? this.held[0]! : Buffer.concat(this.held);
      this.held = [all];
      const head = /^P5\s+(\d+)\s+(\d+)\s+255\s/.exec(all.subarray(0, 40).toString('latin1'));
      if (!head) { this.want = this.size + 1; return; }
      const w = Number(head[1]), h = Number(head[2]), from = head[0].length, end = from + w * h;
      if (all.length < end) { this.want = end; return; }
      this.out.push(detailOf(all.subarray(from, end), w, h));
      this.held = end < all.length ? [all.subarray(end)] : [];
      this.size = all.length - end;
      this.want = 0;
    }
  }
}
