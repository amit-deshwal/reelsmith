// RS-1274: the person matte helper (rs-matte), built like the slow-motion helper (retimeHelper.ts): its Swift source
// (personMatteSwift.ts) is written to ~/.reelsmith/bin and built with the Command Line Tools' swiftc on first use, named
// by a hash of the source. It needs macOS 12+ (Apple Vision's person segmentation). Without it (another system, no
// Command Line Tools, OPENCHATCUT_MATTE=off) the effects segment each frame with MediaPipe in the page, as before.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { MATTE_SWIFT } from './personMatteSwift.ts';
import { buildSwiftHelper, reason } from './retimeHelper.ts';

const run = promisify(execFile);

/** Where the helper for this version of the source lives. */
export function matteBinPath(dir = join(homedir(), '.reelsmith', 'bin')): string {
  const hash = createHash('sha256').update(MATTE_SWIFT).digest('hex').slice(0, 12);
  return join(dir, `rs-matte-${hash}`);
}

let ready: Promise<{ bin: string } | { error: string }> | null = null;

/** The built helper, or why there is none. Decided once per process (a restart tries again). OPENCHATCUT_MATTE names a
 *  ready-built helper, or `off` to keep MediaPipe (for checking the fallback). */
export function personMatteHelper(): Promise<{ bin: string } | { error: string }> {
  ready ??= (async () => {
    const override = process.env.OPENCHATCUT_MATTE;
    if (override === 'off') return { error: 'person mattes are turned off (OPENCHATCUT_MATTE=off)' };
    if (!override && process.platform !== 'darwin') return { error: 'person mattes ahead of time need a Mac' };
    const bin = override || matteBinPath();
    if (override && !existsSync(override)) return { error: `OPENCHATCUT_MATTE names a missing file (${override})` };
    if (!existsSync(bin)) {
      try { await buildSwiftHelper(bin, MATTE_SWIFT); } catch (e) { return { error: `the person matte helper could not be set up: ${reason(e)}` }; }
    }
    try {
      const { stdout } = await run(bin, ['--probe'], { timeout: 15_000 });
      return (JSON.parse(stdout) as { supported?: unknown }).supported === true ? { bin } : { error: 'person mattes need macOS 12 or later' };
    } catch (e) {
      return { error: `the person matte helper is not available: ${reason(e)}` };
    }
  })();
  return ready;
}

/** Forget the decision (tests). */
export function resetPersonMatteHelper(): void { ready = null; }
