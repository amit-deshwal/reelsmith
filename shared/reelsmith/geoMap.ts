// RS-1284: map and trek graphics. The math shared by the server (server/reelsmith/geoMap.ts reads the clips' GPS, a GPX
// file, map tiles and elevation tiles) and the director's map graphics (src/reelsmith/director/graphicsMap.ts): GPS
// tags, GPX tracks, the Web Mercator tile grid, stops along a trip, the climb of a trek.

export interface GeoPoint {
  lat: number;
  lon: number;
  /** metres above sea level, when known */
  ele?: number;
  /** epoch ms, when known */
  t?: number;
}

/** A clip's place and filming time, as read from its tags. */
export interface ClipGeo extends GeoPoint {
  /** the filming time as the camera wrote it, local to where it was filmed ("2026-02-07T14:35:23+0530") */
  local?: string;
}

export const TILE = 256;
// the mean radius: great-circle distances (Web Mercator itself needs no radius here)
const R_EARTH = 6371008.8;

/** "+15.5843+073.7581+016.097/" (QuickTime ISO 6709; altitude optional) */
export function parseIso6709(s: string | undefined | null): GeoPoint | null {
  const m = /^\s*([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?/.exec(s ?? '');
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180) || (lat === 0 && lon === 0)) return null;
  return { lat, lon, ...(m[3] !== undefined ? { ele: Number(m[3]) } : {}) };
}

/** "2026-02-07T14:35:23+0530" or "...Z" -> epoch ms (NaN when unreadable) */
export function parseTagTime(s: string | undefined | null): number {
  if (!s) return NaN;
  const fixed = s.trim().replace(/([+-]\d\d)(\d\d)$/, '$1:$2');
  return Date.parse(fixed);
}

