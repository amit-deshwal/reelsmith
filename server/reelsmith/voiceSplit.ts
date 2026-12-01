// RS-1293: a clip's own sound split into voice and the rest (music, crowd, wind) with Demucs (htdemucs), locally. A
// heard clip with a café's or a car's music under the talking can then play over the song with only its words; the
// rest is there too, for a clip whose sound should stay without anyone talking.
//
// Demucs comes with the song model (RS-1294: demucs-infer is part of all-in-one-infer in ~/.reelsmith/structure), so
// there is nothing more to install. It runs on the CPU (MPS fails inside Demucs) at about a fifth of real time (16 s
// of sound in 3.4 s on this Mac). Each source is split once: both copies (`<name>.voice.mp4`, `<name>.rest.mp4`, the
// picture stream-copied, the part's sound in AAC) and the parts' loudness (`<name>.voice.json`) are written to the
// uploads folder next to the clip's other copies, and found there the next time.
// Measured 2026-12-01 (a talking Goa clip mixed with a song at -6 dB, split): an instrumental bed's correlated part
// fell 27 dB in the voice copy, a rap song's 13 dB (its own vocals are voice); the speech kept its level within 1 dB.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ffmpegBin, ffprobeBin } from '../media-binaries.ts';
import { songModelDirs, songModelInstalled } from './songStructure.ts';

const run = promisify(execFile);
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'voiceSplit.py');

export type VoicePart = 'voice' | 'rest';

/** The longest sound split (seconds): a phone clip is a minute or two; more would hold a build for minutes. */
export const MAX_SPLIT_SEC = 600;

/** How the split went: loudness of each part in dBFS (RMS over the clip), the sound's length and the time it took. */
export interface VoiceSplitStats { voiceDb: number; restDb: number; seconds: number; ms: number }

export interface VoiceCopy extends VoiceSplitStats { name: string; part: VoicePart; cached: boolean }

/** File names of a source's copies: `<name>.voice.mp4`, `<name>.rest.mp4` and the stats beside them. */
export function voiceSplitNames(sourceName: string): { voice: string; rest: string; stats: string } {
  const base = basename(sourceName, extname(sourceName));
  return { voice: `${base}.voice.mp4`, rest: `${base}.rest.mp4`, stats: `${base}.voice.json` };
}

/** Demucs is there when the song model's environment is (it is part of it). */
export const voiceSplitAvailable = (): boolean => songModelInstalled();

interface StreamInfo { codec_type?: string; codec_name?: string; start_time?: string }

async function probeStreams(file: string): Promise<StreamInfo[]> {
  const { stdout } = await run(ffprobeBin(), ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,start_time', '-of', 'json', file], { timeout: 30_000 });
  return (JSON.parse(stdout) as { streams?: StreamInfo[] }).streams ?? [];
}

const jobs = new Map<string, Promise<VoiceSplitStats>>();

/**
 * Split `file`'s sound into its two copies in `outDir` (once: later calls, and calls while it runs, share the result).
 * Throws when the file has no sound or the model is not installed.
 */
export function splitVoice(file: string, outDir: string, sourceName: string): Promise<VoiceSplitStats> {
  const names = voiceSplitNames(sourceName);
  const key = join(outDir, names.stats);
  const busy = jobs.get(key);
  if (busy) return busy;
  const job = (async (): Promise<VoiceSplitStats> => {
    if (existsSync(key) && existsSync(join(outDir, names.voice)) && existsSync(join(outDir, names.rest))) {
      return JSON.parse(await readFile(key, 'utf8')) as VoiceSplitStats;
    }
    if (!voiceSplitAvailable()) throw new Error('the voice split needs the song model (Director box → song model → Install): Demucs comes with it');
    const streams = await probeStreams(file);
    const audio = streams.find((s) => s.codec_type === 'audio');
    if (!audio) throw new Error('this clip has no sound to split');
    const video = streams.find((s) => s.codec_type === 'video' && s.codec_name !== 'mjpeg' && s.codec_name !== 'png');
    const work = await mkdtemp(join(tmpdir(), 'rs-voice-'));
    try {
      const wav = join(work, 'in.wav');
      await run(ffmpegBin(), ['-v', 'error', '-y', '-t', String(MAX_SPLIT_SEC), '-i', file, '-map', '0:a:0', '-vn', '-ar', '44100', '-ac', '2', wav], { timeout: 5 * 60_000 });
      const d = songModelDirs();
      const { stdout } = await run(d.python, ['-I', SCRIPT, wav, join(work, 'voice.wav'), join(work, 'rest.wav')], {
        timeout: 20 * 60_000, maxBuffer: 8 << 20,
        env: { ...process.env, HF_HOME: d.hf, TORCH_HOME: join(d.root, 'torch'), PYTHONNOUSERSITE: '1' },
      }).catch((e: { stderr?: string; message?: string }) => { throw new Error(`the voice split failed: ${(e.stderr || e.message || '').trim().split('\n').slice(-2).join(' ')}`); });
      const line = stdout.trim().split('\n').pop() ?? '{}';
      const stats = JSON.parse(line) as VoiceSplitStats;
      // the part's sound starts where the clip's sound did, against the picture (phone clips: both at 0)
      const offset = Math.max(0, Number(audio.start_time ?? 0) - Number(video?.start_time ?? 0)) || 0;
      for (const part of ['voice', 'rest'] as const) {
        const tmp = join(work, `${part}.mp4`);
        await run(ffmpegBin(), [
          '-v', 'error', '-y', '-i', file, '-itsoffset', offset.toFixed(6), '-i', join(work, `${part}.wav`),
          ...(video ? ['-map', '0:v:0', '-c:v', 'copy', ...(video.codec_name === 'hevc' ? ['-tag:v', 'hvc1'] : [])] : []),
          '-map', '1:a:0', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-movflags', '+faststart', tmp,
        ], { timeout: 5 * 60_000 });
        await rename(tmp, join(outDir, names[part]));
      }
      await writeFile(key, JSON.stringify(stats));
      return stats;
    } finally { await rm(work, { recursive: true, force: true }); }
  })().finally(() => jobs.delete(key));
  jobs.set(key, job);
  return job;
}

/** The copy of `file` with only its voice (or only the rest), made once. */
export async function voiceCopy(file: string, part: VoicePart, outDir: string, sourceName: string): Promise<VoiceCopy> {
  const names = voiceSplitNames(sourceName);
  const cached = existsSync(join(outDir, names.stats)) && existsSync(join(outDir, names[part]));
  const stats = await splitVoice(file, outDir, sourceName);
  return { ...stats, name: names[part], part, cached };
}
