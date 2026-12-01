// RS-1284: the map math: GPS tags, GPX tracks, EXIF GPS, Web Mercator, stops, the climb.
import assert from 'node:assert/strict';
import {
  climbOf, coordText, cumulativeM, distM, distText, exifGps, filmedText, fitZoom, keepStops, lonLatOf, parseGpx, parseIso6709, parseTagTime, resample, simplifyPx, smoothHeights, stopsOf, terrarium, worldPx,
} from './geoMap';

// QuickTime (iPhone, with altitude) and Android (without) location tags
assert.deepEqual(parseIso6709('+15.5843+073.7581+016.097/'), { lat: 15.5843, lon: 73.7581, ele: 16.097 });
assert.deepEqual(parseIso6709('+18.6816+073.7119/'), { lat: 18.6816, lon: 73.7119 });
assert.deepEqual(parseIso6709('-33.8688+151.2093-005.5/'), { lat: -33.8688, lon: 151.2093, ele: -5.5 });
assert.equal(parseIso6709('+00.0000+000.0000/'), null, '0,0 is a phone with no fix');
assert.equal(parseIso6709(''), null);
assert.equal(parseTagTime('2026-02-07T14:35:23+0530'), Date.UTC(2026, 1, 7, 9, 5, 23));
assert.equal(parseTagTime('2026-11-28T02:12:14.000000Z'), Date.UTC(2026, 10, 28, 2, 12, 14));

// GPX: track points with heights and times; route points when there is no track
const gpx = `<?xml version="1.0"?><gpx><trk><trkseg>
  <trkpt lat="18.2810" lon="73.6150"><ele>800.5</ele><time>2026-11-01T02:00:00Z</time></trkpt>
  <trkpt lat='18.2820' lon='73.6160'><ele>850</ele></trkpt>
  <trkpt lat="18.2830" lon="73.6170"/>
</trkseg></trk></gpx>`;
const track = parseGpx(gpx);
assert.equal(track.length, 3);
assert.deepEqual(track[0], { lat: 18.281, lon: 73.615, ele: 800.5, t: Date.UTC(2026, 10, 1, 2) });
assert.deepEqual(track[2], { lat: 18.283, lon: 73.617 });
assert.equal(parseGpx('<gpx><rte><rtept lat="1" lon="2"></rtept><rtept lat="3" lon="4"></rtept></rte></gpx>').length, 2);
assert.equal(parseGpx('<gpx><wpt lat="1" lon="2"/></gpx>').length, 1);

// EXIF GPS: a TIFF block with a GPS IFD (12° 30' 0" S, 77° 15' 36" E, 920.5 m) and DateTimeOriginal with its offset
function exifBlock(): Uint8Array {
  const b = new Uint8Array(400);
  const dv = new DataView(b.buffer);
  b.set([0x45, 0x78, 0x69, 0x66, 0, 0], 0);
  const T = 6; // TIFF starts here; offsets below are from it
  b.set([0x49, 0x49, 0x2a, 0], T);
  dv.setUint32(T + 4, 8, true);
  const entry = (at: number, tag: number, type: number, count: number, value: number) => { dv.setUint16(T + at, tag, true); dv.setUint16(T + at + 2, type, true); dv.setUint32(T + at + 4, count, true); dv.setUint32(T + at + 8, value, true); };
  // IFD0 at 8: the GPS and Exif pointers
  dv.setUint16(T + 8, 2, true);
  entry(10, 0x8825, 4, 1, 100);
  entry(22, 0x8769, 4, 1, 250);
  // GPS IFD at 100: six entries, the rationals after it
  dv.setUint16(T + 100, 6, true);
  const ascii = (at: number, s: string) => { for (let i = 0; i < s.length; i += 1) b[T + at + i] = s.charCodeAt(i); };
  entry(102, 0x01, 2, 2, 0); ascii(102 + 8, 'S');
  entry(114, 0x02, 5, 3, 180);
  entry(126, 0x03, 2, 2, 0); ascii(126 + 8, 'E');
  entry(138, 0x04, 5, 3, 204);
  entry(150, 0x05, 1, 1, 0);
  entry(162, 0x06, 5, 1, 228);
  const rat = (at: number, n: number, d: number) => { dv.setUint32(T + at, n, true); dv.setUint32(T + at + 4, d, true); };
  rat(180, 12, 1); rat(188, 30, 1); rat(196, 0, 1);
  rat(204, 77, 1); rat(212, 15, 1); rat(220, 3600, 100);
  rat(228, 1841, 2);
  // Exif IFD at 250: DateTimeOriginal and OffsetTimeOriginal
  dv.setUint16(T + 250, 2, true);
  entry(252, 0x9003, 2, 20, 300); ascii(300, '2026:03:14 06:45:10\0');
  entry(264, 0x9011, 2, 7, 330); ascii(330, '+05:30\0');
  return b;
}
const ex = exifGps(exifBlock())!;
assert.ok(ex, 'the GPS block is read');
assert.ok(Math.abs(ex.lat - -12.5) < 1e-9 && Math.abs(ex.lon - 77.26) < 1e-9, JSON.stringify(ex));
assert.equal(ex.ele, 920.5);
assert.equal(ex.local, '2026-03-14T06:45:10+0530');
assert.equal(ex.t, Date.UTC(2026, 2, 14, 1, 15, 10));
assert.equal(exifGps(new Uint8Array([1, 2, 3])), null);
assert.equal(exifGps(null), null);

