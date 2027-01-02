// RS-1320: masks and boxes of an object named in words, over a span of a video or a photo (objectMatte.py: Grounding DINO
// and SAM 2.1, in their own Python environment under ~/.reelsmith/objects). The masks are saved beside the source in the
// person mattes' chunk format, one set per object and span, and made once.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ffmpegBin } from '../media-binaries.ts';
import { HDR_TO_SDR_FILTERS, probeVideo } from '../media-normalization.ts';
import { CHUNK, CHUNK_COLS, CHUNK_ROWS, matteChunkName, matteFrameCount, matteIndexName, matteRate, matteTileSize, MATTE_RULE, type PersonMatteMeta } from '../../shared/reelsmith/personMatte.ts';
import { outlineOf, type ObjectBox, type ObjectModelStatus, type ObjectTrack, type ObjectTrackRequest, type SolidPiece } from '../../shared/reelsmith/objectTrack.ts';
import { loadSharp } from './depthMap.ts';
import { runModel, withModelLock } from './modelRun.ts';
import { chunkAtlas } from './personMatte.ts';
import { findUv } from './songStructure.ts';

export const OBJECT_PACKAGES = ['torch==2.16.0', 'torchvision==0.29.2', 'transformers==5.27.1', 'pillow', 'numpy', 'scipy'];
const MODEL = 'grounding-dino-base + sam2.1-hiera-base-plus';
/** Bumped when the way masks are made changes, so saved ones are made again. */
const RULE = 4;
/** The same for solid pieces only. */
const SOLID_RULE = 1;
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'objectMatte.py');
/** A join needs a second or two of an object, never a whole clip. */
export const MAX_TRACK_SEC = 8;
const INPUT_EDGE = 1024;
/** The tracker takes 0.27 s a frame (172 s of a 209 s build): a long span at 60 fps is followed on every second frame and
 *  the masks between are mixed from their neighbours (97-99% the same). Short spans are fast zooms, where that fell to 83%. */
export const trackStep = (rate: number, frames: number): number => (rate >= 50 && frames >= 48 ? 2 : 1);

export interface ObjectModelDirs { root: string; venv: string; python: string; hf: string }
export function objectModelDirs(root = join(homedir(), '.reelsmith', 'objects')): ObjectModelDirs {
  const venv = join(root, 'venv');
  return { root, venv, python: join(venv, 'bin', 'python'), hf: join(root, 'hf') };
}

export function objectModelInstalled(d = objectModelDirs()): boolean {
  if (process.env.OPENCHATCUT_OBJECT_MODEL === 'off' || !existsSync(d.python)) return false;
  try { return (JSON.parse(readFileSync(join(d.root, 'installed.json'), 'utf8')) as { model?: string }).model === MODEL; } catch { return false; }
}

const env = (d: ObjectModelDirs, offline: boolean) => ({ ...process.env, PYTHONNOUSERSITE: '1', HF_HOME: d.hf, TOKENIZERS_PARALLELISM: 'false', PYTORCH_ENABLE_MPS_FALLBACK: '1', ...(offline ? { HF_HUB_OFFLINE: '1' } : {}) });
const run = (cmd: string, args: string[], timeout = 30 * 60_000) => new Promise<void>((resolve, reject) => {
  execFile(cmd, args, { timeout, maxBuffer: 32 << 20 }, (error, _out, stderr) => (error ? reject(new Error(`${basename(cmd)} failed: ${(stderr || error.message).trim().split('\n').slice(-3).join(' ')}`)) : resolve()));
});

const state: { installing?: Promise<void>; note?: string; error?: string } = {};
export function objectModelStatus(d = objectModelDirs()): ObjectModelStatus {
  if (state.installing) return { state: 'installing', ...(state.note ? { note: state.note } : {}) };
  if (objectModelInstalled(d)) return { state: 'installed' };
  return state.error ? { state: 'error', note: state.error } : { state: 'absent' };
}

