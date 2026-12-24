// RS-1282: the faces in a clip, and the people across clips. ffmpeg decodes a frame about every second (upright, SDR,
// long edge 1280), the rs-faces helper finds the faces and their five points with Apple Vision, each face is aligned to
// a 112x112 crop and ArcFace (a local ONNX model, ~137 MB, downloaded once to ~/.reelsmith/faces) turns it into a
// print. A clip's faces are cached by its content, so a new project of the same clips does not read them again (they
// were kept by path, and every import has a new one: 2026-12-22); grouping them into people is shared math
// (shared/reelsmith/facePeople.ts). Names the user gives are kept in <profile>/people.json with each person's print, so
// the same friends are named in the next project too.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { ffmpegBin } from '../media-binaries.ts';
import { HDR_TO_SDR_FILTERS, probeVideo } from '../media-normalization.ts';
import { alignedCrop, CROP, findPeople, headRoll, MIN_FACE, normalize, type ClipFaces, type FaceSeen, type PeopleResult } from '../../shared/reelsmith/facePeople.ts';
import { contentKey } from './featureDiskCache.ts';
import { facesHelper } from './facePeopleHelper.ts';
import { loadSharp } from './depthMap.ts';
import { frameJpeg } from './stillFrame.ts';

/** Bump when the reading changes, so cached faces are read again. */
const FACE_RULE = 4;
const INPUT_EDGE = 1280;
/** A frame about every second, at most this many a clip. */
const MAX_SAMPLES = 48;
const MODEL_URL = 'https://huggingface.co/onnx-community/arcface-onnx/resolve/main/arcface.onnx';
const MODEL_BYTES = 136_619_444;

export const facesDir = () => process.env.REELSMITH_FACES_DIR || join(homedir(), '.reelsmith', 'faces');
const modelPath = () => join(facesDir(), 'arcface.onnx');

export function faceModelInstalled(): boolean { return existsSync(modelPath()); }

let installing: Promise<void> | null = null;
/** Downloads the face model once (about 137 MB). */
export function installFaceModel(): Promise<void> {
  installing ??= (async () => {
    if (faceModelInstalled()) return;
    await mkdir(facesDir(), { recursive: true });
    const temp = `${modelPath()}.${process.pid}.part`;
    const res = await fetch(MODEL_URL);
    if (!res.ok || !res.body) throw new Error(`the face model could not be downloaded (${res.status})`);
    const file = createWriteStream(temp);
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) if (!file.write(chunk)) await new Promise<void>((r) => file.once('drain', () => r()));
    await new Promise<void>((resolve, reject) => file.end((e?: Error | null) => (e ? reject(e) : resolve())));
    if ((await stat(temp)).size !== MODEL_BYTES) { await rm(temp, { force: true }); throw new Error('the face model download was cut short'); }
    await rename(temp, modelPath());
  })().finally(() => { installing = null; });
  return installing;
}

type Session = { run: (feeds: Record<string, unknown>) => Promise<Record<string, { data: Float32Array; dims: number[] }>>; inputNames: string[]; outputNames: string[] };
type Ort = { InferenceSession: { create: (path: string, o?: object) => Promise<Session> }; Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown };
let session: Promise<{ ort: Ort; s: Session }> | null = null;
function arcface() {
  session ??= (async () => {
    const ort = (await import('onnxruntime-node' as string)) as unknown as Ort;
    const s = await ort.InferenceSession.create(modelPath(), { logSeverityLevel: 3, intraOpNumThreads: 4 });
    return { ort, s };
  })().catch((e) => { session = null; throw e; });
  return session;
}

/** Unit prints and their length before normalising (ArcFace's length is a quality signal: unreadable crops come out short). */
async function embed(crops: Float32Array[]): Promise<Array<{ emb: number[]; norm: number }>> {
  if (!crops.length) return [];
  const { ort, s } = await arcface();
  const out: Array<{ emb: number[]; norm: number }> = [];
  for (let i = 0; i < crops.length; i += 16) {
    const batch = crops.slice(i, i + 16);
    const data = new Float32Array(batch.length * CROP * CROP * 3);
    batch.forEach((c, k) => data.set(c, k * c.length));
    const r = await s.run({ [s.inputNames[0]!]: new ort.Tensor('float32', data, [batch.length, CROP, CROP, 3]) });
    const e = r[s.outputNames[0]!]!;
    const d = e.dims[1]!;
    for (let k = 0; k < batch.length; k++) {
      const v = e.data.subarray(k * d, (k + 1) * d);
      out.push({ emb: normalize(v).map((x) => Math.round(x * 1e4) / 1e4), norm: Math.round(Math.hypot(...v) * 100) / 100 });
    }
  }
  return out;
}

