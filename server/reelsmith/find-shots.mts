// RS-1256: try shot search on real footage without the app: the same visual model the app uses (SigLIP 2, read from
// the installed model folder), the same ranking (director/shotSearch.ts).
//   node --import tsx server/reelsmith/find-shots.mts <clips folder> "a calm lake" "friends laughing" [--every 3] [--limit 4]
// Clips are numbered #1.. in the folder's sorted order, like reels_director_options numbers them. Vectors are cached in
// the temp folder (per file size and time), so the second question costs seconds.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { env } from '@huggingface/transformers';
import { ffmpegBin, ffprobeBin } from '../media-binaries.ts';
import { loadVisualModel } from '../../shared/reelsmith/visualModel.ts';
import { SEMANTIC_INFERENCE_CONTRACT } from '../../shared/vector-inference-contract.ts';
import { samplePlanKey, videoSamplePlan } from '../../src/media/semantic-search/mediaFrames.ts';
import { DEFAULT_SAMPLING_CONFIG } from '../../src/media/semantic-search/samplingConfig.ts';
import { searchMoments, showsOf, type FrameVector } from '../../src/reelsmith/director/shotSearch.ts';

const EDGE = SEMANTIC_INFERENCE_CONTRACT.inputEdge;
const args = process.argv.slice(2);
const flag = (name: string, fallback: number) => { const i = args.indexOf(name); if (i < 0) return fallback; const v = Number(args[i + 1]); args.splice(i, 2); return v; };
const every = flag('--every', DEFAULT_SAMPLING_CONFIG.intervalSeconds);
const limit = flag('--limit', 4);
const [folderArg, ...queries] = args;
if (!folderArg || !queries.length) throw new Error('usage: find-shots.mts <clips folder> "phrase" ["phrase"...] [--every 3] [--limit 4]');

env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = join(homedir(), '.reelsmith', 'asr-models');
const model = await loadVisualModel('cpu');

const plan = { ...DEFAULT_SAMPLING_CONFIG, intervalSeconds: every };
const isPhoto = (file: string) => /\.(jpe?g|png)$/i.test(file);
/** The seconds the app would read of this file. */
const timesOf = (file: string): number[] => (isPhoto(file) ? [0]
  : videoSamplePlan(Number(execFileSync(ffprobeBin(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString()), plan).map((s) => s.sampleTime));

/** One raw RGBA frame, squashed to the model's square (the app's processor squashes too); null when there is none there. */
function frameAt(file: string, atSec: number): Promise<Buffer | null> {
  return new Promise((done, fail) => {
    const ff = spawn(ffmpegBin(), ['-v', 'error', ...(isPhoto(file) ? [] : ['-ss', String(atSec)]), '-i', file, '-an', '-frames:v', '1', '-vf', `scale=${EDGE}:${EDGE}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
    const chunks: Buffer[] = [];
    ff.stdout.on('data', (d: Buffer) => chunks.push(d));
    ff.stderr.resume();
    ff.on('error', fail);
    ff.on('close', () => { const all = Buffer.concat(chunks), size = EDGE * EDGE * 4; done(all.length >= size ? all.subarray(0, size) : null); });
  });
}

const folder = resolve(folderArg);
const files = readdirSync(folder).filter((f) => /\.(mov|mp4|m4v|jpe?g|png)$/i.test(f)).sort();
const cacheDir = join(tmpdir(), 'rs-find-shots');
mkdirSync(cacheDir, { recursive: true });
const all: FrameVector[] = [];
const started = Date.now();
for (const [i, f] of files.entries()) {
  const path = join(folder, f);
  const st = statSync(path);
  const cache = join(cacheDir, `${f}-${st.size}-${Math.round(st.mtimeMs)}-${samplePlanKey(plan).replaceAll('/', '_')}-${SEMANTIC_INFERENCE_CONTRACT.id}.json`);
  let rows: Array<{ t: number; v: number[] }>;
  if (existsSync(cache)) rows = JSON.parse(readFileSync(cache, 'utf8'));
  else {
    rows = [];
    for (const t of timesOf(path)) {
      const rgba = await frameAt(path, t);
      if (rgba) rows.push({ t, v: await model.embedImage(new Uint8ClampedArray(rgba), EDGE, EDGE) });
    }
    writeFileSync(cache, JSON.stringify(rows));
  }
  for (const r of rows) all.push({ assetId: `#${i + 1}`, sampleTime: r.t, vector: r.v });
  process.stderr.write(`\r${i + 1}/${files.length} clips, ${all.length} frames, ${Math.round((Date.now() - started) / 1000)} s`);
}
process.stderr.write('\n');
for (const q of queries) {
  const qv = await model.embedText(q);
  const hits = searchMoments(all, qv, { limit });
  console.log(`\n"${q}"`);
  for (const h of hits) console.log(`  ${h.assetId}@${h.atSec}  shows ${showsOf(h.match)}  match ${h.match}  (${files[Number(h.assetId.slice(1)) - 1]})`);
}