export function installObjectModel(d = objectModelDirs()): Promise<void> {
  if (state.installing) return state.installing;
  state.error = undefined;
  state.installing = (async () => {
    const uv = findUv();
    if (!uv) throw new Error('uv is needed to install the object model: run `brew install uv`, then try again');
    mkdirSync(d.root, { recursive: true });
    state.note = 'creating the Python environment';
    if (!existsSync(d.python)) await run(uv, ['venv', '-q', '-p', '3.12', d.venv]);
    state.note = 'installing PyTorch';
    await run(uv, ['pip', 'install', '-q', '-p', d.python, ...OBJECT_PACKAGES]);
    state.note = 'downloading the object models (about 1.3 GB)';
    await runModel(d.python, ['-I', SCRIPT], { env: env(d, false), input: JSON.stringify({ op: 'prepare' }), timeoutMs: 60 * 60_000 });
    writeFileSync(join(d.root, 'installed.json'), JSON.stringify({ packages: OBJECT_PACKAGES, model: MODEL, at: new Date().toISOString() }));
  })().catch((e: unknown) => { state.error = e instanceof Error ? e.message : String(e); throw e; })
    .finally(() => { state.installing = undefined; state.note = undefined; });
  return state.installing;
}

export interface TrackAsk { phrase: string; fromSec: number; toSec: number; rate: number; box?: ObjectBox; atSec?: number; solid?: SolidPiece }
interface Raw { seed?: number; missing?: boolean; score: number; fill?: number; boxes?: Array<ObjectBox | null>; error?: string }
interface Saved { track: Omit<ObjectTrack, 'src'>; sourceSize: number; sourceMtimeMs: number }

type Infer = (requests: object[]) => Promise<Raw[]>;
async function inferTracks(requests: object[], d: ObjectModelDirs): Promise<Raw[]> {
  if (!requests.length) return [];
  const stdout = await withModelLock((fd) => runModel(d.python, ['-I', SCRIPT], { env: env(d, true), input: JSON.stringify({ op: 'tracks', tracks: requests }), timeoutMs: 15 * 60_000, fd }));
  return (JSON.parse(stdout.trim().split('\n').pop() ?? '{}') as { tracks?: Raw[] }).tracks ?? [];
}

/** One model run for several files: each file's request waits until every file has asked or finished without asking. */
function together(files: number, run: Infer): { infer: Infer; done: () => void } {
  let open = files;
  const waiting: Array<{ requests: object[]; resolve: (r: Raw[]) => void; reject: (e: unknown) => void }> = [];
  const settle = () => {
    if (--open > 0 || !waiting.length) return;
    run(waiting.flatMap((w) => w.requests)).then((all) => { let at = 0; for (const w of waiting) { w.resolve(all.slice(at, at + w.requests.length)); at += w.requests.length; } }, (e: unknown) => { for (const w of waiting) w.reject(e); });
  };
  return { infer: (requests) => new Promise((resolve, reject) => { waiting.push({ requests, resolve, reject }); settle(); }), done: settle };
}

