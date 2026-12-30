// RS-1332: asks a small local vision model whether a clip really shows a phrase (clipCheck.py: Qwen3.5 4B on MLX, in its own
// Python environment under ~/.reelsmith/checker, Apple silicon only). One model run answers a whole search; a settled
// answer is kept by the clip's content, so asking again costs nothing.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ffmpegBin } from '../media-binaries.ts';
import { HDR_TO_SDR_FILTERS, probeVideo } from '../media-normalization.ts';
import { checkWindows, type CheckWindow, type ClipCheckAsk, type ClipCheckResult } from '../../shared/reelsmith/clipCheck.ts';
import type { ObjectModelStatus } from '../../shared/reelsmith/objectTrack.ts';
import { contentKey } from './featureDiskCache.ts';
import { runModel, withModelLock } from './modelRun.ts';
import { findUv } from './songStructure.ts';

export const CHECK_PACKAGES = ['mlx-vlm==0.8.6', 'transformers==5.27.1', 'pillow'];
const MODEL = 'Qwen3.5-4B-MLX-4bit';
/** Bumped when the question or the frames change, so kept answers are asked again. */
const RULE = 2;
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'clipCheck.py');
/** The agent waits for this: what is not looked at by then stays unconfirmed. Loading the model (2-3 s) comes on top. */
export const CHECK_BUDGET_SEC = 14;
/** Loading the model and sending the answers back, out of the caller's time. */
const LOAD_MS = 4_000;
const FRAME_EDGE = 448;

export interface CheckDirs { root: string; venv: string; python: string; hf: string; answers: string }
export function checkDirs(root = join(homedir(), '.reelsmith', 'checker')): CheckDirs {
  const venv = join(root, 'venv');
  return { root, venv, python: join(venv, 'bin', 'python'), hf: join(root, 'hf'), answers: join(root, 'answers') };
}
const supported = () => process.platform === 'darwin' && process.arch === 'arm64';

export function checkModelInstalled(d = checkDirs()): boolean {
  if (process.env.REELSMITH_CLIP_CHECK === 'off' || !existsSync(d.python)) return false;
  try { return (JSON.parse(readFileSync(join(d.root, 'installed.json'), 'utf8')) as { model?: string }).model === MODEL; } catch { return false; }
}

const env = (d: CheckDirs, offline: boolean) => ({ ...process.env, PYTHONNOUSERSITE: '1', HF_HOME: d.hf, TOKENIZERS_PARALLELISM: 'false', ...(offline ? { HF_HUB_OFFLINE: '1' } : {}) });
const run = (cmd: string, args: string[], timeout: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  execFile(cmd, args, { timeout, maxBuffer: 32 << 20, signal }, (error, _out, stderr) => (error ? reject(new Error(`${basename(cmd)} failed: ${(stderr || error.message).trim().split('\n').slice(-3).join(' ')}`)) : resolve()));
});

const state: { installing?: Promise<void>; note?: string; error?: string } = {};
export function checkModelStatus(d = checkDirs()): ObjectModelStatus {
  if (state.installing) return { state: 'installing', ...(state.note ? { note: state.note } : {}) };
  if (checkModelInstalled(d)) return { state: 'installed' };
  return state.error ? { state: 'error', note: state.error } : { state: 'absent' };
}

export function installCheckModel(d = checkDirs()): Promise<void> {
  if (state.installing) return state.installing;
  state.error = undefined;
  state.installing = (async () => {
    if (!supported()) throw new Error('the shot checker needs a Mac with Apple silicon');
    const uv = findUv();
    if (!uv) throw new Error('uv is needed to install the shot checker: run `brew install uv`, then try again');
    mkdirSync(d.root, { recursive: true });
    state.note = 'installing MLX';
    if (!existsSync(d.python)) await run(uv, ['venv', '-q', '-p', '3.12', d.venv], 10 * 60_000);
    await run(uv, ['pip', 'install', '-q', '-p', d.python, ...CHECK_PACKAGES], 30 * 60_000);
    state.note = 'downloading the model (about 3 GB)';
    await runModel(d.python, ['-I', SCRIPT], { env: env(d, false), input: JSON.stringify({ op: 'prepare' }), timeoutMs: 60 * 60_000 });
    writeFileSync(join(d.root, 'installed.json'), JSON.stringify({ packages: CHECK_PACKAGES, model: MODEL, at: new Date().toISOString() }));
  })().catch((e: unknown) => { state.error = e instanceof Error ? e.message : String(e); throw e; })
    .finally(() => { state.installing = undefined; state.note = undefined; });
  return state.installing;
}

export interface ModelAsk { phrase: string; gap: number; windows: string[][] }
export interface ModelAnswer { yes: boolean; said: string; window: number; looked: number }
type Infer = (asks: ModelAsk[], signal?: AbortSignal) => Promise<ModelAnswer[]>;
const inferWith = (d: CheckDirs, budgetSec: number): Infer => async (asks, signal) => {
  const stdout = await withModelLock((fd) => runModel(d.python, ['-I', SCRIPT], { env: env(d, true), input: JSON.stringify({ op: 'check', budgetSec, asks }), timeoutMs: (budgetSec + 60) * 1000, signal, fd }), signal);
  return (JSON.parse(stdout.trim().split('\n').pop() ?? '{}') as { answers?: ModelAnswer[] }).answers ?? [];
};

