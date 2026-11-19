// RS-1274: person mattes made ahead on the Neural Engine. Apple Vision's person segmentation runs over a video once
// (server/reelsmith/personMatte.ts, the rs-matte helper) and the mattes are saved beside the source, so the person
// cut-out effects read a saved matte per frame instead of running MediaPipe in the page on every frame.
// The mattes of one source at one rate (mattes per source second) are saved in chunks of CHUNK frames, each an atlas
// image of CHUNK_COLS x CHUNK_ROWS tiles (row by row, white = person): `<source file name>.matte-r<rate>-<chunk>.png`,
// with one index `<source file name>.matte-r<rate>.json` naming the chunks made. Frame i is the source at i / rate s.
// A chunk is made once and reused by every clip of that source.

export const CHUNK_COLS = 8;
export const CHUNK_ROWS = 8;
export const CHUNK = CHUNK_COLS * CHUNK_ROWS;
/** Long edge of a tile (MediaPipe's model sees 256; Vision's balanced matte is 384 x 512). 8 tiles stay within 4096. */
export const TILE_EDGE = 512;
/** Highest matte rate: a 60 fps source slowed down still gets a matte per frame it shows. */
export const MAX_MATTE_RATE = 60;
/** Bumped when the helper or the way mattes are made changes, so saved mattes are made again. */
export const MATTE_RULE = 1;

export interface PersonMatteMeta {
  version: 1;
  rule: number;
  /** mattes per source second; frame i is the source at i / rate seconds */
  rate: number;
  /** frames the source has at this rate */
  frames: number;
  tileWidth: number;
  tileHeight: number;
  cols: number;
  rows: number;
  /** the chunks made so far (ascending) */
  chunks: number[];
  /** the source's size and modified time when the mattes were made: a changed source makes them again */
  sourceSize: number;
  sourceMtimeMs: number;
}

/** The tile size of a `width` x `height` video: its aspect kept, the long edge TILE_EDGE, both even. */
export function matteTileSize(width: number, height: number): { tileWidth: number; tileHeight: number } {
  const s = TILE_EDGE / Math.max(1, width, height);
  const even = (v: number) => Math.max(2, Math.min(TILE_EDGE, Math.round((v * s) / 2) * 2));
  return { tileWidth: even(width), tileHeight: even(height) };
}

/** The matte rate for a request: whole frames a second, at most the source's own rate and MAX_MATTE_RATE. */
export function matteRate(requested: number, sourceFps: number | null | undefined): number {
  const cap = Math.min(MAX_MATTE_RATE, sourceFps && sourceFps > 0 ? Math.round(sourceFps) : MAX_MATTE_RATE);
  return Math.max(1, Math.min(cap, Math.round(Number.isFinite(requested) && requested > 0 ? requested : 30)));
}

/** How many frames a source of `durationSec` has at `rate`. */
export const matteFrameCount = (durationSec: number, rate: number) => Math.max(1, Math.floor(Math.max(0, durationSec) * rate + 1e-6));

/** The matte frame for a moment of the source (the nearest, within the source). */
export function matteFrameAt(meta: Pick<PersonMatteMeta, 'rate' | 'frames'>, sourceSec: number): number {
  return Math.min(meta.frames - 1, Math.max(0, Math.round(sourceSec * meta.rate)));
}

/** The chunks holding the frames from `fromSec` to `toSec` of the source. */
export function chunksFor(meta: Pick<PersonMatteMeta, 'rate' | 'frames'>, fromSec: number, toSec: number): number[] {
  const a = Math.floor(matteFrameAt(meta, fromSec) / CHUNK), b = Math.floor(matteFrameAt(meta, Math.max(fromSec, toSec)) / CHUNK);
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

/** Where frame `frame` sits: its chunk, and its tile's rectangle in that chunk's atlas (atlas pixels). */
export function matteTile(meta: Pick<PersonMatteMeta, 'cols' | 'tileWidth' | 'tileHeight'>, frame: number): { chunk: number; x: number; y: number; w: number; h: number } {
  const i = frame % CHUNK;
  return { chunk: Math.floor(frame / CHUNK), x: (i % meta.cols) * meta.tileWidth, y: Math.floor(i / meta.cols) * meta.tileHeight, w: meta.tileWidth, h: meta.tileHeight };
}

/** The index file's name for a source file name (an upload's name) at a rate. */
export const matteIndexName = (sourceName: string, rate: number) => `${sourceName}.matte-r${rate}.json`;
/** A chunk's atlas beside its index (a file path or a /media/uploads src). */
export const matteChunkName = (indexFileOrSrc: string, chunk: number) => indexFileOrSrc.replace(/\.json$/i, `-${chunk}.png`);

export function parsePersonMatteMeta(raw: unknown): PersonMatteMeta | null {
  const m = raw as Partial<PersonMatteMeta> | null;
  const int = (v: unknown) => typeof v === 'number' && Number.isInteger(v);
  if (!m || m.version !== 1 || ![m.rule, m.rate, m.frames, m.tileWidth, m.tileHeight, m.cols, m.rows].every(int)) return null;
  if (m.rate! < 1 || m.frames! < 1 || m.tileWidth! < 2 || m.tileHeight! < 2 || m.cols !== CHUNK_COLS || m.rows !== CHUNK_ROWS) return null;
  if (!Array.isArray(m.chunks) || !m.chunks.every((c) => int(c) && c >= 0)) return null;
  if (typeof m.sourceSize !== 'number' || typeof m.sourceMtimeMs !== 'number') return null;
  return m as PersonMatteMeta;
}
