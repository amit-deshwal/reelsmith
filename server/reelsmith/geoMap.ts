// RS-1284: map and trek graphics, the server half. Reads where each clip was filmed (QuickTime/Android location tags,
// a photo's EXIF GPS), a GPX file the user named, map tiles (satellite, topo, street or dark, downloaded once to
// ~/.reelsmith/maps and kept), Terrarium elevation tiles for the climb, and the road or trail between stops
// (routing.openstreetmap.de, kept too). It stitches the map pictures into the uploads folder and returns the props the
// director's map graphics draw (shared/reelsmith/geoMap.ts). Only places, never names or people, leave this Mac.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { ffprobeBin } from '../media-binaries.ts';
import {
  TILE, climbOf, coordText, cumulativeM, exifGps, filmedText, fitZoom, keepStops, parseGpx, parseIso6709, parseTagTime, resample, smoothHeights, stopsOf, terrarium, worldPx,
  type ClipGeo, type GeoPoint, type MapIntroProps, type MapStyle, type PlacesSummary, type RouteProps,
} from '../../shared/reelsmith/geoMap.ts';

const run = promisify(execFile);

export const mapsDir = () => process.env.REELSMITH_MAPS_DIR || join(homedir(), '.reelsmith', 'maps');
const UA = 'Reelsmith/0.1 (personal reel editor; map graphics)';

interface Provider { url: (z: number, x: number, y: number) => string; maxZ: number; credit: string; ext: string }
const SUB = (x: number, y: number) => 'abc'[(x + y) % 3]!;
export const PROVIDERS: Record<MapStyle, Provider> = {
  satellite: { url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`, maxZ: 17, credit: 'Esri, Maxar, Earthstar Geographics', ext: 'jpg' },
  topo: { url: (z, x, y) => `https://${SUB(x, y)}.tile.opentopomap.org/${z}/${x}/${y}.png`, maxZ: 17, credit: '© OpenStreetMap contributors, SRTM · OpenTopoMap', ext: 'png' },
  street: { url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, maxZ: 18, credit: '© OpenStreetMap contributors', ext: 'png' },
  // the street map darkened here (Carto's dark tiles now need a key)
  dark: { url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, maxZ: 18, credit: '© OpenStreetMap contributors', ext: 'png' },
};
/** The tile folder a look reads from (dark is the street map, darkened when stitched). */
const tileSet = (style: MapStyle | 'terrain') => (style === 'dark' ? 'street' : style);

// sharp ships with transformers.js; its typings do not resolve through its package exports, so the calls used here
interface SharpImage {
  composite(layers: Array<{ input: Buffer; left: number; top: number }>): SharpImage;
  extract(o: { left: number; top: number; width: number; height: number }): SharpImage;
  resize(o: { width: number; height: number; fit: 'fill' }): SharpImage;
  removeAlpha(): SharpImage;
  negate(o?: { alpha: boolean }): SharpImage;
  modulate(o: { brightness?: number; saturation?: number; hue?: number }): SharpImage;
  linear(a: number, b: number): SharpImage;
  raw(): SharpImage;
  png(): SharpImage;
  jpeg(o: { quality: number }): SharpImage;
  toBuffer(): Promise<Buffer>;
  toBuffer(o: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number; channels: number } }>;
  toFile(path: string): Promise<unknown>;
  metadata(): Promise<{ width?: number; height?: number; exif?: Buffer }>;
}
type Sharp = (input?: string | Buffer | { create: { width: number; height: number; channels: 3; background: string } }) => SharpImage;
const loadSharp = async (): Promise<Sharp> => ((await import('sharp' as string)) as { default: Sharp }).default;

// ---------- where each clip was filmed ----------

const geoCache = new Map<string, Promise<ClipGeo | null>>();

/** A clip's (or photo's) GPS place and filming time; null when it has none. Cached per file version. */
export async function clipGeo(file: string): Promise<ClipGeo | null> {
  const { mtimeMs, size } = await stat(file);
  const key = `${file}|${mtimeMs}|${size}`;
  let work = geoCache.get(key);
  if (!work) {
    work = readClipGeo(file).catch(() => null);
    geoCache.set(key, work);
  }
  return work;
}

