// RS-1286: footage that should not be used, and shaky shots. Per clip, on the server:
//  - text burned into the picture: a frame every TEXT_STEP (2) s, 960 px on its long edge, read by the rs-text helper (Apple
//    Vision's on-device text recogniser, built on first use like rs-sounds); the same frames, in grey, give the bars;
//  - camera shake (clips not from an iPhone: an iPhone steadies its own video): 12 frames a second, 192 px wide, for
//    the first SHAKE_SEC s, the camera path from frame to frame.
// The readings (shared/reelsmith/footageFlaws.ts) are cached by content in ~/.reelsmith/footage.
// OPENCHATCUT_TEXT names a ready-built helper, or `off` (then text is not read; bars and shake still are).
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { ffmpegBin, ffprobeBin } from '../media-binaries.ts';
import { HDR_TO_SDR_FILTERS, probeVideo } from '../media-normalization.ts';
import { burnedText, contentRect, shakeOf, type FootageFlaws, type TextFrame, type TextLine } from '../../shared/reelsmith/footageFlaws.ts';
import { contentKey } from './featureDiskCache.ts';
import { TEXT_SWIFT } from './footageTextSwift.ts';
import { buildSwiftHelper, reason } from './retimeHelper.ts';

const run = promisify(execFile);
/** Bump when the readings change, so cached clips are read again. */
const FLAWS_RULE = 'flaws-2';
export const TEXT_STEP = 2;
const TEXT_EDGE = 960;
const MAX_TEXT_FRAMES = 60;
const SHAKE_FPS = 12;
const SHAKE_W = 192;
const SHAKE_SEC = 20;

const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
const hw = () => (process.platform === 'darwin' && process.env.REELSMITH_ANALYSIS_HWACCEL !== '0' ? ['-hwaccel', 'videotoolbox'] : []);

export function textBinPath(dir = join(homedir(), '.reelsmith', 'bin')): string {
  return join(dir, `rs-text-${createHash('sha256').update(TEXT_SWIFT).digest('hex').slice(0, 12)}`);
}

let ready: Promise<{ bin: string } | { error: string }> | null = null;
/** The built text helper, or why there is none. Decided once per process. */
export function textHelper(): Promise<{ bin: string } | { error: string }> {
  ready ??= (async () => {
    const override = process.env.OPENCHATCUT_TEXT;
    if (override === 'off') return { error: 'reading text in clips is turned off (OPENCHATCUT_TEXT=off)' };
    if (!override && process.platform !== 'darwin') return { error: 'reading text in clips needs a Mac' };
    const bin = override || textBinPath();
    if (override && !existsSync(override)) return { error: `OPENCHATCUT_TEXT names a missing file (${override})` };
    if (!existsSync(bin)) {
      try { await buildSwiftHelper(bin, TEXT_SWIFT); } catch (e) { return { error: `the text helper could not be set up: ${reason(e)}` }; }
    }
    try {
      const { stdout } = await run(bin, ['--probe'], { timeout: 15_000 });
      return (JSON.parse(stdout) as { supported?: unknown }).supported === true ? { bin } : { error: 'reading text needs macOS 12 or later' };
    } catch (e) { return { error: `the text helper is not available: ${reason(e)}` }; }
  })();
  return ready;
}

interface Probe { width: number; height: number; duration: number; hdr: boolean; iphone: boolean }

