// RS-1290: the point tracker helper (rs-track), built like the face helper (facePeopleHelper.ts): its Swift source
// (pointTrackSwift.ts) is written to ~/.reelsmith/bin and built with the Command Line Tools' swiftc on first use, named
// by a hash of the source. OPENCHATCUT_TRACK names a ready-built helper, or `off`.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { TRACK_SWIFT } from './pointTrackSwift.ts';
import { buildSwiftHelper, reason } from './retimeHelper.ts';

const run = promisify(execFile);

export function trackBinPath(dir = join(homedir(), '.reelsmith', 'bin')): string {
  const hash = createHash('sha256').update(TRACK_SWIFT).digest('hex').slice(0, 12);
  return join(dir, `rs-track-${hash}`);
}

let ready: Promise<{ bin: string } | { error: string }> | null = null;

/** The built helper, or why there is none. Decided once per process. */
export function trackHelper(): Promise<{ bin: string } | { error: string }> {
  ready ??= (async () => {
    const override = process.env.OPENCHATCUT_TRACK;
    if (override === 'off') return { error: 'tracking is turned off (OPENCHATCUT_TRACK=off)' };
    if (!override && process.platform !== 'darwin') return { error: 'following a moving thing needs a Mac' };
    const bin = override || trackBinPath();
    if (override && !existsSync(override)) return { error: `OPENCHATCUT_TRACK names a missing file (${override})` };
    if (!existsSync(bin)) {
      try { await buildSwiftHelper(bin, TRACK_SWIFT); } catch (e) { return { error: `the tracker could not be set up: ${reason(e)}` }; }
    }
    try {
      const { stdout } = await run(bin, ['--probe'], { timeout: 15_000 });
      return (JSON.parse(stdout) as { supported?: unknown }).supported === true ? { bin } : { error: 'tracking needs macOS 11 or later' };
    } catch (e) {
      return { error: `the tracker is not available: ${reason(e)}` };
    }
  })();
  return ready;
}
