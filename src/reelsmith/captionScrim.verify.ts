// RS-1288: the scrim goes on a page over a bright sky or a busy picture, not over a plain wall or a dark room.
import assert from 'node:assert/strict';
import { needsScrim, pictureStats, type Pixels } from './captionScrim';

const W = 360, H = 640;
function picture(paint: (x: number, y: number) => [number, number, number]): Pixels {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const [r, g, b] = paint(x, y); const k = (y * W + x) * 4; data[k] = r; data[k + 1] = g; data[k + 2] = b; data[k + 3] = 255; }
  return { width: W, height: H, data };
}
let seed = 7;
const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
const band = { x: 0.14, y: 0.6, w: 0.72, h: 0.1 };

// a hazy bright sky: a soft gradient from pale blue to white
const sky = picture((_x, y) => [200 + (y / H) * 40, 215 + (y / H) * 30, 235 + (y / H) * 15]);
// a plain painted wall: mid tone, a little sensor noise and a slow light fall-off
const wall = picture((x) => { const v = 120 - (x / W) * 20 + noise() * 6; return [v + 10, v, v - 8]; });
// leaves or a crowd: strong texture at every scale
const busy = picture((x, y) => { const v = 110 + 70 * Math.sin(x * 0.9) * Math.cos(y * 0.7) + noise() * 60; return [v * 0.7, v, v * 0.6]; });
// a dark club: dim, a few soft lights
const club = picture((x, y) => { const glow = Math.max(0, 1 - Math.hypot(x - 180, y - 390) / 90) * 60; return [20 + glow, 12, 30 + glow / 2]; });

const s = { sky: pictureStats(sky, band)!, wall: pictureStats(wall, band)!, busy: pictureStats(busy, band)!, club: pictureStats(club, band)! };
assert.ok(s.sky.bright > 0.9 && s.sky.texture < 0.01, JSON.stringify(s.sky));
assert.ok(s.wall.texture < 0.03 && s.wall.luma < 0.5, JSON.stringify(s.wall));
assert.ok(s.busy.texture > 0.1, JSON.stringify(s.busy));
assert.equal(needsScrim(s.sky), true, 'bright sky: white words need the scrim');
assert.equal(needsScrim(s.wall), false, 'plain wall: no scrim');
assert.equal(needsScrim(s.busy), true, 'busy picture: scrim');
assert.equal(needsScrim(s.club), false, 'dark club: no scrim');
// a region off the picture (a letterbox bar) is not measured
assert.equal(pictureStats(sky, { x: 0.2, y: 1.05, w: 0.5, h: 0.1 }), null);
assert.equal(needsScrim(null), false);
// the measure does not depend on the picture size: the same sky at half size reads the same
const small = { width: W / 2, height: H / 2, data: new Uint8ClampedArray((W / 2) * (H / 2) * 4) };
for (let y = 0; y < H / 2; y++) for (let x = 0; x < W / 2; x++) for (let c = 0; c < 4; c++) small.data[(y * (W / 2) + x) * 4 + c] = sky.data[(y * 2 * W + x * 2) * 4 + c]!;
assert.ok(Math.abs(pictureStats(small, band)!.luma - s.sky.luma) < 0.01);
console.log('captionScrim.verify: ok');
