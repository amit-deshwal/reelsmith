// RS-1284: the map graphics' server half, offline: clips made with GPS tags, map and elevation tiles and the router
// answered by a stand-in (setMapFetcher), the maps kept in a temporary folder.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegBin } from '../media-binaries.ts';
import type { MapIntroProps, RouteProps } from '../../shared/reelsmith/geoMap.ts';

const work = mkdtempSync(join(tmpdir(), 'rs-geo-verify-'));
process.env.REELSMITH_MAPS_DIR = join(work, 'maps');
const { clipGeo, geoGraphic, heightsAt, placesSummary, setMapFetcher } = await import('./geoMap.ts');
const sharp = ((await import('sharp' as string)) as { default: (i: unknown) => { png(): { toBuffer(): Promise<Buffer> } } }).default;

try {
  // clips filmed at three places in Goa (QuickTime location tags, as an iPhone writes them) and one with none
  const clip = (name: string, loc: string | null, when: string) => {
    const file = join(work, name);
    execFileSync(ffmpegBin(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=64x64:d=0.2', '-c:v', 'libx264', '-movflags', 'use_metadata_tags',
      ...(loc ? ['-metadata', `com.apple.quicktime.location.ISO6709=${loc}`] : []), '-metadata', `com.apple.quicktime.creationdate=${when}`, file]);
    return file;
  };
  const a = clip('a.mov', '+15.5802+073.7383+005.534/', '2026-02-07T14:35:23+0530');
  const b = clip('b.mov', '+15.5980+073.7567+034.098/', '2026-02-07T11:15:58+0530');
  const c = clip('c.mov', '+15.5649+073.7507+005.145/', '2026-02-07T23:59:00+0530');
  const none = clip('d.mov', null, '2026-02-08T10:00:00+0530');
  const ga = await clipGeo(a);
  assert.deepEqual({ lat: ga?.lat, lon: ga?.lon, ele: ga?.ele, local: ga?.local }, { lat: 15.5802, lon: 73.7383, ele: 5.534, local: '2026-02-07T14:35:23+0530' });
  assert.equal(await clipGeo(none), null);
  assert.deepEqual(await placesSummary([a, b, c, none]), { withGps: 3, stops: 3, spreadKm: 3.7, days: 1, climbM: 29 });

  // the stand-in network: map tiles of one colour a zoom, terrain at 600 m + 10 m a tile row, the router's road
  const fetched: string[] = [];
  let road: Array<[number, number]> | null = null;
  const solid = (r: number, g: number, bl: number) => sharp({ create: { width: 256, height: 256, channels: 3, background: { r, g, b: bl } } }).png().toBuffer();
  setMapFetcher(async (url) => {
    fetched.push(url);
    if (url.includes('/terrarium/')) {
      const ty = Number(/\/(\d+)\.png$/.exec(url)![1]);
      const m = 600 + (ty % 50) * 10 + 32768;
      return solid(Math.floor(m / 256), m % 256, 0);
    }
    if (url.includes('routing.openstreetmap.de')) return Buffer.from(JSON.stringify(road ? { code: 'Ok', routes: [{ geometry: { coordinates: road } }] } : { code: 'NoRoute' }));
    const z = Number(/\/(\d+)\/\d+\/\d+(?:\.png)?$/.exec(url)?.[1] ?? 0);
    return solid(20 * (z % 10), 120, 160);
  });
  const dir = join(work, 'uploads');
  execFileSync('mkdir', ['-p', dir]);

  // map-intro: zooms 3..15 every two levels, each a 1.5x picture of the frame, on the first filmed clip (b, 11:15)
  const intro = await geoGraphic({ graphic: 'map-intro', clips: [{ file: a }, { file: b }, { file: c }, { file: none }], width: 360, height: 640, dir, srcOf: (n) => `/media/uploads/${n}` });
  const ip = intro.props as MapIntroProps;
  assert.deepEqual(ip.layers.map((l) => l.z), [3, 5, 7, 9, 11, 13, 15]);
  assert.equal(ip.coords, '15.60° N · 73.76° E');
  assert.equal(ip.filmed, '7 FEB 2026 · 11:15 AM');
  assert.ok(ip.layers.every((l) => l.src.startsWith('/media/uploads/map-')));
  for (const f of intro.files) assert.ok(existsSync(join(dir, f)), f);
  const meta = await (sharp(join(dir, intro.files[0]!)) as unknown as { metadata(): Promise<{ width: number; height: number }> }).metadata();
  assert.deepEqual([meta.width, meta.height], [540, 960]);
  const before = fetched.length;
  await geoGraphic({ graphic: 'map-intro', clips: [{ file: b }], width: 360, height: 640, dir });
  assert.equal(fetched.length, before, 'tiles are kept: the same map downloads nothing the second time');

  // trip-route along the road the router gives, stops in filming order (b 11:15, a 14:35, c 23:59)
  road = [[73.7567, 15.598], [73.75, 15.59], [73.7383, 15.5802], [73.745, 15.57], [73.7507, 15.5649]];
  const trip = await geoGraphic({ graphic: 'trip-route', clips: [{ file: a }, { file: b }, { file: c }], width: 360, height: 640, dir });
  const tp = trip.props as RouteProps;
  assert.equal(tp.source, 'roads');
  assert.equal(tp.stops.length, 3);
  assert.deepEqual(tp.stops.map((s) => s.at), [...tp.stops.map((s) => s.at)].sort((x, y) => x - y));
  assert.equal(tp.stops[0]!.at, 0);
  assert.ok(Math.abs(tp.stops.at(-1)!.at - tp.totalM) < 60, 'the last stop is at the end of the road');
  assert.ok(tp.route.every(([x, y]) => x > 0 && x < 1 && y > 0 && y < 1), 'the route is inside the picture');
  assert.equal(tp.heights, undefined, 'a trip has no height curve');
  assert.ok(fetched.some((u) => u.includes('/routed-car/')), 'roads by car');
  // a router answer far longer than the straight line is not believed
  road = [[73.7567, 15.598], [74.5, 16.5], [73.7383, 15.5802], [73.7507, 15.5649]];
  rmSync(join(work, 'maps', 'routes'), { recursive: true, force: true });
  const detour = await geoGraphic({ graphic: 'trip-route', clips: [{ file: a }, { file: b }, { file: c }], width: 360, height: 640, dir, style: 'street' });
  assert.equal((detour.props as RouteProps).source, 'clips');
  assert.match(detour.notes.join(' '), /straight line/);
  await assert.rejects(geoGraphic({ graphic: 'trip-route', clips: [{ file: a }, { file: none }], width: 360, height: 640, dir }), /only 1 clip has a GPS place/);
  await assert.rejects(geoGraphic({ graphic: 'map-intro', clips: [{ file: none }], width: 360, height: 640, dir }), /none of the clips has a GPS place/);

  // trek-route from a GPX track: its own heights (up 300 m, down 50, up 100), the climb counted from them
  const gpxFile = join(work, 'trek.gpx');
  const pts = Array.from({ length: 41 }, (_, i) => {
    const ele = i <= 20 ? 500 + i * 15 : i <= 25 ? 800 - (i - 20) * 10 : 750 + (i - 25) * (100 / 15);
    return `<trkpt lat="${(18.28 + i * 0.0004).toFixed(5)}" lon="${(73.615 + i * 0.0002).toFixed(5)}"><ele>${ele.toFixed(1)}</ele></trkpt>`;
  });
  writeFileSync(gpxFile, `<gpx><trk><trkseg>${pts.join('')}</trkseg></trk></gpx>`);
  const trek = await geoGraphic({ graphic: 'trek-route', clips: [], width: 360, height: 640, dir, gpx: gpxFile });
  const kp = trek.props as RouteProps;
  assert.equal(kp.source, 'gpx');
  assert.equal(kp.heights?.length, kp.route.length);
  assert.ok(Math.abs(kp.gain! - 400) <= 8, `climb ${kp.gain} m (300 + 100; the smoothing rounds the peaks a little)`);
  assert.ok(Math.abs(kp.top! - 850) <= 3 && Math.abs(kp.low! - 500) <= 3, `${kp.low}..${kp.top}`);
  assert.equal(kp.stops.length, 2, 'no clip places: the start and the end');
  // without a GPX the heights come from the terrain tiles under the route
  const h = await heightsAt([{ lat: 18.28, lon: 73.615 }]);
  assert.ok(h[0]! >= 600 && h[0]! < 1100, `terrain ${h[0]}`);
  console.log('geoMap.verify: ok');
} finally {
  setMapFetcher(null);
  rmSync(work, { recursive: true, force: true });
}