/** The object's masks and boxes over the span, each made once. `error` says why there is none (not found, not installed). */
export async function objectTracksFor(file: string, asks: TrackAsk[], outputDir = dirname(file), sourceName = basename(file), d = objectModelDirs(), infer: Infer = (r) => inferTracks(r, d)): Promise<Array<(Omit<ObjectTrack, 'src'> & { name: string; cached: boolean }) | { error: string }>> {
  if (!objectModelInstalled(d)) return asks.map(() => ({ error: 'the object model is not installed' }));
  const image = /\.(jpe?g|png|webp|heic)$/i.test(file);
  const probe = await probeVideo(file);
  const source = await stat(file);
  const { tileWidth, tileHeight } = matteTileSize(probe.width, probe.height);
  const jobs = asks.map((a) => {
    const rate = image ? 1 : matteRate(a.rate, probe.avgFrameRate ?? probe.nominalFrameRate);
    const frames = image ? 1 : matteFrameCount(probe.duration, rate);
    const first = image ? 0 : Math.min(frames - 1, Math.max(0, Math.floor(a.fromSec * rate) - 3));
    const last = image ? 0 : Math.min(frames - 1, Math.ceil(Math.min(a.toSec, a.fromSec + MAX_TRACK_SEC) * rate) + 3);
    const phrase = a.phrase.trim().toLowerCase();
    const id = createHash('sha1').update(JSON.stringify([phrase, first, last, rate, a.box ?? null, a.atSec ?? null, MODEL, RULE, ...(a.solid ? ['solid', SOLID_RULE, a.solid.with, a.solid.without, ...(a.solid.opening ? ['opening'] : [])] : [])])).digest('hex').slice(0, 12);
    const name = matteIndexName(`${sourceName}.obj-${id}`, rate);
    return { a, rate, frames, first, last, phrase, name, index: join(outputDir, name), track: join(outputDir, `${name}.track`) };
  });
  const saved = async (j: typeof jobs[number]): Promise<(Omit<ObjectTrack, 'src'> & { name: string; cached: boolean }) | null> => {
    if (!existsSync(j.index) || !existsSync(j.track)) return null;
    const s = JSON.parse(await readFile(j.track, 'utf8')) as Saved;
    return s.sourceSize === source.size && s.sourceMtimeMs === Math.round(source.mtimeMs) ? { ...s.track, name: j.name, cached: true } : null;
  };
  const out: Array<Awaited<ReturnType<typeof saved>> | { error: string }> = await Promise.all(jobs.map(saved));
  const todo = jobs.map((j, i) => ({ j, i })).filter(({ i }) => !out[i]);
  if (!todo.length) return out as never;
  const work = await mkdtemp(join(tmpdir(), 'rs-object-'));
  try {
    const s = INPUT_EDGE / Math.max(probe.width, probe.height, INPUT_EDGE);
    const size = [probe.width, probe.height].map((v) => Math.max(2, Math.round((v * s) / 2) * 2));
    const requests = await Promise.all(todo.map(async ({ j }, k) => {
      const dir = join(work, String(k));
      mkdirSync(dir);
      await run(ffmpegBin(), ['-v', 'error', ...(image ? [] : ['-ss', (j.first / j.rate).toFixed(6)]), '-i', file, '-an', '-vf', [...(probe.hdr ? HDR_TO_SDR_FILTERS : []), ...(image ? [] : [`fps=${j.rate}`]), `scale=${size[0]}:${size[1]}:flags=area`].join(','),
        '-frames:v', String(j.last - j.first + 1), '-start_number', '0', '-q:v', '2', join(dir, '%05d.jpg')], 120_000);
      const count = (await readdir(dir)).length;
      return { dir, count, phrase: j.phrase, step: trackStep(j.rate, count), width: tileWidth, height: tileHeight, out: join(work, `${k}.raw`), ...(j.a.solid ? { solid: true, ...j.a.solid, share: [file, j.first, j.last, j.rate].join('|') } : {}), ...(j.a.box ? { box: j.a.box } : {}), ...(j.a.atSec !== undefined ? { seed: Math.min(count - 1, Math.max(0, Math.round(j.a.atSec * j.rate) - j.first)) } : {}) };
    }));
    const raw = await infer(requests);
    const sharp = await loadSharp();
    await Promise.all(todo.map(async ({ j, i }, k) => {
      const r = raw[k];
      if (!r || r.error) { out[i] = { error: r?.error ?? 'the object model returned nothing' }; return; }
      if (r.missing || !r.boxes?.some(Boolean)) { out[i] = { error: `"${j.phrase}" was not found in the shot (best guess ${Math.round(r.score * 100)}%)` }; return; }
      const bytes = await readFile(requests[k]!.out);
      const tile = tileWidth * tileHeight, blank = new Uint8Array(tile);
      const mask = (frame: number) => {
        const at = Math.min(requests[k]!.count - 1, frame - j.first);
        return frame < j.first || frame > j.last ? blank : new Uint8Array(bytes.buffer, bytes.byteOffset + at * tile, tile);
      };
      const chunks: number[] = [];
      for (let c = Math.floor(j.first / CHUNK); c <= Math.floor(j.last / CHUNK); c += 1) chunks.push(c);
      await Promise.all(chunks.map(async (c) => {
        const atlas = chunkAtlas(Array.from({ length: CHUNK }, (_, n) => mask(c * CHUNK + n)), tileWidth, tileHeight);
        const to = matteChunkName(j.index, c), temp = `${to}.${process.pid}.tmp.png`;
        await sharp(atlas.data, { raw: { width: atlas.width, height: atlas.height, channels: 1 } }).png().toFile(temp);
        await rename(temp, to);
      }));
      const meta: PersonMatteMeta = { version: 1, rule: MATTE_RULE, rate: j.rate, frames: j.frames, tileWidth, tileHeight, cols: CHUNK_COLS, rows: CHUNK_ROWS, chunks, sourceSize: source.size, sourceMtimeMs: Math.round(source.mtimeMs) };
      const shown = r.boxes[r.seed ?? 0] ? r.seed ?? 0 : r.boxes.findIndex(Boolean);
      const track = { phrase: j.phrase, rate: j.rate, fromFrame: j.first, boxes: r.boxes, score: r.score, fill: r.fill ?? 0.78, outline: outlineOf(mask(j.first + shown), tileWidth, tileHeight, r.boxes[shown]!) };
      await writeFile(j.track, JSON.stringify({ track, sourceSize: source.size, sourceMtimeMs: Math.round(source.mtimeMs) } satisfies Saved));
      await writeFile(j.index, JSON.stringify(meta));
      out[i] = { ...track, name: j.name, cached: false };
    }));
    return out as never;
  } finally { await rm(work, { recursive: true, force: true }); }
}

