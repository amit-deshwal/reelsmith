// Converted media kept between projects (RS-1308 speed, 2026-12-22). Importing the same 26 Goa clips converted all of
// them again for every new project (124 s), and each shaky one was steadied again. The finished file is kept in
// ~/.reelsmith/kept-media under a key of the source's content, the settings and the code that made it, and the next
// project gets its own copy. On APFS that copy is a clone: instant, no extra space, and copy-on-write, so a project that
// deletes or rewrites its file cannot touch the kept one, and cleaning up here cannot touch a project. (Never a hard
// link: those share one file.) On another disk it is a plain copy. The oldest-used files go past REELSMITH_KEPT_MEDIA_GB
// (default 20; 0 turns it off).
import { createHash } from 'node:crypto';
import { constants, createReadStream, readFileSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, statfs, utimes, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GB = 1024 ** 3;
const DEFAULT_LIMIT_GB = 20;
/** Nothing is kept when the disk has less than this free. */
const MIN_FREE_BYTES = 10 * GB;
/** An unfinished file older than this was left by a stopped server. */
const STALE_TMP_MS = 6 * 3600_000;
const here = dirname(fileURLToPath(import.meta.url));

/** The folder, or null when turned off. A test or a script run by hand (avsync.mts) keeps nothing unless it names a folder of its own. */
export function keptMediaDir(env: NodeJS.ProcessEnv = process.env, entry = process.argv[1] ?? ''): string | null {
  if (keptMediaLimit(env) <= 0) return null;
  if (env.REELSMITH_KEPT_MEDIA_DIR) return env.REELSMITH_KEPT_MEDIA_DIR;
  return /\.verify\.[cm]?[jt]s$|\.mts$/.test(entry) ? null : join(homedir(), '.reelsmith', 'kept-media');
}

/** The size limit in bytes; 0 = off. */
export function keptMediaLimit(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.REELSMITH_KEPT_MEDIA_GB;
  const gb = raw === undefined || raw.trim() === '' ? DEFAULT_LIMIT_GB : Number(raw);
  return Number.isFinite(gb) && gb >= 0 ? gb * GB : DEFAULT_LIMIT_GB * GB;
}

/** sha256 of the whole file (about 2 GB/s here). */
export async function fileHash(file: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { highWaterMark: 4 << 20, signal })) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

const codeVersions = new Map<string, string>();
/** The text of these code files (paths from this folder) as a hash, read once: an edit to any of them is a new version. */
export function codeVersion(sources: readonly string[]): string {
  const id = sources.join('|');
  let version = codeVersions.get(id);
  if (!version) {
    const hash = createHash('sha256');
    for (const source of sources) hash.update(source).update(readFileSync(join(here, source)));
    version = hash.digest('hex');
    codeVersions.set(id, version);
  }
  return version;
}

/** A program as it is on disk: an ffmpeg update makes new files. */
export async function binaryVersion(bin: string | null): Promise<string> {
  if (!bin) return 'none';
  const info = await stat(bin).catch(() => null);
  return info ? `${bin}:${info.size}:${Math.round(info.mtimeMs)}` : bin;
}

/** A key from everything that decides the file. */
export const keptKey = (kind: string, parts: unknown): string => `${kind}-${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 40)}`;

let serial = 0;
const tmpName = (path: string) => `${path}.${process.pid}.${serial += 1}.tmp`;

/** `from` as a new file `to` (a clone where the disk can), dated now like a file just made. */
async function cloneTo(from: string, to: string): Promise<void> {
  const tmp = tmpName(to);
  try {
    await copyFile(from, tmp, constants.COPYFILE_FICLONE);
    const now = new Date();
    await utimes(tmp, now, now);
    await rename(tmp, to);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

interface KeptNote { bytes: number; note?: unknown }

/** Puts the kept file for `key` at `out`; null when there is none (or it is damaged), else its note. */
export async function takeKept(key: string, out: string, dir = keptMediaDir()): Promise<{ note?: unknown } | null> {
  if (!dir) return null;
  const media = join(dir, `${key}.mp4`), side = join(dir, `${key}.json`);
  try {
    const kept = JSON.parse(await readFile(side, 'utf8')) as KeptNote;
    if (!(kept.bytes > 0) || (await stat(media)).size !== kept.bytes) return null;
    await cloneTo(media, out);
    const now = new Date();
    await utimes(side, now, now).catch(() => {}); // last used
    return { note: kept.note };
  } catch { return null; }
}

/** Keeps a copy of the finished `file` under `key`, then trims the folder. Never throws. */
export async function keep(key: string, file: string, o: { note?: unknown; dir?: string | null; limit?: number } = {}): Promise<boolean> {
  const dir = o.dir === undefined ? keptMediaDir() : o.dir;
  if (!dir) return false;
  try {
    await mkdir(dir, { recursive: true });
    const disk = await statfs(dir);
    if (disk.bavail * disk.bsize < MIN_FREE_BYTES) return false;
    const media = join(dir, `${key}.mp4`), side = join(dir, `${key}.json`);
    await cloneTo(file, media);
    // the note goes last: a file without one was not finished
    const tmp = tmpName(side);
    await writeFile(tmp, JSON.stringify({ bytes: (await stat(media)).size, ...(o.note !== undefined ? { note: o.note } : {}) } satisfies KeptNote));
    await rename(tmp, side);
    await trimKept(dir, o.limit ?? keptMediaLimit());
    return true;
  } catch { return false; }
}

/** Deletes the longest-unused files until the folder is within `limit`, and what a stopped server left half-written. */
export async function trimKept(dir: string, limit: number): Promise<number> {
  const files = (await Promise.all((await readdir(dir)).map(async (name) => {
    const info = await stat(join(dir, name)).catch(() => null);
    return info?.isFile() ? { name, size: info.size, at: info.mtimeMs } : null;
  }))).filter((f) => f !== null);
  const sides = new Map(files.filter((f) => f.name.endsWith('.json')).map((f) => [f.name.slice(0, -5), f]));
  let removed = 0;
  const remove = async (name: string) => { await rm(join(dir, name), { force: true }); removed += 1; };
  const media = [];
  for (const f of files) {
    if (f.name.endsWith('.mp4')) media.push({ ...f, key: f.name.slice(0, -4), at: sides.get(f.name.slice(0, -4))?.at ?? f.at });
    else if (f.name.endsWith('.tmp') && Date.now() - f.at > STALE_TMP_MS) await remove(f.name);
  }
  let total = media.reduce((sum, f) => sum + f.size, 0);
  for (const f of media.sort((a, b) => a.at - b.at)) {
    if (total <= limit) break;
    await remove(`${f.key}.json`);
    await remove(f.name);
    total -= f.size;
  }
  return removed;
}
