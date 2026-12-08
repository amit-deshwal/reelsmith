// Clip features on disk (2026-12-08). The analysis was cached only in the dev server's memory, so every restart, and
// every re-import of the same clips (a new upload name), read all of them again: 6-7 minutes of stage 1 on the 26 Goa
// clips, and a build that waited on it ran past the 3-minute tool limit. Keyed by the file's content (its size and a
// hash of its first 4 MB: uploads are never rewritten in place), the frame rate, and the analysis code's own text, so
// a change to the extractor reads the clips again.
import { createHash } from 'node:crypto';
import { open, mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ClipFeatures } from '../../src/reelsmith/assembler/scoring';

export const featuresDir = () => process.env.REELSMITH_FEATURES_DIR || join(homedir(), '.reelsmith', 'clip-features');

const HEAD_BYTES = 4 * 1024 * 1024;
const here = dirname(fileURLToPath(import.meta.url));
/** the files whose code decides the features: a change to any of them is a new version */
const SOURCES = ['clipFeatures.ts', 'clipSounds.ts', 'footageFlaws.ts', '../../shared/reelsmith/footageFlaws.ts', '../../shared/reelsmith/shotColor.ts'];

let version: string | undefined;
export function featuresVersion(): string {
  if (version) return version;
  const h = createHash('sha1');
  for (const f of SOURCES) { try { h.update(readFileSync(join(here, f))); } catch { h.update(f); } }
  return (version = h.digest('hex').slice(0, 12));
}

/** The file's content key: its size and the hash of its first 4 MB. */
export async function contentKey(file: string): Promise<string> {
  const fh = await open(file, 'r');
  try {
    const { size } = await fh.stat();
    const buf = Buffer.alloc(Math.min(HEAD_BYTES, size));
    await fh.read(buf, 0, buf.length, 0);
    return `${size.toString(36)}-${createHash('sha1').update(buf).digest('hex').slice(0, 24)}`;
  } finally { await fh.close(); }
}

const pathOf = (content: string, fps: number, image: boolean, dir: string) => join(dir, `${content}-${fps}${image ? '-img' : ''}-${featuresVersion()}.json`);

export async function readFeatures(content: string, fps: number, image: boolean, dir = featuresDir()): Promise<ClipFeatures | null> {
  try { return JSON.parse(await readFile(pathOf(content, fps, image, dir), 'utf8')) as ClipFeatures; } catch { return null; }
}

/** Kept only when the analysis read everything: a run where the sound or flaw helpers were missing is read again later. */
export async function writeFeatures(content: string, fps: number, image: boolean, features: ClipFeatures, dir = featuresDir()): Promise<boolean> {
  if (!image && (features.sounds === undefined || features.flaws === undefined)) return false;
  try {
    await mkdir(dir, { recursive: true });
    const path = pathOf(content, fps, image, dir);
    const tmp = `${path}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(features));
    await rename(tmp, path);
    return true;
  } catch { return false; }
}
