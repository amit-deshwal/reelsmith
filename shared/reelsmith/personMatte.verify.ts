// RS-1274: where each saved person matte sits (chunks of 64 tiles), which chunks a span needs, and the matte rate.
import assert from 'node:assert/strict';
import {
  CHUNK, chunksFor, matteChunkName, matteFrameAt, matteFrameCount, matteIndexName, matteRate, matteTile, matteTileSize,
  parsePersonMatteMeta, TILE_EDGE, type PersonMatteMeta,
} from './personMatte.ts';

// the tile keeps the picture's aspect with the long edge 512, and 8 of them stay within a 4096 texture
assert.deepEqual(matteTileSize(1080, 1920), { tileWidth: 288, tileHeight: 512 });
assert.deepEqual(matteTileSize(1920, 1080), { tileWidth: 512, tileHeight: 288 });
assert.deepEqual(matteTileSize(3840, 2160), { tileWidth: 512, tileHeight: 288 });
assert.deepEqual(matteTileSize(1000, 1000), { tileWidth: 512, tileHeight: 512 });
assert.deepEqual(matteTileSize(4000, 100), { tileWidth: 512, tileHeight: 12 });
for (const [w, h] of [[1080, 1920], [720, 1280], [1440, 1080], [5000, 3], [2, 2]]) {
  const t = matteTileSize(w!, h!);
  assert.ok(t.tileWidth % 2 === 0 && t.tileHeight % 2 === 0 && Math.max(t.tileWidth, t.tileHeight) <= TILE_EDGE, `${w}x${h}`);
}

// the rate: whole frames, at most the source's own and 60
assert.equal(matteRate(30, 60), 30);
assert.equal(matteRate(60, 30), 30, 'a 30 fps source has no more frames to segment');
assert.equal(matteRate(60, 59.94), 60);
assert.equal(matteRate(120, 240), 60);
assert.equal(matteRate(30, 23.976), 24);
assert.equal(matteRate(Number.NaN, null), 30);
assert.equal(matteRate(0.2, 30), 1);

// frames of a source at a rate, and the nearest frame to a moment (within the source)
assert.equal(matteFrameCount(4, 30), 120);
assert.equal(matteFrameCount(7.836667, 24), 188);
assert.equal(matteFrameCount(0, 30), 1);
const meta = { rate: 30, frames: 120 };
assert.equal(matteFrameAt(meta, 0), 0);
assert.equal(matteFrameAt(meta, 1 / 30), 1);
assert.equal(matteFrameAt(meta, 0.049), 1, 'nearest, not floor');
assert.equal(matteFrameAt(meta, 0.051), 2);
assert.equal(matteFrameAt(meta, 99), 119, 'past the end: the last frame');
assert.equal(matteFrameAt(meta, -1), 0);

// a span's chunks
assert.equal(CHUNK, 64);
assert.deepEqual(chunksFor(meta, 0, 2), [0], 'frames 0-60');
assert.deepEqual(chunksFor(meta, 1, 3), [0, 1], 'frames 30-90');
assert.deepEqual(chunksFor(meta, 3, 3), [1]);
assert.deepEqual(chunksFor({ rate: 30, frames: 1000 }, 10, 20), [4, 5, 6, 7, 8, 9]);

// a frame's tile: row by row, 8 to a row
const grid = { cols: 8, tileWidth: 288, tileHeight: 512 };
assert.deepEqual(matteTile(grid, 0), { chunk: 0, x: 0, y: 0, w: 288, h: 512 });
assert.deepEqual(matteTile(grid, 9), { chunk: 0, x: 288, y: 512, w: 288, h: 512 });
assert.deepEqual(matteTile(grid, 63), { chunk: 0, x: 7 * 288, y: 7 * 512, w: 288, h: 512 });
assert.deepEqual(matteTile(grid, 64), { chunk: 1, x: 0, y: 0, w: 288, h: 512 });

// names: per source file and rate, the chunks beside the index (a path or a /media/uploads src)
assert.equal(matteIndexName('IMG_0318.MOV', 30), 'IMG_0318.MOV.matte-r30.json');
assert.equal(matteChunkName('/media/uploads/IMG_0318.MOV.matte-r30.json', 3), '/media/uploads/IMG_0318.MOV.matte-r30-3.png');
assert.equal(matteChunkName('/x/a%20b.mp4.matte-r60.json', 0), '/x/a%20b.mp4.matte-r60-0.png');

// the index
const good: PersonMatteMeta = { version: 1, rule: 1, rate: 30, frames: 120, tileWidth: 288, tileHeight: 512, cols: 8, rows: 8, chunks: [0, 1], sourceSize: 10, sourceMtimeMs: 5 };
assert.deepEqual(parsePersonMatteMeta(JSON.parse(JSON.stringify(good))), good);
assert.equal(parsePersonMatteMeta(null), null);
assert.equal(parsePersonMatteMeta({ ...good, version: 2 }), null);
assert.equal(parsePersonMatteMeta({ ...good, cols: 4 }), null, 'another grid is not this layout');
assert.equal(parsePersonMatteMeta({ ...good, chunks: [0, -1] }), null);
assert.equal(parsePersonMatteMeta({ ...good, rate: 0 }), null);
assert.equal(parsePersonMatteMeta({ ...good, sourceSize: undefined }), null);

console.log('personMatte.verify: ok');