export interface ObjectSeen { phrase: string; score: number; box: ObjectBox }
/** RS-1320: which of the named things are really in these moments, and where: a look before a join is planned on them. */
export async function findObjects(looks: Array<{ file: string; atSec: number; phrases: string[] }>, d = objectModelDirs()): Promise<ObjectSeen[][]> {
  if (!objectModelInstalled(d)) throw new Error('the object model is not installed');
  const work = await mkdtemp(join(tmpdir(), 'rs-look-'));
  try {
    const frames = await Promise.all(looks.map(async (l, i) => {
      const probe = await probeVideo(l.file), out = join(work, `${i}.jpg`);
      await run(ffmpegBin(), ['-v', 'error', ...(l.atSec > 0 ? ['-ss', String(l.atSec)] : []), '-i', l.file, '-frames:v', '1', '-vf', [...(probe.hdr ? HDR_TO_SDR_FILTERS : []), 'scale=1024:1024:force_original_aspect_ratio=decrease'].join(','), '-q:v', '2', out], 60_000);
      return { file: out, phrases: l.phrases };
    }));
    const stdout = await withModelLock((fd) => runModel(d.python, ['-I', SCRIPT], { env: env(d, true), input: JSON.stringify({ op: 'find', frames }), timeoutMs: 5 * 60_000, fd }));
    const { found } = JSON.parse(stdout.trim().split('\n').pop() ?? '{}') as { found: Array<ObjectSeen & { frame: number }> };
    return looks.map((_, i) => found.filter((f) => f.frame === i).map(({ phrase, score, box }) => ({ phrase, score, box })));
  } finally { await rm(work, { recursive: true, force: true }); }
}

/** Every request of a build, in one model run; answers in the order asked. */
export async function objectTracks(requests: ObjectTrackRequest[], where: (src: string) => { file: string; dir?: string; name?: string } | { error: string }, srcOf: (name: string) => string): Promise<Array<ObjectTrack | { error: string }>> {
  const out: Array<ObjectTrack | { error: string }> = requests.map(() => ({ error: 'not tracked' }));
  const d = objectModelDirs(), sources = [...new Set(requests.map((r) => r.src))];
  const one = together(sources.length, (r) => inferTracks(r, d));
  await Promise.all(sources.map(async (src) => {
    let asked = false;
    const mine = requests.map((r, i) => ({ r, i })).filter((x) => x.r.src === src);
    const at = where(src);
    if ('error' in at) { one.done(); for (const { i } of mine) out[i] = at; return; }
    const got = await objectTracksFor(at.file, mine.map((x) => x.r), at.dir, at.name, d, (r) => { asked = true; return one.infer(r); }).catch((e: unknown) => mine.map(() => ({ error: e instanceof Error ? e.message : String(e) })));
    // everything was saved already (or failed before the model): the others need not wait for this file
    if (!asked) one.done();
    mine.forEach(({ i }, k) => {
      const g = got[k]!;
      if ('error' in g) { out[i] = g; return; }
      const { name, cached: _cached, ...track } = g;
      out[i] = { ...track, src: srcOf(name) };
    });
  }));
  return out;
}
