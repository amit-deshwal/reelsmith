// RS-1285: laughs, cheers and splashes found by sound. ffmpeg decodes a clip's own sound to 16 kHz mono and the
// rs-sounds helper (Apple's built-in sound classifier, no download) scores each 1 s window; the grouping into moments is
// shared (shared/reelsmith/clipSounds.ts). The helper is built like the face helper (facePeopleHelper.ts): its source
// (clipSoundsSwift.ts) is written to ~/.reelsmith/bin and built with swiftc on first use, named by a hash of the source.
// OPENCHATCUT_SOUNDS names a ready-built helper, or `off`. About half a second for a minute of sound.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { ffmpegBin } from '../media-binaries.ts';
import { ALL_SOUND_LABELS, soundMoments, type SoundMoment, type SoundWindow } from '../../shared/reelsmith/clipSounds.ts';
import { SOUNDS_SWIFT } from './clipSoundsSwift.ts';
import { buildSwiftHelper, reason } from './retimeHelper.ts';

const run = promisify(execFile);

export function soundsBinPath(dir = join(homedir(), '.reelsmith', 'bin')): string {
  const hash = createHash('sha256').update(SOUNDS_SWIFT).digest('hex').slice(0, 12);
  return join(dir, `rs-sounds-${hash}`);
}

let ready: Promise<{ bin: string } | { error: string }> | null = null;

/** The built helper, or why there is none. Decided once per process. */
export function soundsHelper(): Promise<{ bin: string } | { error: string }> {
  ready ??= (async () => {
    const override = process.env.OPENCHATCUT_SOUNDS;
    if (override === 'off') return { error: 'sound reading is turned off (OPENCHATCUT_SOUNDS=off)' };
    if (!override && process.platform !== 'darwin') return { error: 'hearing what is in a clip needs a Mac' };
    const bin = override || soundsBinPath();
    if (override && !existsSync(override)) return { error: `OPENCHATCUT_SOUNDS names a missing file (${override})` };
    if (!existsSync(bin)) {
      try { await buildSwiftHelper(bin, SOUNDS_SWIFT); } catch (e) { return { error: `the sound helper could not be set up: ${reason(e)}` }; }
    }
    try {
      const { stdout } = await run(bin, ['--probe'], { timeout: 15_000 });
      return (JSON.parse(stdout) as { supported?: unknown }).supported === true ? { bin } : { error: 'hearing what is in a clip needs macOS 12 or later' };
    } catch (e) {
      return { error: `the sound helper is not available: ${reason(e)}` };
    }
  })();
  return ready;
}

/** The classifier's windows over the first `maxSec` of a file's sound; empty when it has none. */
export function soundWindows(bin: string, file: string, maxSec: number): Promise<SoundWindow[]> {
  return new Promise((resolve, reject) => {
    const decoder = spawn(ffmpegBin(), ['-v', 'error', '-t', String(maxSec), '-i', file, '-vn', '-sn', '-dn', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const helper = spawn(bin, [ALL_SOUND_LABELS.join(',')], { stdio: ['pipe', 'pipe', 'pipe'] });
    helper.stdin.on('error', () => {});
    decoder.stdout.pipe(helper.stdin);
    decoder.stderr.resume();
    decoder.on('error', () => helper.stdin.end());
    const windows: SoundWindow[] = [];
    let err = '';
    createInterface({ input: helper.stdout }).on('line', (line) => {
      try { windows.push(JSON.parse(line) as SoundWindow); } catch { /* a partial line at a crash: the exit code says it */ }
    });
    helper.stderr.on('data', (c: Buffer) => { err += c.toString(); });
    helper.on('error', reject);
    helper.on('close', (code) => (code === 0 ? resolve(windows) : reject(new Error(err.trim().split('\n').slice(-2).join(' ') || `rs-sounds exited with ${code}`))));
  });
}

/** The moments heard in a clip (laughter, a splash, cheering...), or undefined when it cannot be read here. */
export async function clipSounds(file: string, maxSec: number): Promise<SoundMoment[] | undefined> {
  const helper = await soundsHelper();
  if ('error' in helper) return undefined;
  try { return soundMoments(await soundWindows(helper.bin, file, maxSec)); } catch { return undefined; }
}