async function readClipGeo(file: string): Promise<ClipGeo | null> {
  if (/\.(jpe?g|heic|heif|png|tiff?)$/i.test(extname(file))) {
    const sharp = await loadSharp();
    return exifGps((await sharp(file).metadata()).exif);
  }
  const { stdout } = await run(ffprobeBin(), ['-v', 'error', '-show_entries', 'format_tags', '-of', 'json', file], { maxBuffer: 1 << 22, timeout: 20_000 });
  const tags = ((JSON.parse(stdout) as { format?: { tags?: Record<string, string> } }).format?.tags ?? {}) as Record<string, string>;
  const lower = Object.fromEntries(Object.entries(tags).map(([k, v]) => [k.toLowerCase(), v]));
  const p = parseIso6709(lower['com.apple.quicktime.location.iso6709'] ?? lower.location ?? lower['location-eng']);
  if (!p) return null;
  const local = lower['com.apple.quicktime.creationdate'];
  const t = Number.isFinite(parseTagTime(local)) ? parseTagTime(local) : parseTagTime(lower.creation_time);
  return { ...p, ...(local ? { local } : {}), ...(Number.isFinite(t) ? { t } : {}) };
}

// ---------- tiles, kept on disk ----------

let inFlight = 0;
const waiting: Array<() => void> = [];
async function limited<T>(work: () => Promise<T>, max = 6): Promise<T> {
  if (inFlight >= max) await new Promise<void>((r) => waiting.push(r));
  inFlight += 1;
  try { return await work(); } finally { inFlight -= 1; waiting.shift()?.(); }
}

async function download(url: string): Promise<Buffer> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
      if (res.status === 404) throw Object.assign(new Error(`not found: ${url}`), { missing: true });
      if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
      // a provider that wants a key answers with a watermark tile ("API KEY REQUIRED"), not an error
      if (/^"?wm-/.test(res.headers.get('etag') ?? '')) throw Object.assign(new Error(`${new URL(url).host} wants an API key`), { missing: true });
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      last = e;
      if ((e as { missing?: boolean }).missing) throw e;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    } finally { clearTimeout(timer); }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

let fetchBytes = download;
/** Tests: answer downloads (tiles, routes) without the network. */
export function setMapFetcher(f: ((url: string) => Promise<Buffer>) | null): void { fetchBytes = f ?? download; }

/** One map tile (256 px), from the disk cache or downloaded once; null for a tile the provider does not have. */
export async function tile(style: MapStyle | 'terrain', z: number, x: number, y: number): Promise<Buffer | null> {
  const n = 2 ** z;
  x = ((x % n) + n) % n;
  if (y < 0 || y >= n) return null;
  const ext = style === 'terrain' ? 'png' : PROVIDERS[style].ext;
  const file = join(mapsDir(), 'tiles', tileSet(style), String(z), String(x), `${y}.${ext}`);
  if (existsSync(file)) return readFile(file);
  const url = style === 'terrain' ? `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png` : PROVIDERS[style].url(z, x, y);
  try {
    const buf = await limited(() => fetchBytes(url));
    mkdirSync(join(file, '..'), { recursive: true });
    await writeFile(file, buf);
    return buf;
  } catch (e) {
    if ((e as { missing?: boolean }).missing) return null;
    throw e;
  }
}

/**
 * A map picture: the w x h world pixels (at zoom z, 256-px tiles) whose top-left is (x0, y0), drawn from tiles of zoom
 * z and saved as an outW x outH JPEG in `dir`. The name is made from what it shows, so the same map is made once.
 */
export async function stitch(style: MapStyle, z: number, x0: number, y0: number, w: number, h: number, outW: number, outH: number, dir: string): Promise<string> {
  const name = `map-${createHash('sha1').update(JSON.stringify([style, z, Math.round(x0), Math.round(y0), Math.round(w), Math.round(h), outW, outH])).digest('hex').slice(0, 16)}.jpg`;
  const out = join(dir, name);
  if (existsSync(out)) return name;
  const sharp = await loadSharp();
  const tx0 = Math.floor(x0 / TILE), ty0 = Math.floor(y0 / TILE), tx1 = Math.floor((x0 + w - 1) / TILE), ty1 = Math.floor((y0 + h - 1) / TILE);
  const canvasW = (tx1 - tx0 + 1) * TILE, canvasH = (ty1 - ty0 + 1) * TILE;
  const jobs: Array<Promise<{ input: Buffer; left: number; top: number } | null>> = [];
  for (let ty = ty0; ty <= ty1; ty += 1) for (let tx = tx0; tx <= tx1; tx += 1) {
    jobs.push(tile(style, z, tx, ty).then(async (b) => (b ? { input: await sharp(b).resize({ width: TILE, height: TILE, fit: 'fill' }).png().toBuffer(), left: (tx - tx0) * TILE, top: (ty - ty0) * TILE } : null)));
  }
  const layers = (await Promise.all(jobs)).filter((l): l is { input: Buffer; left: number; top: number } => !!l);
  const bg = style === 'dark' ? '#0e0e10' : style === 'satellite' ? '#0b1a2a' : '#aad3df';
  const whole = await sharp({ create: { width: canvasW, height: canvasH, channels: 3, background: bg } }).composite(layers).png().toBuffer();
  const left = Math.round(x0 - tx0 * TILE), top = Math.round(y0 - ty0 * TILE);
  const picture = style === 'dark' ? sharp(await sharp(whole).negate({ alpha: false }).modulate({ hue: 180, saturation: 0.35, brightness: 0.95 }).linear(0.8, 6).png().toBuffer()) : sharp(whole);
  await picture.extract({ left, top, width: Math.min(canvasW - left, Math.round(w)), height: Math.min(canvasH - top, Math.round(h)) })
    .resize({ width: outW, height: outH, fit: 'fill' }).removeAlpha().jpeg({ quality: 88 }).toFile(out);
  return name;
}

