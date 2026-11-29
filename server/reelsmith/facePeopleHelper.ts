// RS-1282: the face helper (rs-faces), built like the person matte helper (personMatteHelper.ts): its Swift source
// (facePeopleSwift.ts) is written to ~/.reelsmith/bin and built with the Command Line Tools' swiftc on first use, named
// by a hash of the source. Needs macOS 12+. OPENCHATCUT_FACES names a ready-built helper, or `off`.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { FACES_SWIFT } from './facePeopleSwift.ts';
import { buildSwiftHelper, reason } from './retimeHelper.ts';

const run = promisify(execFile);

export function facesBinPath(dir = join(homedir(), '.reelsmith', 'bin')): string {
  const hash = createHash('sha256').update(FACES_SWIFT).digest('hex').slice(0, 12);
  return join(dir, `rs-faces-${hash}`);
}

let ready: Promise<{ bin: string } | { error: string }> | null = null;

/** The built helper, or why there is none. Decided once per process. */
export function facesHelper(): Promise<{ bin: string } | { error: string }> {
  ready ??= (async () => {
    const override = process.env.OPENCHATCUT_FACES;
    if (override === 'off') return { error: 'face reading is turned off (OPENCHATCUT_FACES=off)' };
    if (!override && process.platform !== 'darwin') return { error: 'telling people apart needs a Mac' };
    const bin = override || facesBinPath();
    if (override && !existsSync(override)) return { error: `OPENCHATCUT_FACES names a missing file (${override})` };
    if (!existsSync(bin)) {
      try { await buildSwiftHelper(bin, FACES_SWIFT); } catch (e) { return { error: `the face helper could not be set up: ${reason(e)}` }; }
    }
    try {
      const { stdout } = await run(bin, ['--probe'], { timeout: 15_000 });
      return (JSON.parse(stdout) as { supported?: unknown }).supported === true ? { bin } : { error: 'telling people apart needs macOS 12 or later' };
    } catch (e) {
      return { error: `the face helper is not available: ${reason(e)}` };
    }
  })();
  return ready;
}