/** The track points (or route points, or waypoints) of a GPX file, in file order. */
export function parseGpx(xml: string): GeoPoint[] {
  const read = (tag: string) => {
    const out: GeoPoint[] = [];
    const re = new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}>)`, 'g');
    for (let m = re.exec(xml); m; m = re.exec(xml)) {
      const attr = m[1] ?? '';
      const lat = Number(/\blat\s*=\s*["']([^"']+)["']/.exec(attr)?.[1]);
      const lon = Number(/\blon\s*=\s*["']([^"']+)["']/.exec(attr)?.[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const body = m[2] ?? '';
      const ele = Number(/<ele>\s*([^<]+)<\/ele>/.exec(body)?.[1]);
      const t = Date.parse(/<time>\s*([^<]+)<\/time>/.exec(body)?.[1] ?? '');
      out.push({ lat, lon, ...(Number.isFinite(ele) ? { ele } : {}), ...(Number.isFinite(t) ? { t } : {}) });
    }
    return out;
  };
  const trk = read('trkpt');
  if (trk.length) return trk;
  const rte = read('rtept');
  return rte.length ? rte : read('wpt');
}

/**
 * The GPS place in a photo's EXIF block (sharp's metadata().exif: "Exif\0\0" then TIFF), or null. Reads GPSLatitude,
 * GPSLongitude, their refs and GPSAltitude; the filming time comes from DateTimeOriginal when present.
 */
export function exifGps(buf: Uint8Array | undefined | null): ClipGeo | null {
  if (!buf || buf.length < 14) return null;
  let base = 0;
  if (buf[0] === 0x45 && buf[1] === 0x78 && buf[2] === 0x69 && buf[3] === 0x66) base = 6;
  const le = buf[base] === 0x49;
  if (!le && buf[base] !== 0x4d) return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u16 = (o: number) => dv.getUint16(base + o, le);
  const u32 = (o: number) => dv.getUint32(base + o, le);
  const inside = (o: number, n: number) => base + o >= 0 && base + o + n <= buf.length;
  const entries = (ifd: number) => {
    if (!inside(ifd, 2)) return [] as Array<{ tag: number; type: number; count: number; at: number }>;
    const n = u16(ifd);
    const out: Array<{ tag: number; type: number; count: number; at: number }> = [];
    for (let i = 0; i < n; i += 1) {
      const e = ifd + 2 + i * 12;
      if (!inside(e, 12)) break;
      const type = u16(e + 2), count = u32(e + 4);
      const size = ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 } as Record<number, number>)[type] ?? 1;
      out.push({ tag: u16(e), type, count, at: size * count > 4 ? u32(e + 8) : e + 8 });
    }
    return out;
  };
  const rationals = (at: number, count: number) => Array.from({ length: count }, (_, i) => (inside(at + i * 8, 8) ? u32(at + i * 8) / (u32(at + i * 8 + 4) || 1) : NaN));
  const ascii = (at: number, count: number) => (inside(at, count) ? String.fromCharCode(...buf.subarray(base + at, base + at + count)).replace(/\0+$/, '') : '');
  const ifd0 = entries(u32(4));
  const gpsAt = ifd0.find((e) => e.tag === 0x8825);
  const exifAt = ifd0.find((e) => e.tag === 0x8769);
  if (!gpsAt) return null;
  const gps = entries(u32(gpsAt.at));
  const get = (tag: number) => gps.find((e) => e.tag === tag);
  const dms = (tag: number) => { const e = get(tag); if (!e || e.type !== 5 || e.count < 3) return NaN; const [d, m, s] = rationals(e.at, 3); return d! + m! / 60 + s! / 3600; };
  const ref = (tag: number) => { const e = get(tag); return e ? ascii(e.at, e.count).trim().toUpperCase() : ''; };
  let lat = dms(0x02), lon = dms(0x04);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return null;
  if (ref(0x01) === 'S') lat = -lat;
  if (ref(0x03) === 'W') lon = -lon;
  const altE = get(0x06);
  const altRef = get(0x05);
  let ele = altE && altE.type === 5 ? rationals(altE.at, 1)[0]! : NaN;
  if (altRef && buf[base + altRef.at] === 1) ele = -ele;
  let local: string | undefined;
  if (exifAt) {
    const ex = entries(u32(exifAt.at));
    const dto = ex.find((e) => e.tag === 0x9003);
    const off = ex.find((e) => e.tag === 0x9011);
    const d = dto ? ascii(dto.at, dto.count) : '';
    const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(d);
    if (m) local = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${off ? ascii(off.at, off.count).replace(':', '') : ''}`;
  }
  const t = parseTagTime(local);
  return { lat, lon, ...(Number.isFinite(ele) ? { ele } : {}), ...(local ? { local } : {}), ...(Number.isFinite(t) ? { t } : {}) };
}

/** Web Mercator: world pixels of a place at zoom z (256-pixel tiles). */
export function worldPx(lat: number, lon: number, z: number): [number, number] {
  const s = TILE * 2 ** z;
  const sin = Math.min(0.9999, Math.max(-0.9999, Math.sin((lat * Math.PI) / 180)));
  return [((lon + 180) / 360) * s, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s];
}

export function lonLatOf(x: number, y: number, z: number): { lat: number; lon: number } {
  const s = TILE * 2 ** z;
  const n = Math.PI - (2 * Math.PI * y) / s;
  return { lon: (x / s) * 360 - 180, lat: (180 / Math.PI) * Math.atan(Math.sinh(n)) };
}

/** Great-circle metres between two places. */
export function distM(a: GeoPoint, b: GeoPoint): number {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const q = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(q)));
}

/** Running distance along a path, metres, one per point. */
export function cumulativeM(points: readonly GeoPoint[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i += 1) out.push(out[i - 1]! + distM(points[i - 1]!, points[i]!));
  return out;
}

/**
 * The climb of a trek: metres gained and lost from turn to turn, where a turn counts only once the height has come back
 * `step` metres from it, so GPS and tile noise does not add up into a false climb. The graphic counts the same way
 * (graphicsMap.ts), so its running climb ends on this number.
 */
