// RS-1292: V11, the export plays on Apple's player. The user uploads from an iPhone, and a file can pass every ffmpeg
// check and still freeze in QuickTime: ffmpeg decodes from the parameter sets in the stream, AVFoundation from the ones
// in the MP4's sample description (mrpaidsocial's hook-variations batch). The rs-avcheck helper (appleDecodeSwift.ts),
// built like rs-matte, decodes the delivered file end to end with AVFoundation and reports frames that fail or stall.
// Without it (another system, no Command Line Tools, OPENCHATCUT_AVCHECK=off) the check is left out.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AVCHECK_SWIFT } from './appleDecodeSwift.ts';
import type { Check } from './exportValidate.ts';
import { buildSwiftHelper, reason } from './retimeHelper.ts';

const run = promisify(execFile);

/** One frame taking this long to come out of the decoder (after the first) reads as a stall in the player. */
export const STALL_SEC = 0.5;

/** What rs-avcheck prints. */
export interface AppleDecodeReport {
  playable: boolean;
  decodable: boolean;
  frames: number;
  firstPts: number;
  lastPts: number;
  /** [the frame before the gap (s), frames missing] */
  gaps: Array<[number, number]>;
  backwards: number;
  audioSeconds: number;
  slowestSec: number;
  slowAt: number;
  error: string;
}

/** Where the helper for this version of the source lives. */
export function avcheckBinPath(dir = join(homedir(), '.reelsmith', 'bin')): string {
  const hash = createHash('sha256').update(AVCHECK_SWIFT).digest('hex').slice(0, 12);
  return join(dir, `rs-avcheck-${hash}`);
}

let ready: Promise<{ bin: string } | { error: string } | { off: string }> | null = null;

/** The built helper, why it could not be built (`error`), or why the check does not apply here (`off`). Decided once per
 *  process. OPENCHATCUT_AVCHECK names a ready-built helper, or `off`. */
export function appleDecodeHelper(): Promise<{ bin: string } | { error: string } | { off: string }> {
  ready ??= (async () => {
    const override = process.env.OPENCHATCUT_AVCHECK;
    if (override === 'off') return { off: 'turned off (OPENCHATCUT_AVCHECK=off)' };
    if (!override && process.platform !== 'darwin') return { off: 'needs a Mac' };
    const bin = override || avcheckBinPath();
    if (override && !existsSync(override)) return { error: `OPENCHATCUT_AVCHECK names a missing file (${override})` };
    if (!existsSync(bin)) {
      try { await buildSwiftHelper(bin, AVCHECK_SWIFT); } catch (e) { return { error: `the Apple decode helper could not be set up: ${reason(e)}` }; }
    }
    try {
      const { stdout } = await run(bin, ['--probe'], { timeout: 15_000 });
      return (JSON.parse(stdout) as { supported?: unknown }).supported === true ? { bin } : { error: 'the Apple decode helper says it is not supported' };
    } catch (e) {
      return { error: `the Apple decode helper is not available: ${reason(e)}` };
    }
  })();
  return ready;
}

/** Forget the decision (tests). */
export function resetAppleDecodeHelper(): void { ready = null; }

const sec = (t: number) => `${t.toFixed(2)} s`;

/** V11 from the helper's report. `frames` is what ffmpeg counted; `audioSeconds` the audio stream's length (absent: no audio). */
export function appleDecodeVerdict(r: AppleDecodeReport, expect: { frames: number; audioSeconds?: number }): Check {
  const fail = (detail: string): Check => ({ id: 'V11', status: 'FAIL', detail: `Apple's player: ${detail}` });
  const where = r.frames ? `, stops after ${sec(r.lastPts)}` : '';
  if (r.error) return fail(`${r.error}; decoded ${r.frames} of ${expect.frames} frames${where}`);
  if (!r.playable) return fail('AVFoundation says the file is not playable');
  if (r.frames < expect.frames) return fail(`decoded ${r.frames} of ${expect.frames} frames${where}`);
  if (r.gaps.length) {
    const missing = r.gaps.reduce((n, [, m]) => n + m, 0);
    return fail(`${missing} frame${missing === 1 ? '' : 's'} missing after ${r.gaps.slice(0, 5).map(([t]) => sec(t)).join(', ')}`);
  }
  if (r.backwards) return fail(`${r.backwards} frame${r.backwards === 1 ? '' : 's'} out of order`);
  if (expect.audioSeconds !== undefined && r.audioSeconds < expect.audioSeconds - 0.1) {
    return fail(`the sound stops at ${sec(r.audioSeconds)} of ${sec(expect.audioSeconds)}`);
  }
  if (r.slowestSec > STALL_SEC) {
    return { id: 'V11', status: 'WARN', detail: `Apple's player: the frame at ${sec(r.slowAt)} took ${r.slowestSec.toFixed(2)} s to decode (may stall)` };
  }
  return { id: 'V11', status: 'PASS', detail: `plays on Apple's player (AVFoundation decodes all ${r.frames} frames${expect.audioSeconds !== undefined ? ' and the sound' : ''})` };
}

/** V11 on a file, or null where the check does not apply (not a Mac, turned off). */
export async function appleDecodeCheck(file: string, fps: number, expect: { frames: number; audioSeconds?: number }): Promise<Check | null> {
  const helper = await appleDecodeHelper();
  if ('off' in helper) return null;
  if ('error' in helper) return { id: 'V11', status: 'WARN', detail: `not checked on Apple's player: ${helper.error}` };
  try {
    const { stdout } = await run(helper.bin, [file, String(fps)], { timeout: 180_000, maxBuffer: 1 << 20 });
    return appleDecodeVerdict(JSON.parse(stdout) as AppleDecodeReport, expect);
  } catch (e) {
    return { id: 'V11', status: 'FAIL', detail: `Apple's player: the decode check crashed (${reason(e)})` };
  }
}
