// RS-1295: the local voice model for a voiceover the director writes. VoxCPM2 (OpenBMB, Apache-2.0) clones Indian voices
// from short samples of Maya 2 Native's personas, in its own Python environment under ~/.reelsmith/voice (uv, like the
// song model): the model weights (pinned revision, ~4.6 GB) under hf/, whisper base for the word alignment under whisper/,
// the voice samples (sha256-pinned, 16 kHz mono) under voices/. On this Mac (MPS) a line takes about 1.5x its length plus
// ~12 s to load the model; each line is kept under lines/, so a script with one line changed makes only that line again.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ffmpegBin } from '../media-binaries.ts';
import { runModel, withModelLock } from './modelRun.ts';
import { findUv } from './songStructure.ts';
import { DEFAULT_STYLE, lineLang, scriptWordTimes, spokenText, toMs, VOICES, voiceOf, type VoiceModelStatus } from '../../shared/reelsmith/voiceScript.ts';

export const VOICE_PACKAGES = ['voxcpm==2.0.3', 'stable-ts==2.19.1', 'torch==2.15.0', 'torchaudio==2.11.1', 'soundfile==0.14.0'];
const SAMPLES = 'https://huggingface.co/maya-research/maya2-native/resolve/87a83efdd6551e038246b6b37836a6264713eec3/samples';
const MODEL = 'voxcpm 2.0.3, openbmb/VoxCPM2@7936080b, maya2-native samples, stable-ts base';
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'voiceTts.py');

export interface VoiceModelDirs { root: string; venv: string; python: string; hf: string; whisper: string; voices: string; lines: string }

export function voiceModelDirs(root = join(homedir(), '.reelsmith', 'voice')): VoiceModelDirs {
  const venv = join(root, 'venv');
  return { root, venv, python: join(venv, 'bin', 'python'), hf: join(root, 'hf'), whisper: join(root, 'whisper'), voices: join(root, 'voices'), lines: join(root, 'lines') };
}

export function voiceModelInstalled(d = voiceModelDirs()): boolean {
  if (process.env.OPENCHATCUT_VOICE_MODEL === 'off' || !existsSync(d.python)) return false;
  try { return (JSON.parse(readFileSync(join(d.root, 'installed.json'), 'utf8')) as { model?: string }).model === MODEL; } catch { return false; }
}

const env = (d: VoiceModelDirs) => ({ ...process.env, PYTHONNOUSERSITE: '1', HF_HOME: d.hf, RS_WHISPER_DIR: d.whisper, TOKENIZERS_PARALLELISM: 'false', PYTORCH_ENABLE_MPS_FALLBACK: '1' });