const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

export interface Raw { box: [number, number, number, number]; q: number; yaw?: number; pitch?: number; pts: Array<[number, number]> | null }

/** Faces of the sampled frames, one aligned crop for each face large enough to read. */
function readFrames(bin: string, file: string, hdr: boolean, step: number, count: number, width: number, height: number): Promise<{ w: number; h: number; frames: Array<{ t: number; raw: Raw[]; crops: Array<Float32Array | null> }> }> {
  const s = INPUT_EDGE / Math.max(width, height, INPUT_EDGE);
  const w = even(width * s), h = even(height * s);
  // sample and shrink before the tone map: the HDR filters at 4K cost ten times the rest
  const filters = [`fps=${1 / step}`, `scale=${w}:${h}:flags=area`, ...(hdr ? HDR_TO_SDR_FILTERS : []), 'format=bgra'];
  const hw = process.platform === 'darwin' && process.env.REELSMITH_ANALYSIS_HWACCEL !== '0' ? ['-hwaccel', 'videotoolbox'] : [];
  const args = ['-v', 'error', ...hw, '-i', file, '-an', '-sn', '-dn', '-vf', filters.join(','), '-frames:v', String(count), '-f', 'rawvideo', 'pipe:1'];
  return new Promise((resolve, reject) => {
    const decoder = spawn(ffmpegBin(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const helper = spawn(bin, [String(w), String(h)], { stdio: ['pipe', 'pipe', 'pipe'] });
    helper.stdin.on('error', () => {});
    const size = w * h * 4;
    // frames waiting for their line from the helper, in order
    const waiting: Buffer[] = [];
    const frames: Array<{ t: number; raw: Raw[]; crops: Array<Float32Array | null> }> = [];
    let pending: Buffer = Buffer.alloc(0), decodeErr = '', helperErr = '', failed: Error | null = null;
    decoder.stdout.on('data', (c: Buffer) => {
      pending = pending.length ? Buffer.concat([pending, c]) : c;
      while (pending.length >= size) {
        const f = Buffer.from(pending.subarray(0, size));
        pending = pending.subarray(size);
        waiting.push(f);
        if (!helper.stdin.write(f)) { decoder.stdout.pause(); helper.stdin.once('drain', () => decoder.stdout.resume()); }
      }
    });
    decoder.on('close', (code) => { if (code !== 0) failed ??= new Error(`face decode failed: ${decodeErr.trim().slice(-300)}`); helper.stdin.end(); });
    createInterface({ input: helper.stdout }).on('line', (line) => {
      const f = waiting.shift();
      if (!f) return;
      let raw: Raw[] = [];
      try { raw = JSON.parse(line) as Raw[]; } catch { failed ??= new Error(`rs-faces: bad line ${line.slice(0, 80)}`); }
      const px = new Uint8Array(f.buffer, f.byteOffset, f.length);
      frames.push({ t: frames.length * step, raw, crops: raw.map((r) => (r.pts && r.box[3] / h >= MIN_FACE ? alignedCrop(px, w, h, r.pts) : null)) });
    });
    decoder.stderr.on('data', (c: Buffer) => { decodeErr += c.toString(); });
    helper.stderr.on('data', (c: Buffer) => { helperErr += c.toString(); });
    decoder.on('error', (e) => { failed ??= e; });
    helper.on('error', (e) => { failed ??= e; });
    helper.on('close', (code) => {
      if (code !== 0) failed ??= new Error(helperErr.trim().split('\n').slice(-2).join(' ') || `rs-faces exited with ${code}`);
      if (failed) reject(failed); else resolve({ w, h, frames });
    });
  });
}

const cacheFile = async (file: string) => {
  const key = createHash('sha256').update(`${FACE_RULE}|${await contentKey(file)}`).digest('hex').slice(0, 24);
  return join(facesDir(), 'clips', `${key}.json`);
};

// one Vision job at a time (the Neural Engine is one)
let queue: Promise<unknown> = Promise.resolve();
export const serial = <T>(work: () => Promise<T>): Promise<T> => { const next = queue.then(work, work); queue = next.catch(() => {}); return next; };

/** The faces of one video (cached). `clip` is the id the result is filed under. */
export async function clipFaces(file: string, clip: string): Promise<ClipFaces> {
  const cache = await cacheFile(file);
  if (existsSync(cache)) {
    const c = JSON.parse(await readFile(cache, 'utf8')) as ClipFaces;
    return { ...c, clip };
  }
  return serial(async () => {
    const helper = await facesHelper();
    if ('error' in helper) throw new Error(helper.error);
    if (!faceModelInstalled()) await installFaceModel();
    const probe = await probeVideo(file);
    const seconds = probe.duration || 0;
    const step = Math.max(1, seconds / MAX_SAMPLES);
    const count = Math.max(1, Math.min(MAX_SAMPLES, Math.floor(seconds / step) || 1));
    const { w, h, frames } = await readFrames(helper.bin, file, probe.hdr === true, step, count, probe.width, probe.height);
    const crops = frames.flatMap((f) => f.crops.filter((c): c is Float32Array => !!c));
    const prints = await embed(crops);
    let k = 0;
    const faces: FaceSeen[] = [];
    for (const f of frames) {
      f.raw.forEach((r, i) => {
        const box: [number, number, number, number] = [r.box[0] / w, r.box[1] / h, r.box[2] / w, r.box[3] / h].map((v) => Math.round(v * 1e4) / 1e4) as never;
        const p = f.crops[i] ? prints[k++]! : null;
        const roll = r.pts ? headRoll(r.pts) : undefined;
        faces.push({
          t: Math.round(f.t * 100) / 100, box, q: Math.round(r.q * 1000) / 1000,
          ...(r.yaw !== undefined ? { yaw: r.yaw, pitch: r.pitch ?? 0 } : {}), ...(roll !== undefined ? { roll } : {}), emb: p?.emb ?? [], ...(p ? { norm: p.norm } : {}),
        });
      });
    }
    const out: ClipFaces = { clip, seconds, step, faces };
    await mkdir(dirname(cache), { recursive: true });
    await writeFile(`${cache}.tmp`, JSON.stringify(out));
    await rename(`${cache}.tmp`, cache);
    return out;
  });
}

export interface NamedPerson { name: string; centroid: number[] }

export const peopleFile = (profileDir: string) => join(profileDir, 'people.json');

export async function loadNamed(file: string): Promise<NamedPerson[]> {
  try { const j = JSON.parse(await readFile(file, 'utf8')) as { people?: NamedPerson[] }; return Array.isArray(j.people) ? j.people : []; } catch { return []; }
}

/** Saves (or renames, or with an empty name forgets) the name of a person whose print is `centroid`. */
export async function nameFace(file: string, name: string, centroid: number[], was?: string): Promise<NamedPerson[]> {
  const list = (await loadNamed(file)).filter((p) => p.name !== name && p.name !== was);
  const clean = name.trim().slice(0, 40);
  const next = clean ? [...list, { name: clean, centroid: centroid.map((v) => Math.round(v * 1e4) / 1e4) }] : list;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify({ people: next }));
  await rename(`${file}.tmp`, file);
  return next;
}

/** The people across `clips` ({ id, file }), named from `namedFile`. Clips that are not videos are skipped. */
export async function peopleOf(clips: ReadonlyArray<{ id: string; file: string }>, namedFile?: string): Promise<PeopleResult & { ms: number }> {
  const started = Date.now();
  const all: ClipFaces[] = [];
  for (const c of clips) all.push(await clipFaces(c.file, c.id));
  const named = namedFile ? await loadNamed(namedFile) : [];
  return { ...findPeople(all, named), ms: Date.now() - started };
}

/** A square face thumbnail (JPEG, base64) of a face box at `t` seconds of a video, for naming people. */
export async function faceThumb(file: string, t: number, box: readonly [number, number, number, number], edge = 96): Promise<string | undefined> {
  try {
    const frame = await frameJpeg(file, t);
    const sharp = await loadSharp();
    const [x, y, w, h] = box;
    const side = Math.max(w * frame.width, h * frame.height) * 1.5;
    const cx = (x + w / 2) * frame.width, cy = (y + h / 2) * frame.height;
    const left = Math.max(0, Math.round(cx - side / 2)), top = Math.max(0, Math.round(cy - side / 2));
    const width = Math.max(2, Math.min(frame.width - left, Math.round(side))), height = Math.max(2, Math.min(frame.height - top, Math.round(side)));
    const img = sharp(Buffer.from(frame.base64, 'base64')) as unknown as { extract: (r: object) => { resize: (w: number, h: number) => { jpeg: (o: object) => { toBuffer: () => Promise<Buffer> } } } };
    return (await img.extract({ left, top, width, height }).resize(edge, edge).jpeg({ quality: 82 }).toBuffer()).toString('base64');
  } catch { return undefined; }
}