export function climbOf(eles: readonly number[], step = 4): { gain: number; loss: number; min: number; max: number } {
  const good = eles.filter(Number.isFinite);
  if (!good.length) return { gain: 0, loss: 0, min: 0, max: 0 };
  let gain = 0, loss = 0, ref = good[0]!, ext = ref;
  let up: boolean | null = null;
  for (const e of good) {
    if (up === null) { if (Math.abs(e - ref) >= step) { up = e > ref; ext = e; } continue; }
    if (up) { if (e > ext) ext = e; else if (ext - e >= step) { gain += ext - ref; ref = ext; ext = e; up = false; } }
    else if (e < ext) ext = e; else if (e - ext >= step) { loss += ref - ext; ref = ext; ext = e; up = true; }
  }
  if (up === true) gain += ext - ref;
  if (up === false) loss += ref - ext;
  return { gain: Math.round(gain), loss: Math.round(loss), min: Math.round(Math.min(...good)), max: Math.round(Math.max(...good)) };
}

/** Points every `stepM` metres along a path (the ends kept), carrying interpolated height and time. */
export function resample(points: readonly GeoPoint[], stepM: number, maxPoints = 600): GeoPoint[] {
  if (points.length < 2) return points.slice();
  const L = cumulativeM(points);
  const total = L.at(-1)!;
  const step = Math.max(stepM, total / maxPoints);
  const out: GeoPoint[] = [];
  let i = 1;
  for (let d = 0; d <= total + 1e-6; d += step) {
    while (i < points.length - 1 && L[i]! < d) i += 1;
    const a = points[i - 1]!, b = points[i]!;
    const q = L[i]! > L[i - 1]! ? Math.min(1, Math.max(0, (d - L[i - 1]!) / (L[i]! - L[i - 1]!))) : 0;
    const p: GeoPoint = { lat: a.lat + (b.lat - a.lat) * q, lon: a.lon + (b.lon - a.lon) * q };
    if (a.ele !== undefined && b.ele !== undefined) p.ele = a.ele + (b.ele - a.ele) * q;
    if (a.t !== undefined && b.t !== undefined) p.t = a.t + (b.t - a.t) * q;
    out.push(p);
  }
  const last = points.at(-1)!;
  if (distM(out.at(-1)!, last) > step * 0.25) out.push({ ...last });
  return out;
}

/** A moving average of heights over `n` points each side (tile heights step at the tile's pixel grid). */
export function smoothHeights(eles: readonly number[], n = 2): number[] {
  return eles.map((_, i) => {
    let s = 0, k = 0;
    for (let j = Math.max(0, i - n); j <= Math.min(eles.length - 1, i + n); j += 1) if (Number.isFinite(eles[j]!)) { s += eles[j]!; k += 1; }
    return k ? s / k : NaN;
  });
}

export interface Stop extends GeoPoint {
  /** how many clips were filmed there */
  clips: number;
  /** indexes of the clips (in the order given) filmed there */
  members: number[];
}

/**
 * The stops of a trip: clips in filming order, a new stop whenever a clip is more than `radiusM` from the stop so far
 * (its mean place). A place visited twice is two stops when something else came between.
 */
export function stopsOf(clips: readonly GeoPoint[], radiusM = 400): Stop[] {
  const order = clips.map((c, i) => ({ c, i })).sort((a, b) => (a.c.t ?? 0) - (b.c.t ?? 0));
  const stops: Stop[] = [];
  for (const { c, i } of order) {
    const s = stops.at(-1);
    if (s && distM(s, c) <= radiusM) {
      const n = s.clips + 1;
      s.lat += (c.lat - s.lat) / n; s.lon += (c.lon - s.lon) / n; s.clips = n; s.members.push(i);
      if (c.ele !== undefined) s.ele = s.ele === undefined ? c.ele : s.ele + (c.ele - s.ele) / n;
    } else stops.push({ lat: c.lat, lon: c.lon, ...(c.ele !== undefined ? { ele: c.ele } : {}), ...(c.t !== undefined ? { t: c.t } : {}), clips: 1, members: [i] });
  }
  return stops;
}