function run(cmd: string, args: string[], opts: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { env: opts.env ?? process.env, timeout: opts.timeoutMs ?? 30 * 60_000, maxBuffer: 32 << 20 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${basename(cmd)} failed: ${(stderr || error.message).trim().split('\n').filter((l) => !/warn/i.test(l)).slice(-3).join(' ')}`));
      else resolve(stdout);
    });
  });
}

/** One voice's sample, checked against its sha256 and kept as 16 kHz mono wav. */
async function fetchSample(v: typeof VOICES[number], d: VoiceModelDirs): Promise<void> {
  const out = join(d.voices, `${v.id}.wav`);
  if (existsSync(out)) return;
  const res = await fetch(`${SAMPLES}/${v.sample}.wav`);
  if (!res.ok) throw new Error(`downloading the ${v.id} voice failed (${res.status})`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== v.sha256) throw new Error(`the ${v.id} voice did not match its checksum`);
  const raw = join(d.voices, `${v.id}.orig.wav`);
  writeFileSync(raw, bytes);
  await run(ffmpegBin(), ['-v', 'error', '-y', '-i', raw, '-ar', '16000', '-ac', '1', out]);
  rmSync(raw, { force: true });
}

const state: { installing?: Promise<void>; note?: string; error?: string } = {};

export function voiceModelStatus(d = voiceModelDirs()): VoiceModelStatus {
  if (state.installing) return { state: 'installing', ...(state.note ? { note: state.note } : {}) };
  if (voiceModelInstalled(d)) return { state: 'installed' };
  if (state.error) return { state: 'error', note: state.error };
  return { state: 'absent' };
}

/** A managed Python 3.11 venv with VoxCPM2 and stable-ts, the voice samples, then the weights and the aligner. */
export function installVoiceModel(d = voiceModelDirs()): Promise<void> {
  if (state.installing) return state.installing;
  state.error = undefined;
  state.installing = (async () => {
    const uv = findUv();
    if (!uv) throw new Error('uv is needed to install the voice model: run `brew install uv`, then try again');
    for (const dir of [d.root, d.voices, d.lines]) mkdirSync(dir, { recursive: true });
    state.note = 'creating the Python environment';
    if (!existsSync(d.python)) await run(uv, ['venv', '-q', '-p', '3.11', '--python-preference', 'only-managed', d.venv], { env: env(d) });
    state.note = 'installing VoxCPM2 and PyTorch';
    await run(uv, ['pip', 'install', '-q', '-p', d.python, ...VOICE_PACKAGES], { env: env(d) });
    state.note = 'downloading the voices';
    for (const v of VOICES) await fetchSample(v, d);
    state.note = 'downloading the voice model (about 5 GB)';
    await runModel(d.python, ['-I', SCRIPT], { env: env(d), input: JSON.stringify({ op: 'prepare' }), timeoutMs: 90 * 60_000 });
    writeFileSync(join(d.root, 'installed.json'), JSON.stringify({ packages: VOICE_PACKAGES, model: MODEL, at: new Date().toISOString() }));
  })().catch((e: unknown) => { state.error = e instanceof Error ? e.message : String(e); throw e; })
    .finally(() => { state.installing = undefined; state.note = undefined; });
  return state.installing;
}

export interface SpeakLine { text: string; voice: string }
export interface SpokenVoiceover {
  /** file name in the output folder */
  name: string;
  seconds: number;
  /** each line's span in the file (seconds) and its voice */
  lines: Array<{ text: string; voice: string; start: number; end: number }>;
  /** the script's words, timed in ms (the captions) */
  words: Array<{ text: string; start: number; end: number }>;
  cached: boolean;
  ms: number;
}

interface TtsResult { seconds: number; lines: Array<{ start: number; end: number; said: Array<{ start: number; end: number }> }> }

const sha = (v: unknown) => createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 16);

/** The file name for a script: a hash of what is said, by which voices, how (the same script is made once). */
export function voiceoverName(lines: readonly SpeakLine[], style: string, gap: number): string {
  return `voiceover-${sha({ lines, style, gap, MODEL })}.m4a`;
}

/** Speak the script into `outDir` (AAC in .m4a) with its line and word times; made once per script, voices and style. */
export async function speakVoiceover(lines: readonly SpeakLine[], opts: { style?: string; gap: number; outDir: string; signal?: AbortSignal }, d = voiceModelDirs()): Promise<SpokenVoiceover> {
  if (!voiceModelInstalled(d)) throw new Error('the voice model is not installed (Director box → Add a voiceover installs it)');
  const bad = lines.find((l) => !voiceOf(l.voice));
  if (bad) throw new Error(`unknown voice ${bad.voice}`);
  const started = Date.now();
  const style = opts.style ?? DEFAULT_STYLE;
  const name = voiceoverName(lines, style, opts.gap);
  const meta = join(opts.outDir, name.replace(/\.m4a$/, '.json'));
  const out = join(opts.outDir, name);
  const timed = (r: TtsResult): Omit<SpokenVoiceover, 'name' | 'cached' | 'ms'> => ({
    seconds: r.seconds,
    lines: r.lines.map((l, k) => ({ text: lines[k]!.text, voice: lines[k]!.voice, start: l.start, end: l.end })),
    words: toMs(r.lines.flatMap((l, k) => scriptWordTimes(lines[k]!.text, l.said, l))),
  });
  if (existsSync(out) && existsSync(meta)) return { name, ...timed(JSON.parse(readFileSync(meta, 'utf8')) as TtsResult), cached: true, ms: Date.now() - started };
  const work = await mkdtemp(join(tmpdir(), 'rs-tts-'));
  try {
    const wav = join(work, 'voice.wav');
    mkdirSync(d.lines, { recursive: true });
    const req = {
      op: 'speak', gap: opts.gap, out: wav,
      lines: lines.map((l) => {
        const lang = lineLang(l.text);
        const text = spokenText(l.text, lang);
        return { text, lang, style, sample: join(d.voices, `${l.voice}.wav`), cache: join(d.lines, sha({ text, voice: l.voice, style, MODEL })) };
      }),
    };
    // one model at a time on the machine; it ends when the caller gives up
    const stdout = await withModelLock('big', (fd) => runModel(d.python, ['-I', SCRIPT], { env: env(d), input: JSON.stringify(req), timeoutMs: 15 * 60_000, fd, signal: opts.signal }), opts.signal);
    const r = JSON.parse(stdout.trim().split('\n').pop() ?? '{}') as TtsResult;
    if (!Array.isArray(r.lines) || r.lines.length !== lines.length) throw new Error('the voice model returned no lines');
    // encoded straight into the output folder (a rename across volumes would fail), then renamed into place
    mkdirSync(opts.outDir, { recursive: true });
    const tmp = `${out}.part.m4a`;
    await run(ffmpegBin(), ['-v', 'error', '-y', '-i', wav, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', tmp], { timeoutMs: 60_000 });
    renameSync(tmp, out);
    writeFileSync(meta, JSON.stringify(r));
    return { name, ...timed(r), cached: false, ms: Date.now() - started };
  } finally { await rm(work, { recursive: true, force: true }); }
}
