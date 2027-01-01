// RS-109: shot tags for the assets of a recipe run, from the visual model's image vectors.
// If the visual-semantics pack is already installed, clips that are not indexed yet are read here (nothing is
// downloaded: with no pack and no vectors this returns no tags and the assemblers use their score-only picks).
import { sourceRevisionOf } from '../editor/mediaSourceRevision';
import type { MediaAsset } from '../editor/types';
import { fetchModelPackCatalog } from '../../shared/model-packs/client';
import { SemanticClient } from '../media/semantic-search/semanticClient';
import { indexSemanticAssets } from '../media/semantic-search/semanticOperations';
import { isSemanticMedia, sparselySampled } from '../media/semantic-search/mediaFrames';
import { readSemanticVectors, replaceAssetVectors } from '../media/semantic-search/vectorStore';
import { keepClipVectors, keptClipVectors, phraseVectors } from './clipVectorCache';
import { embedTagPrompts, SHOT_TAG_INFO, SHOT_TAGS, tagClips, type ClipShotTags, type TagPrompts } from './shotTags';
import { pageWork, pageWorkTurn } from './pageWork';
import { BACK_PROMPTS, FRONT_PROMPTS, fromBehind } from './director/seenFromBehind';
import type { FramePixels } from '../media/semantic-search/types';

/** More clips than this are not read automatically (index them from the Media pool instead). */
const MAX_AUTO_INDEX = 200;
/** How long one caller waits for the reading; the reading itself goes on and the next caller joins it. */
const SHOT_TAG_LIMIT_MS = 120_000;
/** The wait on a reading that already outlasted one caller: a build must not pay the full limit a second time. */
const SLOW_WAIT_MS = 20_000;
/** A reading that gets nowhere for this long (a model that never loads) is stopped. */
const STALL_MS = 120_000;
const PACK_ID = 'visual-semantics-lite';

let promptCache: TagPrompts | null = null;
const TAG_PHRASES = SHOT_TAGS.flatMap((tag) => SHOT_TAG_INFO[tag].prompts);

/** The tag phrases' vectors, through the kept ones; `embed` is asked only for phrases never read in this browser. */
async function tagPrompts(embed: (texts: string[]) => Promise<number[][]>): Promise<TagPrompts> {
  const vectors = await phraseVectors(TAG_PHRASES, embed);
  const byText = new Map(TAG_PHRASES.map((text, i) => [text, vectors[i]!]));
  return embedTagPrompts(async (text) => byText.get(text)!);
}
const embedEach = (client: SemanticClient) => async (texts: string[]) => {
  const out: number[][] = [];
  for (const t of texts) out.push(await client.embedText(t));
  return out;
};

async function packInstalled(): Promise<boolean> {
  try { return (await fetchModelPackCatalog()).find((p) => p.id === PACK_ID)?.status === 'installed'; } catch { return false; }
}

/**
 * RS-1270: one reading of a project's clips at a time, owned by no caller. Each caller's timer used to dispose the model
 * mid-read, and stage 1, its shot search and the build each started their own: three 120 s waits on a slow model, which
 * alone took the director past its tool timeout.
 */
interface Reading { done: Promise<void>; slow: boolean; report?: (text: string) => void }
const readings = new Map<string, Reading>();
/**
 * Clips the visual model could not get through (asset and source revision), and when: not tried again for a while.
 * RS-1272 (1): "for the life of the page" kept 13 of 33 Goa clips out of every later search after one contended run.
 */
const unreadable = new Map<string, number>();
const RETRY_UNREADABLE_MS = 10 * 60_000;
const isUnreadable = (a: MediaAsset) => { const at = unreadable.get(unreadableKey(a)); return at !== undefined && Date.now() - at < RETRY_UNREADABLE_MS; };
const unreadableKey = (a: MediaAsset) => `${a.id}:${sourceRevisionOf(a)}`;
/** One clip's frames and vectors take a few seconds; a seek that never answers used to hang the whole reading. */
const CLIP_LIMIT_MS = 45_000;
/** How long the reading keeps the GPU before face finding gets it back. */
const TURN_MS = 3_000;

const device = () => (typeof navigator !== 'undefined' && 'gpu' in navigator ? 'webgpu' : 'wasm');
const timeLimit = <T>(work: Promise<T>, ms: number): Promise<T | 'late'> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([work, new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), ms); })]).finally(() => clearTimeout(timer));
};