async function probe(file: string): Promise<Probe | null> {
  try {
    const meta = await probeVideo(file);
    if (!meta.width || !meta.height) return null;
    const { stdout } = await run(ffprobeBin(), ['-v', 'error', '-show_entries', 'format_tags', '-of', 'json', file], { timeout: 15_000, maxBuffer: 1 << 20 });
    const tags = Object.fromEntries(Object.entries((JSON.parse(stdout) as { format?: { tags?: Record<string, string> } }).format?.tags ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    return {
      width: meta.width, height: meta.height, duration: meta.duration || 0, hdr: !!meta.hdr,
      iphone: /apple/i.test(tags['com.apple.quicktime.make'] ?? '') || /iphone/i.test(tags['com.apple.quicktime.model'] ?? ''),
    };
  } catch { return null; }
}

/** Raw frames from ffmpeg, `size` bytes each, handed on one at a time. */
function decode(args: string[], size: number, onFrame: (f: Buffer) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const ff = spawn(ffmpegBin(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let pending: Buffer = Buffer.alloc(0), err = '';
    ff.stdout.on('data', (c: Buffer) => {
      pending = pending.length ? Buffer.concat([pending, c]) : c;
      while (pending.length >= size) { onFrame(Buffer.from(pending.subarray(0, size))); pending = pending.subarray(size); }
    });
    ff.stderr.on('data', (c: Buffer) => { err += c.toString(); });
    ff.on('error', reject);
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exit ${code}: ${err.trim().slice(-300)}`))));
  });
}

const grayOf = (bgra: Buffer) => {
  const out = new Uint8Array(bgra.length / 4);
  for (let i = 0, j = 0; j < out.length; i += 4, j += 1) out[j] = (bgra[i]! * 29 + bgra[i + 1]! * 150 + bgra[i + 2]! * 77) >> 8;
  return out;
};

/** Text lines per sampled frame (via rs-text when there is one) and the same frames in grey, for the bars. */
async function readTextFrames(file: string, p: Probe, bin: string | null): Promise<{ text: TextFrame[] | null; gray: { w: number; h: number; frames: Uint8Array[] } }> {
  const s = TEXT_EDGE / Math.max(p.width, p.height, TEXT_EDGE);
  const w = even(p.width * s), h = even(p.height * s);
  const count = Math.max(1, Math.min(MAX_TEXT_FRAMES, Math.floor(p.duration / TEXT_STEP) || 1));
  const filters = [`fps=${1 / TEXT_STEP}`, `scale=${w}:${h}:flags=area`, ...(p.hdr ? HDR_TO_SDR_FILTERS : []), 'format=bgra'];
  const args = ['-v', 'error', ...hw(), '-i', file, '-an', '-sn', '-dn', '-vf', filters.join(','), '-frames:v', String(count), '-f', 'rawvideo', 'pipe:1'];
  const gray: Uint8Array[] = [];
  if (!bin) {
    await decode(args, w * h * 4, (f) => gray.push(grayOf(f)));
    return { text: null, gray: { w, h, frames: gray } };
  }
  const helper = spawn(bin, [String(w), String(h)], { stdio: ['pipe', 'pipe', 'pipe'] });
  helper.stdin.on('error', () => {});
  const text: TextFrame[] = [];
  let helperErr = '';
  helper.stderr.on('data', (c: Buffer) => { helperErr += c.toString(); });
  createInterface({ input: helper.stdout }).on('line', (line) => {
    let lines: TextLine[] = [];
    try { lines = JSON.parse(line) as TextLine[]; } catch { /* a partial line at a crash: the exit code says it */ }
    text.push({ t: text.length * TEXT_STEP, lines });
  });
  const closed = new Promise<number | null>((resolve) => helper.on('close', resolve));
  try {
    await decode(args, w * h * 4, (f) => { gray.push(grayOf(f)); helper.stdin.write(f); });
  } finally { helper.stdin.end(); }
  const code = await closed;
  if (code !== 0) throw new Error(helperErr.trim().split('\n').slice(-2).join(' ') || `rs-text exited with ${code}`);
  return { text, gray: { w, h, frames: gray } };
}

/** Grey frames for the shake: SHAKE_FPS a second, SHAKE_W wide, from `fromSec` for up to SHAKE_SEC. */
export async function shakeFrames(file: string, fromSec = 0, seconds = SHAKE_SEC, known?: Probe): Promise<{ w: number; h: number; frames: Uint8Array[] } | null> {
  const p = known ?? await probe(file);
  if (!p) return null;
  const w = SHAKE_W, h = even((SHAKE_W * p.height) / p.width);
  const frames: Uint8Array[] = [];
  const filters = [`fps=${SHAKE_FPS}`, `scale=${w}:${h}:flags=area`, 'format=gray'];
  await decode(['-v', 'error', ...hw(), ...(fromSec > 0 ? ['-ss', String(fromSec)] : []), '-t', String(seconds), '-i', file, '-an', '-sn', '-dn', '-vf', filters.join(','), '-f', 'rawvideo', 'pipe:1'], w * h, (f) => frames.push(new Uint8Array(f)));
  return { w, h, frames };
}

/** The shake of a file (or a stretch of it), % of the width; undefined when it cannot be measured. */
export async function measureShake(file: string, fromSec = 0, seconds = SHAKE_SEC): Promise<number | undefined> {
  const g = await shakeFrames(file, fromSec, seconds);
  return g ? shakeOf(g) : undefined;
}

const flawsDir = () => join(homedir(), '.reelsmith', 'footage');

/** One reading at a time (the decodes and Vision are heavy; the clip analysis already runs three clips side by side). */
let queue: Promise<unknown> = Promise.resolve();

/** What is wrong with a clip's footage (text, bars, shake), or undefined when it cannot be read. Cached. */
export function footageFlaws(file: string): Promise<FootageFlaws | undefined> {
  const work = async (): Promise<FootageFlaws | undefined> => {
    // by content, so a change to another part of the clip analysis (a new version of the clip features) keeps these
    const key = await contentKey(file).catch(() => null);
    if (!key) return undefined;
    const cache = join(flawsDir(), `${createHash('sha256').update(`${FLAWS_RULE}|${key}`).digest('hex').slice(0, 24)}.json`);
    const hit = await readFile(cache, 'utf8').then((s) => JSON.parse(s) as FootageFlaws).catch(() => null);
    if (hit) return hit;
    const p = await probe(file);
    if (!p) return undefined;
    const helper = await textHelper();
    const bin = 'bin' in helper ? helper.bin : null;
    const [read, shakeG] = await Promise.all([
      readTextFrames(file, p, bin).catch(() => null),
      p.iphone ? Promise.resolve(null) : shakeFrames(file, 0, SHAKE_SEC, p).catch(() => null),
    ]);
    const text = read?.text ? burnedText(read.text, TEXT_STEP) : undefined;
    const content = read ? contentRect(read.gray) : undefined;
    const shake = shakeG ? shakeOf(shakeG) : undefined;
    const out: FootageFlaws = { ...(text?.length ? { text } : {}), ...(content ? { content } : {}), ...(shake !== undefined ? { shake } : {}), ...(p.iphone ? { iphone: true } : {}) };
    // a clip whose text could not be read is not cached: the next run tries again
    if (read && (read.text || !bin)) await mkdir(flawsDir(), { recursive: true }).then(() => writeFile(cache, JSON.stringify(out))).catch(() => {});
    return out;
  };
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}