// ---------- heights ----------

const TERRAIN_Z = 13;
const terrainTiles = new Map<string, Promise<{ data: Buffer; w: number } | null>>();
async function terrainTile(x: number, y: number) {
  const key = `${x}/${y}`;
  let t = terrainTiles.get(key);
  if (!t) {
    t = tile('terrain', TERRAIN_Z, x, y).then(async (b) => {
      if (!b) return null;
      const r = await (await loadSharp())(b).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      return { data: r.data, w: r.info.width };
    });
    if (terrainTiles.size > 64) terrainTiles.delete(terrainTiles.keys().next().value!);
    terrainTiles.set(key, t);
  }
  return t;
}

/** Ground height (metres) at each place, from Terrarium tiles (SRTM and others; ~20 m a pixel at zoom 13), bilinear. */
export async function heightsAt(points: readonly GeoPoint[]): Promise<number[]> {
  return Promise.all(points.map(async (p) => {
    const [wx, wy] = worldPx(p.lat, p.lon, TERRAIN_Z);
    const px = wx - 0.5, py = wy - 0.5;
    const fx = Math.floor(px), fy = Math.floor(py);
    const at = async (X: number, Y: number) => {
      const t = await terrainTile(Math.floor(X / TILE), Math.floor(Y / TILE));
      if (!t) return NaN;
      const i = ((Y % TILE) * t.w + (X % TILE)) * 3;
      return terrarium(t.data[i]!, t.data[i + 1]!, t.data[i + 2]!);
    };
    const [a, b, c, d] = await Promise.all([at(fx, fy), at(fx + 1, fy), at(fx, fy + 1), at(fx + 1, fy + 1)]);
    const qx = px - fx, qy = py - fy;
    return (a! * (1 - qx) + b! * qx) * (1 - qy) + (c! * (1 - qx) + d! * qx) * qy;
  }));
}

// ---------- the road or trail between stops ----------

/** The road (car) or path (foot) through the stops in order, from OSRM on routing.openstreetmap.de; null when it cannot be found. */
export async function routeVia(stops: readonly GeoPoint[], profile: 'car' | 'foot'): Promise<GeoPoint[] | null> {
  if (stops.length < 2) return null;
  const coords = stops.map((s) => `${s.lon.toFixed(5)},${s.lat.toFixed(5)}`).join(';');
  const file = join(mapsDir(), 'routes', `${profile}-${createHash('sha1').update(coords).digest('hex').slice(0, 16)}.json`);
  let body: string;
  if (existsSync(file)) body = readFileSync(file, 'utf8');
  else {
    try {
      body = (await limited(() => fetchBytes(`https://routing.openstreetmap.de/routed-${profile}/route/v1/driving/${coords}?overview=full&geometries=geojson`))).toString('utf8');
    } catch { return null; }
    mkdirSync(join(file, '..'), { recursive: true });
    await writeFile(file, body);
  }
  const r = JSON.parse(body) as { code?: string; routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }> };
  const line = r.code === 'Ok' ? r.routes?.[0]?.geometry?.coordinates : undefined;
  return line && line.length >= 2 ? line.map(([lon, lat]) => ({ lat, lon })) : null;
}

// ---------- the graphics ----------

export interface GeoClip { file: string; id?: string }
export interface GeoGraphicRequest {
  graphic: 'map-intro' | 'trek-route' | 'trip-route';
  clips: GeoClip[];
  width: number;
  height: number;
  style?: MapStyle;
  /** a GPX file the user named (trek-route, trip-route) */
  gpx?: string;
  /** 'straight' joins the stops with straight lines instead of the road or trail */
  follow?: 'roads' | 'straight';
  /** map-intro: the clip (index in clips) whose place it zooms to; default the first filmed */
  at?: number;
  /** folder the map pictures go in (the uploads folder) */
  dir: string;
  /** how the graphic reaches a picture saved in dir (default its file name) */
  srcOf?: (name: string) => string;
}