function startReading(scopeId: string, missing: MediaAsset[], report?: (text: string) => void): Reading {
  const reading: Reading = { done: Promise.resolve(), slow: false, ...(report ? { report } : {}) };
  const held: { client: SemanticClient | null } = { client: null };
  const load = async () => {
    held.client?.dispose();
    held.client = new SemanticClient();
    const loaded = await timeLimit(held.client.load(device()), STALL_MS);
    if (loaded === 'late') throw new Error('the visual model did not load');
  };
  reading.done = (async () => {
    try {
      reading.report?.('Loading the visual model');
      await load();
      // the tag phrases first: clips read before a caller stops waiting can then be tagged
      if (!promptCache) promptCache = await tagPrompts(embedEach(held.client!));
      let done = 0;
      const queue = [...missing];
      while (queue.length) {
        let stuck = false;
        // RS-1272 (1): the clock starts when the GPU is ours: alongside face finding every clip ran out its 45 s
        await pageWorkTurn('vectors', queue, TURN_MS, async (asset) => {
          const controller = new AbortController();
          const read = await timeLimit(indexSemanticAssets(scopeId, held.client!, [asset], controller.signal, () => undefined).catch(() => undefined), CLIP_LIMIT_MS);
          if (read === 'late') {
            console.warn(`[shot tags] ${asset.name} could not be read within ${CLIP_LIMIT_MS / 1000}s; skipped`);
            controller.abort();
            unreadable.set(unreadableKey(asset), Date.now());
            stuck = true;
          } else if (read) await keepReading(scopeId, asset);
          reading.report?.(`Reading what the shots show ${++done}/${missing.length}`);
          return !stuck;
        });
        if (stuck) await load();
      }
    } catch (error) {
      // the model could not be used: fall back to whatever vectors exist, or to score-only picks
      console.warn(`[shot tags] stopped: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      held.client?.dispose();
      if (readings.get(scopeId) === reading) readings.delete(scopeId);
    }
  })();
  readings.set(scopeId, reading);
  return reading;
}

/** Keeps a clip's fresh vectors by its content, for the next project of the same clip. */
async function keepReading(scopeId: string, asset: MediaAsset): Promise<void> {
  const revision = sourceRevisionOf(asset);
  await readSemanticVectors(scopeId).then((all) => keepClipVectors(asset, all.filter((r) => r.assetId === asset.id && r.sourceRevision === revision))).catch(() => undefined);
}

/** Files under this project the vectors other projects already have of the same clips; how many clips it found. */
async function adoptKept(scopeId: string, missing: readonly MediaAsset[]): Promise<number> {
  const found = await Promise.all(missing.map(async (asset) => {
    const records = await keptClipVectors(scopeId, asset, sourceRevisionOf(asset)).catch(() => null);
    if (!records) return 0;
    return replaceAssetVectors(scopeId, asset.id, records).then(() => 1, () => 0);
  }));
  return found.reduce<number>((a, b) => a + b, 0);
}

export async function loadShotTags(scopeId: string, assets: MediaAsset[], onProgress?: (text: string) => void): Promise<Map<string, ClipShotTags>> {
  const revisions = new Map(assets.map((a) => [a.id, sourceRevisionOf(a)]));
  const current = async () => (await readSemanticVectors(scopeId)).filter((r) => revisions.has(r.assetId) && r.sourceRevision === revisions.get(r.assetId));
  let records = await current();
  const deadline = Date.now() + SHOT_TAG_LIMIT_MS;
  // a clip read with a sparser plan is read again; until then its old vectors serve
  const isRead = (a: MediaAsset) => { const mine = records.filter((r) => r.assetId === a.id); return mine.length > 0 && !(a.kind === 'video' && sparselySampled(mine.map((r) => r.sampleTime))); };
  const unread = assets.filter(isSemanticMedia).filter((a) => !isRead(a));
  if (unread.length && await adoptKept(scopeId, unread)) records = await current();
  // the tag phrases kept from an earlier page: with the vectors kept too, the model is not loaded at all
  if (records.length && !promptCache) promptCache = await tagPrompts(() => Promise.reject(new Error('not read yet'))).catch(() => null);
  // a reading in progress may be of other clips: after it, what is still missing gets its own
  for (let round = 0; round < 3; round += 1) {
    let reading = readings.get(scopeId);
    if (!reading) {
      const missing = assets.filter(isSemanticMedia).filter((a) => !isRead(a) && !isUnreadable(a));
      if (!(missing.length || (records.length && !promptCache)) || missing.length > MAX_AUTO_INDEX || !await packInstalled()) break;
      reading = readings.get(scopeId) ?? startReading(scopeId, missing, onProgress);
    } else if (onProgress) reading.report = onProgress;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waitMs = Math.max(0, Math.min(deadline - Date.now(), reading.slow ? SLOW_WAIT_MS : SHOT_TAG_LIMIT_MS));
    const finished = await Promise.race([reading.done.then(() => true), new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), waitMs); })]);
    clearTimeout(timer);
    records = await current();
    if (!finished) {
      // A slow visual model must not block Assemble: the caller continues with the clips read so far
      console.warn(`[shot tags] the visual model did not finish within ${Math.round(waitMs / 1000)}s; continuing with ${new Set(records.map((r) => r.assetId)).size} of ${assets.length} clips read (the reading goes on)`);
      reading.slow = true;
      break;
    }
  }
  if (!records.length || !promptCache) return new Map();
  return tagClips(records, promptCache);
}

/**
 * RS-1256: the clips' frame vectors and the given phrases as vectors, for finding the shots that show a line. Clips not
 * yet read are read first (the same pass as the shot tags, so a director run pays for it once). Null when the visual
 * model is not installed; nothing is downloaded.
 */
export async function loadSemanticFrames(scopeId: string, assets: MediaAsset[], texts: string[]): Promise<{ frames: Array<{ assetId: string; sampleTime: number; vector: ArrayLike<number> }>; queries: number[][] } | null> {
  if (!await packInstalled()) return null;
  // no clips: only the phrases are wanted (stage 1 has them ready before it searches)
  if (!assets.length) { await queryVectors(texts).catch(() => undefined); return null; }
  await loadShotTags(scopeId, assets).catch(() => undefined);
  const revisions = new Map(assets.map((a) => [a.id, sourceRevisionOf(a)]));
  const frames = (await readSemanticVectors(scopeId)).filter((r) => revisions.has(r.assetId) && r.sourceRevision === revisions.get(r.assetId));
  if (!frames.length) return null;
  try {
    const queries = await queryVectors(texts);
    return { frames: frames.map((r) => ({ assetId: r.assetId, sampleTime: r.sampleTime, vector: r.vector })), queries };
  } catch { return null; }
}

let querying: Promise<unknown> = Promise.resolve();
/** The phrases' vectors, one caller at a time: a search for phrases being read waits for them instead of loading the model again. */
function queryVectors(texts: string[]): Promise<number[][]> {
  const work = () => phraseVectors(texts, (missing) => pageWork('vectors', async () => {
    const client = new SemanticClient();
    try {
      await client.load(device());
      return await embedEach(client)(missing);
    } finally { client.dispose(); }
  }));
  const next = querying.then(work, work);
  querying = next.catch(() => undefined);
  return next;
}

/** The check is a nicety: a slow model must not hold up a build. */
const BEHIND_LIMIT_MS = 15_000;
let facingPrompts: { back: number[][]; front: number[][] } | null = null;
const behindKnown = new Map<string, boolean>();

const FRAME_MS = 4_000;
async function frameAt(asset: MediaAsset, atSec: number): Promise<FramePixels> {
  const media = asset.kind === 'video' ? document.createElement('video') : new Image();
  media.crossOrigin = 'anonymous';
  const event = (target: EventTarget, name: string, start: () => void) => new Promise<void>((resolve, reject) => {
    target.addEventListener(name, () => resolve(), { once: true });
    target.addEventListener('error', () => reject(new Error(`${asset.name} could not be read`)), { once: true });
    // a video in a busy page may never answer, and this one waits while it holds the model's turn
    setTimeout(() => reject(new Error(`${asset.name} did not load`)), FRAME_MS);
    start();
  });
  try {
    if (media instanceof HTMLVideoElement) {
      media.muted = true; media.preload = 'auto';
      await event(media, 'loadeddata', () => { media.src = asset.src; });
      const at = Math.min(Math.max(0, media.duration - 0.05), atSec + 0.1);
      if (Math.abs(media.currentTime - at) > 0.01) await event(media, 'seeked', () => { media.currentTime = at; });
    } else await event(media, 'load', () => { media.src = asset.src; });
    const w = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth;
    const h = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight;
    const s = Math.min(1, 448 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * s)); canvas.height = Math.max(1, Math.round(h * s));
    const c = canvas.getContext('2d', { willReadFrequently: true })!;
    c.drawImage(media, 0, 0, canvas.width, canvas.height);
    return { data: c.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height, sampleTime: atSec };
  } finally {
    if (media instanceof HTMLVideoElement) { media.removeAttribute('src'); media.load(); }
  }
}

/** RS-1297: are the people at this moment of a clip seen from behind? undefined when the visual model cannot say. */
export async function seenFromBehind(asset: MediaAsset, atSec: number): Promise<boolean | undefined> {
  const key = `${asset.id}:${sourceRevisionOf(asset)}@${asset.kind === 'video' ? atSec : 0}`;
  const known = behindKnown.get(key);
  if (known !== undefined) return known;
  if (!await packInstalled()) return undefined;
  const client = new SemanticClient();
  const started = Date.now();
  try {
    const answer = await timeLimit(pageWork('vectors', async () => {
      await client.load(device());
      const embed = embedEach(client);
      facingPrompts ??= { back: await phraseVectors(BACK_PROMPTS, embed), front: await phraseVectors(FRONT_PROMPTS, embed) };
      return fromBehind(await client.embedImage(await frameAt(asset, atSec)), facingPrompts.back, facingPrompts.front);
    }), BEHIND_LIMIT_MS);
    if (answer === 'late') return undefined;
    behindKnown.set(key, answer);
    console.info(`[hook] ${asset.name}@${atSec}: ${answer ? 'people seen from behind' : 'fine'} (${Date.now() - started} ms)`);
    return answer;
  } catch { return undefined; } finally { client.dispose(); }
}
