// RS-1294: a local music-structure model for the song's sections. Our repetition and energy rule (RS-1279) told only
// the chorus apart on real songs; All-In-One (Kim & Nam, MIT; the `all-in-one-infer` fork, which runs on Apple Silicon
// without NATTEN) names intro, verse, chorus, bridge and outro from a model trained on hand-labelled pop songs.
//
// It is Python (PyTorch, Demucs), so it lives in its own environment under ~/.reelsmith/structure, installed once from
// the Director box with uv (about 1 GB, models included). Each song is analysed once in the background (about a minute
// on the CPU: the Demucs split takes most of it; MPS fails inside Demucs) and cached by the file's contents, so a
// director run never waits for it. Until a song is done, the rule's sections stand in. One song at a time on the whole
// machine (modelRun.ts), whatever number of servers asks, and a song another server has just analysed is not run again.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { ffmpegBin } from '../media-binaries.ts';
import { runModel, withModelLock } from './modelRun.ts';
import { parseStructure, type SongModelStatus, type SongStructure } from '../../shared/reelsmith/songStructure.ts';

/** Pinned: the versions checked on this Mac (2026-11-29). */
export const SONG_MODEL_PACKAGES = ['all-in-one-infer==3.1.0', 'torchaudio==2.11.1'];
const MODEL = 'all-in-one-infer 3.1.0 harmonix-all';

export interface SongModelDirs { root: string; venv: string; python: string; cache: string; hf: string }

export function songModelDirs(root = join(homedir(), '.reelsmith', 'structure')): SongModelDirs {
  const venv = join(root, 'venv');
  return { root, venv, python: join(venv, 'bin', 'python'), cache: join(root, 'cache'), hf: join(root, 'hf') };
}

const off = () => process.env.OPENCHATCUT_SONG_MODEL === 'off';

/** Installed: the environment has its python and the install finished (the marker is written last). */
export function songModelInstalled(d = songModelDirs()): boolean {
  return !off() && existsSync(d.python) && existsSync(join(d.root, 'installed.json'));
}

/**
 * The cache file for a song: a hash of its bytes (and the model), so a copy of it anywhere (an import, the headless
 * runner's work folder) is found, and an edited file is analysed again. Hashes are kept per path, size and time.
 */
const hashes = new Map<string, string>();
export function structureCacheFile(file: string, d = songModelDirs()): string {
  const st = statSync(file);
  const id = `${file}\n${st.size}\n${Math.round(st.mtimeMs)}`;
  let key = hashes.get(id);
  if (!key) {
    key = createHash('sha1').update(readFileSync(file)).update(MODEL).digest('hex').slice(0, 20);
    hashes.set(id, key);
  }
  return join(d.cache, `${key}.json`);
}

/** The cached sections of a song, or null when it has not been analysed (or the model is off). */
export function cachedStructure(file: string, d = songModelDirs()): SongStructure | null {
  if (off()) return null;
  try {
    const p = structureCacheFile(file, d);
    return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as SongStructure) : null;
  } catch { return null; }
}

/** uv: on PATH, or where Homebrew and the installer put it (the desktop app's PATH has neither). */
export function findUv(): string | null {
  const dirs = [...(process.env.PATH ?? '').split(':'), '/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local', 'bin'), join(homedir(), '.cargo', 'bin')];
  for (const dir of dirs) if (dir && existsSync(join(dir, 'uv'))) return join(dir, 'uv');
  return null;
}

const env = (d: SongModelDirs) => ({ ...process.env, HF_HOME: d.hf, TORCH_HOME: join(d.root, 'torch'), PYTHONNOUSERSITE: '1', TOKENIZERS_PARALLELISM: 'false' });