export interface GeoGraphicResult { props: MapIntroProps | RouteProps; files: string[]; notes: string[] }

const DEFAULT_STYLE: Record<GeoGraphicRequest['graphic'], MapStyle> = { 'map-intro': 'satellite', 'trek-route': 'topo', 'trip-route': 'dark' };

export async function geoGraphic(req: GeoGraphicRequest): Promise<GeoGraphicResult> {
  const style = req.style ?? DEFAULT_STYLE[req.graphic];
  const provider = PROVIDERS[style];
  const geos = await Promise.all(req.clips.map((c) => clipGeo(c.file).catch(() => null)));
  const placed = geos.map((g, i) => ({ g, i })).filter((x): x is { g: ClipGeo; i: number } => !!x.g);
  const notes: string[] = [];
  const W = req.width, H = req.height;
  const srcOf = req.srcOf ?? ((n: string) => n);

  if (req.graphic === 'map-intro') {
    const pick = req.at !== undefined && geos[req.at] ? { g: geos[req.at]!, i: req.at } : placed.slice().sort((a, b) => (a.g.t ?? 0) - (b.g.t ?? 0))[0];
    if (!pick) throw new Error('none of the clips has a GPS place (location services were off, or the files were sent through an app that strips it)');
    const z1 = Math.min(provider.maxZ, 15), z0 = 3;
    const zs: number[] = [];
    for (let z = z1; z >= z0; z -= 2) zs.unshift(z);
    if (zs[0] !== z0) zs.unshift(z0);
    const layers = await Promise.all(zs.map(async (z) => {
      const [cx, cy] = worldPx(pick.g.lat, pick.g.lon, z);
      // each layer covers the frame at its own zoom, 1.5x the frame's pixels so it stays sharp while it grows
      const name = await stitch(style, z, cx - W / 2, cy - H / 2, W, H, Math.round(W * 1.5), Math.round(H * 1.5), req.dir);
      return { src: srcOf(name), z, name };
    }));
    return {
      props: { geo: 'map-intro', layers: layers.map(({ src, z }) => ({ src, z })), z0: zs[0]!, z1: zs.at(-1)!, coords: coordText(pick.g.lat, pick.g.lon), filmed: filmedText(pick.g.local), credit: provider.credit },
      files: layers.map((l) => l.name), notes,
    };
  }

  const trek = req.graphic === 'trek-route';
  let route: GeoPoint[];
  let stops: GeoPoint[];
  let source: RouteProps['source'];
  if (req.gpx) {
    const track = parseGpx(readFileSync(req.gpx, 'utf8'));
    if (track.length < 2) throw new Error('the GPX file has no track points');
    route = resample(track, trek ? 10 : 40, 900);
    // the stops are where the clips were filmed, on the track; with no clip places, the start and the end
    const near = (p: GeoPoint) => route.reduce((best, q) => (Math.hypot(q.lat - p.lat, q.lon - p.lon) < Math.hypot(best.lat - p.lat, best.lon - p.lon) ? q : best), route[0]!);
    stops = placed.length >= 2 ? keepStops(stopsOf(placed.map((x) => x.g), trek ? 150 : 400), 6).map(near) : [route[0]!, route.at(-1)!];
    source = 'gpx';
  } else {
    if (placed.length < 2) throw new Error(`only ${placed.length} clip${placed.length === 1 ? ' has' : 's have'} a GPS place; a route needs two or more (or a GPX file: params.gpx)`);
    stops = keepStops(stopsOf(placed.map((x) => x.g), trek ? 150 : 400), 6);
    if (stops.length < 2) throw new Error(`every clip was filmed within ${trek ? 150 : 400} m of the others: one place, no route; use map-intro`);
    const straight = stops.slice();
    const followed = req.follow === 'straight' ? null : await routeVia(stops, trek ? 'foot' : 'car');
    const crow = cumulativeM(straight).at(-1)!;
    const roadM = followed ? cumulativeM(followed).at(-1)! : 0;
    // a detour far longer than the straight line means the router went round something (no path mapped there)
    if (followed && roadM <= crow * (trek ? 2.2 : 3)) { route = followed; source = trek ? 'trails' : 'roads'; }
    else {
      if (followed) notes.push(`the ${trek ? 'trail' : 'road'} found was ${(roadM / crow).toFixed(1)}x the straight line, so the stops are joined straight`);
      else if (req.follow !== 'straight') notes.push(`no ${trek ? 'trail' : 'road'} found between the stops; joined straight`);
      route = straight; source = 'clips';
    }
    route = resample(route, trek ? 10 : 40, 900);
  }

  // heights: the GPX's own, else the ground under the route (a phone's GPS height is too rough for a climb)
  let heights: number[] | undefined;
  if (trek) {
    const own = route.every((p) => p.ele !== undefined) ? route.map((p) => p.ele!) : null;
    // rounded as the graphic gets them, so its running climb ends on the same number
    heights = smoothHeights(own ?? await heightsAt(route), own ? 1 : 2).map((e) => Math.round(e));
  }

  // the view: the route fills the map area (a trek leaves the lower part for its height curve)
  const z0 = route.map((p) => worldPx(p.lat, p.lon, 0));
  const box0 = { x0: Math.min(...z0.map((p) => p[0])), y0: Math.min(...z0.map((p) => p[1])), x1: Math.max(...z0.map((p) => p[0])), y1: Math.max(...z0.map((p) => p[1])) };
  const area = trek ? { w: W * 0.86, h: H * 0.42, cy: 0.36 } : { w: W * 0.84, h: H * 0.56, cy: 0.45 };
  const zf = Math.min(provider.maxZ + 1, fitZoom(box0, area.w, area.h, 0.04));
  const zt = Math.max(2, Math.min(provider.maxZ, Math.ceil(zf)));
  const k = 2 ** (zt - zf);
  const cx = ((box0.x0 + box0.x1) / 2) * 2 ** zf, cy = ((box0.y0 + box0.y1) / 2) * 2 ** zf;
  // the frame at zoom zf, its top-left placed so the route's middle sits at (0.5, area.cy)
  const fx0 = cx - W / 2, fy0 = cy - H * area.cy;
  const outW = Math.round(W * 1.25), outH = Math.round(H * 1.25);
  const name = await stitch(style, zt, fx0 * k, fy0 * k, W * k, H * k, outW, outH, req.dir);
  const toPic = (p: GeoPoint): [number, number] => {
    const [x, y] = worldPx(p.lat, p.lon, zf);
    return [Math.round(((x - fx0) / W) * 10000) / 10000, Math.round(((y - fy0) / H) * 10000) / 10000];
  };
  const along = cumulativeM(route);
  const stopAt = (s: GeoPoint) => {
    let best = 0, bd = Infinity;
    route.forEach((q, i) => { const d = Math.hypot(q.lat - s.lat, q.lon - s.lon); if (d < bd) { bd = d; best = i; } });
    return Math.round(along[best]!);
  };
  const climb = heights ? climbOf(heights) : undefined;
  const props: RouteProps = {
    geo: req.graphic, map: { src: srcOf(name), width: outW, height: outH }, route: route.map(toPic), along: along.map((m) => Math.round(m)),
    stops: stops.map((s) => { const [x, y] = toPic(s); return { x, y, at: stopAt(s) }; }).sort((a, b) => a.at - b.at),
    totalM: Math.round(along.at(-1)!), source, credit: provider.credit,
    ...(heights && climb ? { heights: heights.map((h) => Math.round(h)), gain: climb.gain, top: climb.max, low: climb.min } : {}),
  };
  return { props, files: [name], notes };
}

/** Stage 1's line about the clips' places: how many have GPS, the stops, the spread and the days. */
export async function placesSummary(files: readonly string[]): Promise<PlacesSummary | null> {
  const geos = (await Promise.all(files.map((f) => clipGeo(f).catch(() => null)))).filter((g): g is ClipGeo => !!g);
  if (!geos.length) return null;
  const stops = stopsOf(geos, 400);
  let spread = 0;
  for (const a of geos) for (const b of geos) spread = Math.max(spread, Math.hypot((a.lat - b.lat) * 111, (a.lon - b.lon) * 111 * Math.cos((a.lat * Math.PI) / 180)));
  const days = new Set(geos.map((g) => (g.local ?? '').slice(0, 10)).filter(Boolean)).size;
  const eles = geos.map((g) => g.ele).filter((e): e is number => e !== undefined);
  const climbM = eles.length >= 2 ? Math.round(Math.max(...eles) - Math.min(...eles)) : undefined;
  return { withGps: geos.length, stops: stops.length, spreadKm: Math.round(spread * 10) / 10, days, ...(climbM !== undefined ? { climbM } : {}) };
}