// Web Mercator: the world is 256 px at zoom 0; a place goes there and back
assert.deepEqual(worldPx(0, 0, 0), [128, 128]);
const [x, y] = worldPx(15.5843, 73.7581, 14);
const back = lonLatOf(x, y, 14);
assert.ok(Math.abs(back.lat - 15.5843) < 1e-9 && Math.abs(back.lon - 73.7581) < 1e-9);
// one degree of latitude is ~111.2 km
assert.ok(Math.abs(distM({ lat: 15, lon: 73 }, { lat: 16, lon: 73 }) - 111_195) < 100);
// a 2 x 1 world-pixel box at zoom 0 filling 1000 x 1000 with no padding: zoom log2(500)
assert.ok(Math.abs(fitZoom({ x0: 0, y0: 0, x1: 2, y1: 1 }, 1000, 1000, 0) - Math.log2(500)) < 1e-9);

// the climb: 4 m noise is not climbing; two real climbs add up
const noisy = [100, 102, 99, 101, 103, 100, 150, 148, 151, 120, 122, 200];
assert.deepEqual(climbOf(noisy), { gain: 51 + 80, loss: 31, min: 99, max: 200 }, 'whole legs: 100 -> 151 -> 120 -> 200');
assert.deepEqual(climbOf([0, 10, 20, 30]), { gain: 30, loss: 0, min: 0, max: 30 }, 'the last leg counts to its top');
assert.deepEqual(climbOf([5, 5, 5]), { gain: 0, loss: 0, min: 5, max: 5 });
assert.deepEqual(smoothHeights([0, 10, 20], 1), [5, 10, 15]);

// resample every 50 m along a ~222 m line: 6 points, heights interpolated
const line = resample([{ lat: 0, lon: 0, ele: 0 }, { lat: 0.002, lon: 0, ele: 100 }], 50);
assert.equal(line.length, 6);
assert.ok(Math.abs(line[2]!.ele! - (100 * 100) / distM({ lat: 0, lon: 0 }, { lat: 0.002, lon: 0 })) < 0.5);
assert.ok(Math.abs(cumulativeM(line).at(-1)! - 222.4) < 1);

// stops: clips in filming order, a new stop past 400 m; a place visited again after another is a new stop
const at = (lat: number, lon: number, t: number) => ({ lat, lon, t });
const trip = [at(15.58, 73.738, 3), at(15.5801, 73.7381, 1), at(15.598, 73.7567, 5), at(15.5802, 73.7382, 2), at(15.58, 73.738, 9)];
const stops = stopsOf(trip);
assert.deepEqual(stops.map((s) => s.members), [[1, 3, 0], [2], [4]]);
assert.equal(stops[0]!.clips, 3);
assert.deepEqual(keepStops([...stops, ...stops], 3).length, 3);
const many = Array.from({ length: 8 }, (_, i) => ({ lat: i, lon: 0, clips: i === 4 ? 9 : 1, members: [i] }));
assert.deepEqual(keepStops(many, 3).map((s) => s.lat), [0, 4, 7], 'first, the most filmed, last');

// words
assert.equal(coordText(15.5843, 73.7581), '15.58° N · 73.76° E');
assert.equal(coordText(-33.87, -70.6), '33.87° S · 70.60° W');
assert.equal(filmedText('2026-02-07T14:35:23+0530'), '7 FEB 2026 · 2:35 PM');
assert.equal(filmedText('2026-02-08T00:38:24+0530'), '8 FEB 2026 · 12:38 AM');
assert.equal(filmedText(undefined), '');
assert.equal(distText(834), '830 m');
assert.equal(distText(3168), '3.2 km');
assert.equal(distText(48885), '49 km');
assert.equal(terrarium(128, 0, 0), 0);
assert.equal(terrarium(131, 52, 128), 820.5);
assert.deepEqual(simplifyPx([[0, 0], [1, 0.01], [2, 0], [3, 5]], 0.5), [[0, 0], [2, 0], [3, 5]]);

console.log('geoMap.verify: ok');