function run(cmd: string, args: string[], opts: { env?: NodeJS.ProcessEnv; cwd?: string; timeoutMs?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { env: opts.env ?? process.env, cwd: opts.cwd, timeout: opts.timeoutMs ?? 20 * 60_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${basename(cmd)} failed: ${(stderr || error.message).trim().split('\n').slice(-3).join(' ')}`));
      else resolve(stdout);
    });
  });
}

/** A song being analysed; `keep` when it goes on with nobody waiting (a warm-up), else it ends with its last waiter. */
interface Running { job: Promise<SongStructure | null>; waiting: number; keep: boolean; stop: AbortController }
/** A song whose analysis failed is not tried again for this long (every stage 1 of its project asked for it again). */
const RETRY_FAILED_MS = 30 * 60_000;

const state: { installing?: Promise<void>; note?: string; error?: string; running: Map<string, Running>; failedAt: Map<string, number> } = { running: new Map(), failedAt: new Map() };

export function songModelStatus(d = songModelDirs()): SongModelStatus {
  const songs = existsSync(d.cache) ? readdirSync(d.cache).filter((f) => f.endsWith('.json')).length : 0;
  const running = state.running.size;
  if (state.installing) return { state: 'installing', ...(state.note ? { note: state.note } : {}) };
  if (songModelInstalled(d)) return { state: 'installed', songs, ...(running ? { running } : {}) };
  if (state.error) return { state: 'error', note: state.error };
  return { state: 'absent' };
}

/**
 * Install the model's environment: a managed Python 3.12 venv with the pinned packages, then one short analysis so the
 * model weights (Hugging Face) and Demucs' are downloaded now and not on the first song.
 */
export function installSongModel(d = songModelDirs()): Promise<void> {
  if (state.installing) return state.installing;
  state.error = undefined;
  state.installing = (async () => {
    const uv = findUv();
    if (!uv) throw new Error('uv is needed to install the song model: run `brew install uv`, then try again');
    mkdirSync(d.root, { recursive: true });
    state.note = 'creating the Python environment';
    if (!existsSync(d.python)) await run(uv, ['venv', '-q', '-p', '3.12', '--python-preference', 'only-managed', d.venv], { env: env(d) });
    state.note = 'installing all-in-one-infer and PyTorch (about 1 GB)';
    await run(uv, ['pip', 'install', '-q', '-p', d.python, ...SONG_MODEL_PACKAGES], { env: env(d) });
    state.note = 'downloading the model weights';
    const work = mkdtempSync(join(tmpdir(), 'rs-structure-'));
    try {
      const wav = join(work, 'warmup.wav');
      await run(ffmpegBin(), ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12', '-ar', '44100', '-ac', '2', wav]);
      await withModelLock('big', (fd) => analyzeWav(wav, work, d, fd));
    } finally { rmSync(work, { recursive: true, force: true }); }
    writeFileSync(join(d.root, 'installed.json'), JSON.stringify({ packages: SONG_MODEL_PACKAGES, model: MODEL, at: new Date().toISOString() }));
  })().catch((e: unknown) => { state.error = e instanceof Error ? e.message : String(e); throw e; })
    .finally(() => { state.installing = undefined; state.note = undefined; });
  return state.installing;
}

/** Run the model on a wav; returns its json. The fork reads wav without torchcodec (mp3 would need it). */
async function analyzeWav(wav: string, work: string, d: SongModelDirs, fd?: number, signal?: AbortSignal): Promise<unknown> {
  const out = join(work, 'struct');
  await runModel(d.python, ['-m', 'allin1_infer.cli', wav, '-o', out, '-d', 'cpu', '--demix-dir', join(work, 'demix'), '--spec-dir', join(work, 'spec')], { env: env(d), cwd: work, timeoutMs: 20 * 60_000, fd, signal });
  const json = readdirSync(out).find((f) => f.endsWith('.json'));
  if (!json) throw new Error('the song model wrote no result');
  return JSON.parse(readFileSync(join(out, json), 'utf8'));
}

/** The model read this song and found no sections in it: not run again for it (`<key>.none` beside the cached songs). */
const noneFile = (cacheFile: string) => cacheFile.replace(/\.json$/, '.none');
const settled = (key: string) => existsSync(noneFile(key)) || Date.now() - (state.failedAt.get(key) ?? -Infinity) < RETRY_FAILED_MS;

function keep(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

function start(file: string, key: string, d: SongModelDirs): Running {
  const stop = new AbortController();
  const work = async (fd: number | undefined): Promise<SongStructure | null> => {
    // another server may have analysed it while this one waited for its turn
    const made = cachedStructure(file, d);
    if (made || existsSync(noneFile(key))) return made;
    const dir = mkdtempSync(join(tmpdir(), 'rs-structure-'));
    try {
      const wav = join(dir, 'song.wav');
      await run(ffmpegBin(), ['-loglevel', 'error', '-y', '-i', file, '-vn', '-ar', '44100', '-ac', '2', wav]);
      const started = Date.now();
      const s = parseStructure(await analyzeWav(wav, dir, d, fd, stop.signal), MODEL);
      console.info(`[song model] ${basename(file)}: ${s?.segments.length ?? 0} sections in ${((Date.now() - started) / 1000).toFixed(0)} s`);
      if (s) keep(key, JSON.stringify(s)); else keep(noneFile(key), '');
      return s;
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  const job = withModelLock('big', work, stop.signal).catch((e: unknown) => {
    if (stop.signal.aborted) return null;
    state.failedAt.set(key, Date.now());
    console.warn(`[song model] ${basename(file)}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }).finally(() => { if (state.running.get(key) === running) state.running.delete(key); });
  const running: Running = { job, waiting: 0, keep: false, stop };
  state.running.set(key, running);
  return running;
}

/**
 * The song's sections: from the cache, or analysed now (once per song; later callers share the run). Null when the model
 * is not installed, found no sections, or has just failed on this song. When every caller has given up (`signal`), the
 * analysis ends, unless a warm-up asked for it too.
 */
export function analyzeSongStructure(file: string, d = songModelDirs(), signal?: AbortSignal): Promise<SongStructure | null> {
  const hit = cachedStructure(file, d);
  if (hit) return Promise.resolve(hit);
  if (!songModelInstalled(d) || signal?.aborted) return Promise.resolve(null);
  const key = structureCacheFile(file, d);
  if (settled(key)) return Promise.resolve(null);
  const r = state.running.get(key) ?? start(file, key, d);
  r.waiting += 1;
  signal?.addEventListener('abort', () => {
    r.waiting -= 1;
    if (r.waiting > 0 || r.keep) return;
    r.stop.abort();
    // a new caller starts its own run instead of joining the one that is ending
    if (state.running.get(key) === r) state.running.delete(key);
  }, { once: true });
  return r.job;
}

/** Start the analysis without waiting (a song was imported or its grid read); the next read gets it from the cache. */
export function warmSongStructure(file: string, d = songModelDirs()): void {
  if (!songModelInstalled(d) || cachedStructure(file, d)) return;
  const key = structureCacheFile(file, d);
  if (settled(key)) return;
  (state.running.get(key) ?? start(file, key, d)).keep = true;
}
