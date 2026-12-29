// The footage behind the agent eval's cases ("worlds"): the media linked into one upload folder, the asset list the
// editor would have, every analysis answer kept on disk (a cassette, by route and request) and the visual model's
// vectors. The first run measures the clips; later trials replay the answers, so many agents can run side by side.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { ffmpegBin, ffprobeBin } from '../../media-binaries.ts';
import type { MediaAsset } from '../../../src/editor/types.ts';

export const HOME = process.env.REELSMITH_AGENT_EVAL_DIR || join(homedir(), '.reelsmith', 'agent-eval');
export const MEDIA = join(HOME, 'media');
const CASSETTE = join(HOME, 'cassette');
const VECTORS = join(HOME, 'vectors');
for (const d of [HOME, MEDIA, CASSETTE, VECTORS]) mkdirSync(d, { recursive: true });

export interface World { name: string; assets: MediaAsset[] }
const FPS = 30;
const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32);
const keep = (file: string, value: unknown) => { const t = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`; writeFileSync(t, JSON.stringify(value)); renameSync(t, file); };
const fileOf = (src: string) => join(MEDIA, basename(decodeURIComponent(src)));

/** worlds.json (outside git: it names your folders): { "goa": { "folder": "~/Downloads/..." } } */
export function loadWorld(name: string): World {
  const list = JSON.parse(readFileSync(join(HOME, 'worlds.json'), 'utf8')) as Record<string, { folder: string; song?: boolean }>;
  const w = list[name];
  if (!w) throw new Error(`no world "${name}" in ${join(HOME, 'worlds.json')}`);
  const folder = resolve(w.folder.replace(/^~(?=\/)/, homedir()));
  const files = readdirSync(folder).filter((f) => /\.(mov|mp4|m4v|jpe?g|png|mp3|m4a|wav)$/i.test(f)).sort();
  const visual = files.filter((f) => !/\.(mp3|m4a|wav)$/i.test(f)), audio = w.song === false ? [] : files.filter((f) => /\.(mp3|m4a|wav)$/i.test(f));
  const base = folder === resolve(folder) ? sha(folder).slice(0, 6) : name;
  const assets = [...visual, ...audio].map((f): MediaAsset => {
    const ext = extname(f).toLowerCase(), safe = `${base}-${sha(f).slice(0, 8)}${ext}`, to = join(MEDIA, safe);
    if (!existsSync(to)) { try { linkSync(join(folder, f), to); } catch { copyFileSync(join(folder, f), to); } }
    const meta = join(CASSETTE, `probe-${safe}.json`);
    if (!existsSync(meta)) keep(meta, JSON.parse(execFileSync(ffprobeBin(), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', to], { maxBuffer: 1 << 26 }).toString()));
    const p = JSON.parse(readFileSync(meta, 'utf8'));
    const id = `${sha(`${base}/${f}`).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5')}`;
    if (audio.includes(f)) return { id, name: f, kind: 'audio', src: `/media/uploads/${safe}`, durationInFrames: Math.floor(Number(p.format.duration) * FPS) } as MediaAsset;
    const v = p.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
    const rot = Math.abs(Number(v.side_data_list?.find((d: { rotation?: number }) => d.rotation !== undefined)?.rotation ?? 0));
    const [width, height] = rot === 90 || rot === 270 ? [v.height, v.width] : [v.width, v.height];
    const image = /\.(jpe?g|png)$/i.test(f);
    return { id, name: f, kind: image ? 'image' : 'video', src: `/media/uploads/${safe}`, durationInFrames: image ? 150 : Math.floor(Number(p.format.duration) * FPS), width, height } as MediaAsset;
  });
  return { name, assets };
}

/** At most `n` at once. */
export function limiter(n: number): <T>(work: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async (work) => {
    if (running >= n) await new Promise<void>((go) => waiting.push(go)); else running += 1;
    try { return await work(); } finally { const next = waiting.shift(); if (next) next(); else running -= 1; }
  };
}
const media = limiter(3);

/** Answers that depend on a model's state or change the user's profile are never asked of the real routes. */
const WRITES = (path: string, body: Record<string, unknown>) => (path.endsWith('/taste') && body.op !== 'list') || (path.endsWith('/people') && body.op === 'name') || body.op === 'install';
/** The copies a build makes after the plan is settled (slow motion, steadying, depth): half a minute to two of ffmpeg a
 *  build and no part of what is scored, so a run that stops at the build answers "not made". */
const COPIES = /\/(smooth-slow|motion-blur|smooth-cut|stabilize|depth-map|depth-track|person-matte|reverse-clip|voice-split|song-muffle)$/;
export const settings = { copies: false };
const inflight = new Map<string, Promise<{ status: number; body: string }>>();