/** Keep at most `max` stops: the first, the last and the ones where most was filmed, in trip order. */
export function keepStops(stops: readonly Stop[], max: number): Stop[] {
  if (stops.length <= max) return stops.slice();
  const middle = stops.slice(1, -1).map((s, k) => ({ s, k })).sort((a, b) => b.s.clips - a.s.clips || a.k - b.k).slice(0, Math.max(0, max - 2)).sort((a, b) => a.k - b.k).map((x) => x.s);
  return [stops[0]!, ...middle, stops.at(-1)!];
}

/** The fractional zoom at which a box of world pixels (at zoom 0) fills w x h with `pad` (fraction) to spare. */
export function fitZoom(box0: { x0: number; y0: number; x1: number; y1: number }, w: number, h: number, pad = 0.15): number {
  const bw = Math.max(1e-9, box0.x1 - box0.x0), bh = Math.max(1e-9, box0.y1 - box0.y0);
  return Math.log2(Math.min((w * (1 - 2 * pad)) / bw, (h * (1 - 2 * pad)) / bh));
}

/** Terrarium elevation tiles: metres from a pixel's colour. */
export const terrarium = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768;

/** "15.58° N · 73.74° E" */
export function coordText(lat: number, lon: number, digits = 2): string {
  return `${Math.abs(lat).toFixed(digits)}° ${lat >= 0 ? 'N' : 'S'} · ${Math.abs(lon).toFixed(digits)}° ${lon >= 0 ? 'E' : 'W'}`;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** "7 FEB 2026 · 2:58 PM" from the camera's local time text (the clock where it was filmed), or '' */
export function filmedText(local: string | undefined): string {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(local ?? '');
  if (!m) return '';
  const h = Number(m[4]);
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? ''} ${m[1]} · ${h % 12 || 12}:${m[5]} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "835 m" / "1.2 km" / "212 km" */
export function distText(m: number): string {
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return m < 20000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000)} km`;
}

/** Douglas-Peucker on pixel points: keeps the shape within `tol` pixels. */
export function simplifyPx(pts: ReadonlyArray<readonly [number, number]>, tol: number): Array<[number, number]> {
  if (pts.length < 3) return pts.map((p) => [p[0], p[1]]);
  const keep = new Uint8Array(pts.length);
  keep[0] = 1; keep[pts.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a]!, [bx, by] = pts[b]!;
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
    let worst = -1, at = -1;
    for (let i = a + 1; i < b; i += 1) {
      const d = Math.abs((pts[i]![0] - ax) * dy - (pts[i]![1] - ay) * dx) / len;
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > tol && at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]).map((p) => [p[0], p[1]]);
}

/** Stage 1's short account of where the clips were filmed. */
export interface PlacesSummary { withGps: number; stops: number; spreadKm: number; days: number; climbM?: number }

/** Map looks the tiles come in. */
export const MAP_STYLES = ['satellite', 'topo', 'street', 'dark'] as const;
export type MapStyle = (typeof MAP_STYLES)[number];

/** A stitched map picture: its served src, size, and where its top-left sits in world pixels at zoom z (scale: picture px per world px). */
export interface MapImage { src: string; width: number; height: number; z: number; x0: number; y0: number; scale: number }

/** Graphic props of the three map graphics (server-built; the graphic only draws). Positions are 0..1 of the map picture. */
export interface MapIntroProps {
  geo: 'map-intro';
  layers: Array<{ src: string; z: number }>;
  /** zoom of the first and last layer */
  z0: number;
  z1: number;
  coords: string;
  filmed: string;
  /** the place a moment */
  credit: string;
}

export interface RouteProps {
  geo: 'trek-route' | 'trip-route';
  map: { src: string; width: number; height: number };
  /** the route on the picture, 0..1 */
  route: Array<[number, number]>;
  /** metres along the route at each point */
  along: number[];
  /** the stops on the picture with where along the route they fall (metres) */
  stops: Array<{ x: number; y: number; at: number }>;
  totalM: number;
  /** trek: heights along the route (metres, one per route point), and the climb */
  heights?: number[];
  gain?: number;
  top?: number;
  low?: number;
  /** where the route came from, for the notes */
  source: 'gpx' | 'clips' | 'roads' | 'trails';
  credit: string;
}
