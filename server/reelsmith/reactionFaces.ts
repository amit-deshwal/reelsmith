// RS-1314: looks for faces around a clip's laughs, cheers and shouts (shared/reelsmith/reactionFaces.ts says why). ffmpeg
// decodes those few seconds at five frames a second and the rs-faces helper (Apple Vision) finds the faces. Kept by the
// clip's content, so only the first project of a clip waits for it.
import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import type { SoundMoment } from '../../shared/reelsmith/clipSounds.ts';
import { LOOK_HZ, reactionSpans, type FaceLook } from '../../shared/reelsmith/reactionFaces.ts';
import { ffmpegBin } from '../media-binaries.ts';
import { HDR_TO_SDR_FILTERS, probeVideo } from '../media-normalization.ts';
import { serial, type Raw } from './facePeople.ts';
import { facesHelper } from './facePeopleHelper.ts';
import { keptByContent } from './featureDiskCache.ts';

const exec = promisify(execFile);
/** Long edge of the frames looked at: a face worth opening on is over 50 px here. */
const EDGE = 720;
/** Vision's capture quality below which a face is a blur or turned away. */
const MIN_Q = 0.2;
/** Smaller than this share of the frame's height nobody can read it. */
const MIN_H = 0.045;
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

const lookOf = (t: number, raw: readonly Raw[], h: number): FaceLook => {
  const faces = raw.filter((r) => r.box[3] / h >= MIN_H && (r.q < 0 || r.q >= MIN_Q)).sort((a, b) => b.box[3] - a.box[3]);
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return { t: Math.round(t * 100) / 100, h: r3((faces[0]?.box[3] ?? 0) / h), n: faces.length, q: r3(faces[0]?.q ?? 0) };
};

async function look(file: string, sounds: readonly SoundMoment[]): Promise<FaceLook[] | null> {
  const helper = await facesHelper();
  if ('error' in helper) return null;
  const probe = await probeVideo(file);
  const spans = reactionSpans(sounds, probe.duration || 0);
  if (!spans.length) return [];
  const s = Math.min(1, EDGE / Math.max(probe.width, probe.height));
  const w = even(probe.width * s), h = even(probe.height * s), size = w * h * 4;
  const vf = [`fps=${LOOK_HZ}`, `scale=${w}:${h}:flags=area`, ...(probe.hdr === true ? HDR_TO_SDR_FILTERS : []), 'format=bgra'].join(',');
  const hw = process.platform === 'darwin' && process.env.REELSMITH_ANALYSIS_HWACCEL !== '0' ? ['-hwaccel', 'videotoolbox'] : [];
  return serial(async () => {
    const child = spawn(helper.bin, [String(w), String(h)], { stdio: ['pipe', 'pipe', 'ignore'] });
    child.stdin.on('error', () => {});
    const done = new Promise<void>((resolve, reject) => { child.once('error', reject); child.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`rs-faces exited with ${code}`)))); });
    done.catch(() => {});
    const times: number[] = [], looks: FaceLook[] = [];
    const lines = createInterface({ input: child.stdout }).on('line', (line) => { looks.push(lookOf(times[looks.length]!, JSON.parse(line) as Raw[], h)); });
    const read = new Promise<void>((resolve) => lines.once('close', resolve));
    try {
      for (const span of spans) {
        const { stdout } = await exec(ffmpegBin(), ['-v', 'error', ...hw, '-ss', String(span.from), '-t', String(span.to - span.from), '-i', file, '-an', '-sn', '-dn', '-vf', vf, '-f', 'rawvideo', 'pipe:1'], { encoding: 'buffer', maxBuffer: 1 << 29 });
        for (let k = 0; (k + 1) * size <= stdout.length; k += 1) {
          times.push(span.from + k / LOOK_HZ);
          if (!child.stdin.write(stdout.subarray(k * size, (k + 1) * size))) await Promise.race([new Promise((r) => child.stdin.once('drain', r)), done]);
        }
      }
      child.stdin.end();
      await Promise.all([done, read]);
      return looks;
    } finally { child.kill(); }
  });
}

/** The faces around the clip's reactions, or undefined when they cannot be read here (no helper, an unreadable file). */
export async function reactionFaces(file: string, sounds: readonly SoundMoment[] | undefined): Promise<FaceLook[] | undefined> {
  if (!sounds?.length) return sounds ? [] : undefined;
  const spans = reactionSpans(sounds, Number.MAX_SAFE_INTEGER);
  if (!spans.length) return [];
  const kept = await keptByContent('reaction-faces', file, ['reactionFaces.ts', '../../shared/reelsmith/reactionFaces.ts'], () => look(file, sounds), { variant: JSON.stringify(spans) }).catch(() => null);
  return kept ?? undefined;
}