/** `real` answers a POST; the kept answer is used when there is one (`fresh`: measured again, for a changed analysis). */
export function cassetteFetch(real: (path: string, body: string) => Promise<{ status: number; body: string }>, fresh = false): typeof fetch {
  return (async (input: unknown, init?: RequestInit) => {
    const path = String(input), body = String(init?.body ?? '{}'), parsed = JSON.parse(body) as Record<string, unknown>;
    if (WRITES(path, parsed)) return new Response('{"ok":true,"rules":[]}', { status: 200 });
    if (!settings.copies && COPIES.test(path)) return new Response('{"ok":true,"available":false,"skipped":"not made in the eval"}', { status: 200 });
    const key = `${path.replace(/^.*\//, '')}-${sha(path + body)}`, file = join(CASSETTE, `${key}.json`);
    if (!fresh && existsSync(file)) return new Response(readFileSync(file, 'utf8'), { status: 200 });
    let work = inflight.get(key);
    if (!work) {
      work = media(() => real(path, body)).then((r) => { if (r.status === 200) keep(file, JSON.parse(r.body)); return r; }).finally(() => inflight.delete(key));
      inflight.set(key, work);
    }
    const r = await work;
    return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

// ---- the visual model (Chinese-CLIP, as the app's visual search), read from the installed model folder ----
const MODEL = 'Xenova/chinese-clip-vit-base-patch16', EDGE = 224;
type Net = { text: (t: string) => Promise<number[]>; image: (rgba: Buffer) => Promise<number[]> };
let net: Promise<Net> | undefined;
const one = limiter(1);
function model(): Promise<Net> {
  return net ??= (async () => {
    const { AutoProcessor, AutoTokenizer, ChineseCLIPModel, RawImage, env } = await import('@huggingface/transformers');
    env.allowLocalModels = true; env.allowRemoteModels = false; env.localModelPath = join(homedir(), '.reelsmith', 'asr-models');
    const [tokenizer, processor, clip] = await Promise.all([AutoTokenizer.from_pretrained(MODEL), AutoProcessor.from_pretrained(MODEL), ChineseCLIPModel.from_pretrained(MODEL, { dtype: 'q4' })]);
    const norm = (v: ArrayLike<number>) => { let m = 0; for (const x of Array.from(v)) m += x * x; const s = Math.sqrt(m) || 1; return Array.from(v, (x) => Math.round(x / s * 1e6) / 1e6); };
    const run = async (texts: string[], rgba: Buffer) => await (clip as unknown as (x: unknown) => Promise<Record<string, { data: ArrayLike<number> }>>)({ ...tokenizer(texts, { padding: true, truncation: true }), ...await processor(new RawImage(new Uint8ClampedArray(rgba), EDGE, EDGE, 4)) });
    return {
      text: (t) => one(async () => norm((await run([t], Buffer.alloc(EDGE * EDGE * 4))).text_embeds!.data)),
      image: (rgba) => one(async () => norm((await run([''], rgba)).image_embeds!.data)),
    };
  })();
}
const vectorKept = async <T,>(key: string, make: () => Promise<T>): Promise<T> => {
  const file = join(VECTORS, `${sha(key)}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as T;
  const v = await make();
  keep(file, v);
  return v;
};
export const embedText = (t: string): Promise<number[]> => vectorKept(`text:${t}`, async () => (await model()).text(t));
function pixels(file: string, photo: boolean, atSec: number): Promise<Buffer> {
  return new Promise((done, fail) => {
    const ff = spawn(ffmpegBin(), ['-v', 'error', ...(photo ? [] : ['-ss', String(atSec)]), '-i', file, '-an', '-frames:v', '1', '-vf', `scale=${EDGE}:${EDGE}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
    const chunks: Buffer[] = [];
    ff.stdout.on('data', (d: Buffer) => chunks.push(d)); ff.stderr.resume(); ff.on('error', fail);
    ff.on('close', () => { const b = Buffer.concat(chunks); if (b.length >= EDGE * EDGE * 4) done(b.subarray(0, EDGE * EDGE * 4)); else fail(new Error(`no frame at ${atSec} s of ${basename(file)}`)); });
  });
}
export const embedFrame = (a: MediaAsset, atSec: number): Promise<number[]> => vectorKept(`frame:${a.src}@${a.kind === 'video' ? atSec : 0}`, async () => (await model()).image(await media(() => pixels(fileOf(a.src), a.kind !== 'video', atSec))));

export interface VectorRow { assetId: string; sampleTime: number; vector: number[] }
const rows = new Map<string, Promise<VectorRow[]>>();
/** Every clip's frame vectors, sampled about every 2 s like the app's own reading. */
export const clipVectors = (a: MediaAsset): Promise<VectorRow[]> => {
  let r = rows.get(a.src);
  if (!r) {
    r = vectorKept(`clip:${a.src}:${statSync(fileOf(a.src)).size}`, async () => {
      const sec = a.durationInFrames / FPS, n = a.kind === 'video' ? Math.max(1, Math.min(48, Math.round(sec / 2))) : 1;
      const out: VectorRow[] = [];
      for (let i = 0; i < n; i++) { const t = a.kind === 'video' ? Math.round((i + 0.5) * sec / n * 1000) / 1000 : 0; out.push({ assetId: a.id, sampleTime: t, vector: await embedFrame(a, t) }); }
      return out;
    });
    rows.set(a.src, r);
  }
  return r;
};