/** The frames of every window, as files. One ffmpeg a clip: the times are on a half-second grid from the first one. */
async function windowFrames(file: string, windows: CheckWindow[], dir: string, video: boolean, hdr: boolean, signal?: AbortSignal): Promise<string[][]> {
  mkdirSync(dir);
  const scale = `scale=${FRAME_EDGE}:${FRAME_EDGE}:force_original_aspect_ratio=decrease:force_divisible_by=2`; // the HDR filters refuse an odd size
  const color = hdr ? HDR_TO_SDR_FILTERS : [];
  if (!video) {
    await run(ffmpegBin(), ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', [...color, scale].join(','), '-q:v', '3', join(dir, '00000.jpg')], 30_000, signal);
    return windows.map((w) => w.times.map(() => join(dir, '00000.jpg')));
  }
  const from = Math.min(...windows.map((w) => w.fromSec)), to = Math.max(...windows.map((w) => w.toSec));
  await run(ffmpegBin(), ['-v', 'error', ...(process.platform === 'darwin' ? ['-hwaccel', 'videotoolbox'] : []), '-ss', String(from), '-t', String(to - from + 0.6), '-i', file, '-an',
    '-vf', ['fps=2:round=up', scale, ...color].join(','), '-start_number', '0', '-q:v', '3', join(dir, '%05d.jpg')], 60_000, signal);
  return windows.map((w) => [...new Set(w.times.map((t) => join(dir, `${String(Math.round((t - from) * 2)).padStart(5, '0')}.jpg`)))].filter((f) => existsSync(f)));
}

/** Whether each clip shows its phrase. An answer that settles the question (a yes, or a no after looking at all of it) is kept. */
export async function checkClips(
  asks: Array<Omit<ClipCheckAsk, 'src'> & { file: string }>,
  o: { dirs?: CheckDirs; budgetSec?: number; withinMs?: number; infer?: Infer; signal?: AbortSignal } = {},
): Promise<ClipCheckResult[]> {
  const d = o.dirs ?? checkDirs();
  if (!o.infer && !checkModelInstalled(d)) return asks.map(() => ({ error: 'the shot checker is not installed' }));
  const until = Date.now() + (o.withinMs ?? Infinity);
  const out: Array<ClipCheckResult | undefined> = [];
  const work = await mkdtemp(join(tmpdir(), 'rs-check-'));
  try {
    const jobs = await Promise.all(asks.map(async (ask, i) => {
      try {
        const phrase = ask.phrase.trim().toLowerCase();
        const id = createHash('sha1').update(JSON.stringify([MODEL, RULE, phrase, !!ask.scan, Math.round(ask.atSec * 2)])).digest('hex').slice(0, 16);
        const kept = join(d.answers, `${await contentKey(ask.file)}-${id}.json`);
        const known = await readFile(kept, 'utf8').then((s) => JSON.parse(s) as ClipCheckResult, () => undefined);
        if (known) { out[i] = known; return null; }
        const video = !/\.(jpe?g|png|webp|heic)$/i.test(ask.file);
        const probe = await probeVideo(ask.file);
        const windows = checkWindows(ask, video ? probe.duration : 0);
        const files = await windowFrames(ask.file, windows, join(work, String(i)), video, !!probe.hdr, o.signal);
        const seen = windows.map((w, k) => ({ w, files: files[k]! })).filter((x) => x.files.length);
        if (!seen.length) throw new Error('no frames could be read');
        return { i, ask, phrase, kept, seen };
      } catch (e) { out[i] = { error: e instanceof Error ? e.message : String(e) }; return null; }
    }));
    const todo = jobs.filter((j) => j !== null);
    if (todo.length) {
      const answers = await (o.infer ?? inferWith(d, Math.max(1, Math.min(o.budgetSec ?? CHECK_BUDGET_SEC, (until - Date.now() - LOAD_MS) / 1000))))(todo.map((j) => ({ phrase: j.phrase, gap: j.ask.scan ? 0.5 : 1, windows: j.seen.map((x) => x.files) })), o.signal);
      mkdirSync(d.answers, { recursive: true });
      await Promise.all(todo.map(async (j, k) => {
        const a = answers[k];
        if (!a || !a.looked) { out[j.i] = { error: 'there was no time to look' }; return; }
        const w = a.yes ? j.seen[a.window]?.w : undefined;
        const partly = !a.yes && a.looked < j.seen.length;
        const answer: ClipCheckResult = { yes: a.yes, said: a.said, ...(w ? { fromSec: Math.round(w.fromSec * 10) / 10, toSec: Math.round(w.toSec * 10) / 10 } : {}), ...(partly ? { partly } : {}) };
        out[j.i] = answer;
        if (partly) return;
        const temp = `${j.kept}.${process.pid}.tmp`;
        await writeFile(temp, JSON.stringify(answer)).then(() => rename(temp, j.kept)).catch(() => undefined);
      }));
    }
    return asks.map((_, i) => out[i] ?? { error: 'not checked' });
  } finally { await rm(work, { recursive: true, force: true }); }
}
