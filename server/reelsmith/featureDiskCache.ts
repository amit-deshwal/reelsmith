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

const versions = new Map<string, string>();
/** The text of these code files (paths from this folder) as a short hash, read once. */
function versionOf(sources: readonly string[]): string {
  const id = sources.join('|');
  const known = versions.get(id);
  if (known) return known;
  const h = createHash('sha1');
  for (const f of sources) { try { h.update(readFileSync(join(here, f))); } catch { h.update(f); } }
  const version = h.digest('hex').slice(0, 12);
  versions.set(id, version);
  return version;
}
export const featuresVersion = (): string => versionOf(SOURCES);

/** The id the Mac's H.264 encoder puts on its own note (an SEI message) in the video data. */
const ENCODER_NOTE = Buffer.from('47564adc5c4c433f94efc5113cd143a8', 'hex');

/**
 * Blanks the encoder's note in the head of a converted import. The import's conversion gives the same bytes for the same
 * clip every time, except for two bytes in this note, so every new project of the same clips had new keys and read all
 * of them again (100 s of stage 1, 2026-12-22). The note says nothing about the picture. H.264 only: `06 05 <size>`
 * comes before the id, and the four bytes before those hold the note's length.
 */
export function withoutEncoderNote(head: Buffer): Buffer {
  for (let at = head.indexOf(ENCODER_NOTE); at >= 0; at = head.indexOf(ENCODER_NOTE, at + ENCODER_NOTE.length)) {
    if (at < 7 || head[at - 3] !== 6 || head[at - 2] !== 5) continue;
    const end = at - 3 + head.readUInt32BE(at - 7);
    // a length past a real note's size means these bytes are not one
    if (end > at && end - at <= 256) head.fill(0, at, Math.min(end, head.length));
  }
  return head;
}

/** The file's content key: its size and the hash of its first 4 MB (without the encoder's own note). */
export async function contentKey(file: string): Promise<string> {
  const fh = await open(file, 'r');
  try {
    const { size } = await fh.stat();
    const buf = Buffer.alloc(Math.min(HEAD_BYTES, size));
    await fh.read(buf, 0, buf.length, 0);
    return `${size.toString(36)}-${createHash('sha1').update(withoutEncoderNote(buf)).digest('hex').slice(0, 24)}`;
  } finally { await fh.close(); }
}

const pathOf = (content: string, fps: number, image: boolean, dir: string) => join(dir, `${content}-${fps}${image ? '-img' : ''}-${featuresVersion()}.json`);

export async function readFeatures(content: string, fps: number, image: boolean, dir = featuresDir()): Promise<ClipFeatures | null> {
  try { return JSON.parse(await readFile(pathOf(content, fps, image, dir), 'utf8')) as ClipFeatures; } catch { return null; }
}

/** Kept only when the analysis read everything: a run where the sound or flaw helpers were missing is read again later. */
export async function writeFeatures(content: string, fps: number, image: boolean, features: ClipFeatures, dir = featuresDir()): Promise<boolean> {
  if (!image && (features.sounds === undefined || features.flaws === undefined)) return false;
  return save(pathOf(content, fps, image, dir), features);
}

let saves = 0;
async function save(path: string, value: unknown): Promise<boolean> {
  try {
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.${saves += 1}.tmp`;
    await writeFile(tmp, JSON.stringify(value));
    await rename(tmp, path);
    return true;
  } catch { return false; }
}

/**
 * Any other reading of a file, kept the same way: by its content, the code that makes it (`sources`, paths from this
 * folder) and `variant` (what else decides it). A null answer is not kept.
 */
export async function keptByContent<T>(kind: string, file: string, sources: readonly string[], make: () => Promise<T>, o: { variant?: string; dir?: string } = {}): Promise<T> {
  const content = await contentKey(file).catch(() => null);
  if (!content) return make();
  const variant = o.variant ? `-${createHash('sha1').update(o.variant).digest('hex').slice(0, 10)}` : '';
  const path = join(o.dir ?? featuresDir(), `${content}-${kind}${variant}-${versionOf(sources)}.json`);
  try { return JSON.parse(await readFile(path, 'utf8')) as T; } catch { /* not read before */ }
  const made = await make();
  if (made !== null && made !== undefined) await save(path, made);
  return made;
}
