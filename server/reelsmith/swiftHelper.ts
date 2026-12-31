// A Swift helper of ours: its source is written to ~/.reelsmith/bin and built with the Command Line Tools' swiftc on
// first use, named by a hash of the source. An environment variable names a ready-built one, or `off`.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildSwiftHelper, reason } from './retimeHelper.ts';

const run = promisify(execFile);

export interface SwiftHelperSpec {
  /** file name stem: rs-<name>-<hash> */
  name: string;
  source: string;
  env: string;
  /** the errors the caller is given */
  off: string;
  notMac: string;
  setup: string;
  unavailable: string;
  unsupported: string;
}

export function swiftHelper(spec: SwiftHelperSpec) {
  /** Where the helper for this version of the source lives. */
  const binPath = (dir = join(homedir(), '.reelsmith', 'bin')) =>
    join(dir, `rs-${spec.name}-${createHash('sha256').update(spec.source).digest('hex').slice(0, 12)}`);
  let ready: Promise<{ bin: string } | { error: string }> | null = null;
  /** The built helper, or why there is none. Decided once per process (a restart tries again). */
  const helper = (): Promise<{ bin: string } | { error: string }> => {
    ready ??= (async () => {
      const override = process.env[spec.env];
      if (override === 'off') return { error: `${spec.off} (${spec.env}=off)` };
      if (!override && process.platform !== 'darwin') return { error: spec.notMac };
      const bin = override || binPath();
      if (override && !existsSync(override)) return { error: `${spec.env} names a missing file (${override})` };
      if (!existsSync(bin)) {
        try { await buildSwiftHelper(bin, spec.source); } catch (e) { return { error: `${spec.setup}: ${reason(e)}` }; }
      }
      try {
        const { stdout } = await run(bin, ['--probe'], { timeout: 15_000 });
        return (JSON.parse(stdout) as { supported?: unknown }).supported === true ? { bin } : { error: spec.unsupported };
      } catch (e) {
        return { error: `${spec.unavailable}: ${reason(e)}` };
      }
    })();
    return ready;
  };
  /** Forget the decision (tests). */
  const reset = () => { ready = null; };
  return { binPath, helper, reset };
}
