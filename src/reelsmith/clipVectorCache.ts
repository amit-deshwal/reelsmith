// The visual model's readings kept by what was read, not by project: a clip's frame vectors by the file's content hash,
// and a phrase's vector by its text. The search index (vectorStore.ts) is filed by project, so a new project of the same
// clips had the model load and read all of them again. Kept in this browser (IndexedDB); a miss or a failure only means
// the model reads it.
import { normalizeSha256Hash } from '../../shared/content-hash';
import type { MediaAsset } from '../editor/types';
import { readSamplingConfig } from '../media/semantic-search/samplingConfig';
import { SEMANTIC_MODEL_VERSION, type SemanticVectorRecord } from '../media/semantic-search/types';

export interface ReadingStore { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<void> }

const DB = 'reelsmith-visual-readings';
const STORE = 'readings';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result as T);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export const browserReadings: ReadingStore = {
  get: (key) => (typeof indexedDB === 'undefined' ? Promise.resolve(undefined) : transact('readonly', (s) => s.get(key))),
  put: (key, value) => (typeof indexedDB === 'undefined' ? Promise.resolve() : transact<void>('readwrite', (s) => s.put(value, key))),
};

type Sample = Pick<SemanticVectorRecord, 'sampleTime' | 'sceneId' | 'sceneStart' | 'sceneEnd'> & { vector: Float32Array };

/** A clip's key: its content, the model, and how its frames are picked. Undefined for a file whose content is not known. */
export function clipReadingKey(asset: Pick<MediaAsset, 'kind' | 'sourceContentHash'>): string | undefined {
  const content = normalizeSha256Hash(asset.sourceContentHash);
  if (!content) return undefined;
  const c = readSamplingConfig();
  return `clip|${SEMANTIC_MODEL_VERSION}|${asset.kind}|${c.intervalSeconds}/${c.maxFallbackFrames}/${c.maxSceneFrames}/${c.longVideoSeconds}|${content}`;
}

export async function keepClipVectors(asset: MediaAsset, records: readonly SemanticVectorRecord[], store = browserReadings): Promise<void> {
  const key = clipReadingKey(asset);
  if (!key || !records.length) return;
  const samples: Sample[] = records.map((r) => ({ sampleTime: r.sampleTime, sceneId: r.sceneId, sceneStart: r.sceneStart, sceneEnd: r.sceneEnd, vector: new Float32Array(r.vector) }));
  await store.put(key, samples).catch(() => undefined);
}

/** A clip's vectors from an earlier project, filed under this one; null when its content was not read before. */
export async function keptClipVectors(scopeId: string, asset: MediaAsset, sourceRevision: string, store = browserReadings): Promise<SemanticVectorRecord[] | null> {
  const key = clipReadingKey(asset);
  const samples = key ? await store.get(key).catch(() => undefined) as Sample[] | undefined : undefined;
  return Array.isArray(samples) && samples.length ? samples.map((s) => ({ ...s, scopeId, assetId: asset.id, sourceRevision })) : null;
}

const phraseKey = (text: string) => `phrase|${SEMANTIC_MODEL_VERSION}|${text}`;

/** The phrases' vectors, in order: kept ones from the store, and `embed` (given only the rest) for the others. */
export async function phraseVectors(texts: readonly string[], embed: (missing: string[]) => Promise<number[][]>, store = browserReadings): Promise<number[][]> {
  const known = new Map<string, number[]>();
  await Promise.all([...new Set(texts)].map(async (t) => {
    const v = await store.get(phraseKey(t)).catch(() => undefined);
    if (Array.isArray(v) && v.length) known.set(t, v as number[]);
  }));
  const missing = [...new Set(texts)].filter((t) => !known.has(t));
  if (missing.length) {
    const made = await embed(missing);
    await Promise.all(missing.map((t, i) => { known.set(t, made[i]!); return store.put(phraseKey(t), made[i]).catch(() => undefined); }));
  }
  return texts.map((t) => known.get(t)!);
}
