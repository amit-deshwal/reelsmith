/// <reference lib="webworker" />
import { env } from '@huggingface/transformers';
import { loadVisualModel, type VisualModel } from '../../../shared/reelsmith/visualModel';
import { findDuplicateAssetsPacked } from './vectorSearch';
import {
  MAX_SEMANTIC_QUERY_LENGTH,
  type PackedSemanticVectors, type WorkerRequest, type WorkerResponse,
} from './types';

type ProgressInfo = { progress?: number; file?: string };
const RGBA_CHANNELS = 4;

let model: VisualModel | null = null;
let loading: Promise<void> | null = null;
const workerScope = self as unknown as DedicatedWorkerGlobalScope;

env.useBrowserCache = false;
env.allowLocalModels = false;
env.allowRemoteModels = true;

function proxyHost(): string {
  const origin = workerScope.location.origin;
  if (origin === 'null') throw new Error('Semantic search requires an HTTP(S) application origin');
  return `${origin}/api/hf-proxy`;
}

const post = (message: WorkerResponse) => workerScope.postMessage(message);

function progressInfo(value: unknown): ProgressInfo {
  if (!value || typeof value !== 'object') return {};
  const record = value as Record<string, unknown>;
  return {
    progress: typeof record.progress === 'number' ? record.progress : undefined,
    file: typeof record.file === 'string' ? record.file : undefined,
  };
}

async function loadModel(request: Extract<WorkerRequest, { type: 'load' }>): Promise<void> {
  if (model) return;
  if (loading) return loading;
  const progress = (value: unknown) => post({ id: request.id, type: 'progress', ...progressInfo(value) });
  env.remoteHost = proxyHost();
  loading = loadVisualModel(request.device, progress)
    .then((next) => { model = next; })
    .finally(() => { loading = null; });
  return loading;
}

async function embedText(text: string): Promise<number[]> {
  if (!model) throw new Error('Semantic model is not loaded');
  return model.embedText(text);
}

async function embedImage(request: Extract<WorkerRequest, { type: 'embed-image' }>): Promise<number[]> {
  if (!model) throw new Error('Semantic model is not loaded');
  const { data, width, height } = request.frame;
  return model.embedImage(data, width, height);
}

function validateRequest(value: unknown): WorkerRequest {
  if (!value || typeof value !== 'object') throw new Error('Invalid semantic worker request');
  const request = value as Record<string, unknown>;
  if (!Number.isSafeInteger(request.id) || (request.id as number) < 0) {
    throw new Error('Invalid semantic worker request id');
  }
  if (request.type === 'load' && (request.device === 'webgpu' || request.device === 'wasm')) return request as WorkerRequest;
  if (request.type === 'embed-text' && typeof request.text === 'string'
    && request.text.length > 0 && request.text.length <= MAX_SEMANTIC_QUERY_LENGTH) return request as WorkerRequest;
  if (request.type === 'embed-image' && isValidFrame(request.frame)) return request as WorkerRequest;
  if (request.type === 'find-duplicates' && typeof request.threshold === 'number'
    && Number.isFinite(request.threshold) && isValidPackedVectors(request.vectors)) return request as WorkerRequest;
  throw new Error('Invalid semantic worker request payload');
}

function isValidFrame(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const frame = value as Record<string, unknown>;
  if (!(frame.data instanceof Uint8ClampedArray)) return false;
  if (!Number.isInteger(frame.width) || !Number.isInteger(frame.height)) return false;
  if ((frame.width as number) <= 0 || (frame.height as number) <= 0) return false;
  return frame.data.length === (frame.width as number) * (frame.height as number) * RGBA_CHANNELS;
}

function isValidPackedVectors(value: unknown): value is PackedSemanticVectors {
  if (!value || typeof value !== 'object') return false;
  const vectors = value as Partial<PackedSemanticVectors>;
  if (!Array.isArray(vectors.assetIds) || !vectors.assetIds.every((assetId) => typeof assetId === 'string')) {
    return false;
  }
  if (!(vectors.assetVectorOffsets instanceof Uint32Array)
    || !(vectors.vectorValueOffsets instanceof Uint32Array)
    || !(vectors.values instanceof Float32Array)) return false;
  if (vectors.assetVectorOffsets.length !== vectors.assetIds.length + 1) return false;
  const vectorCount = vectors.vectorValueOffsets.length - 1;
  if (vectorCount < 0 || !offsetsAreValid(vectors.assetVectorOffsets, vectorCount)) return false;
  return offsetsAreValid(vectors.vectorValueOffsets, vectors.values.length);
}

function offsetsAreValid(offsets: Uint32Array, expectedEnd: number): boolean {
  if (offsets.length === 0 || offsets[0] !== 0) return false;
  for (let index = 1; index < offsets.length; index += 1) {
    if (offsets[index]! < offsets[index - 1]!) return false;
  }
  return offsets[offsets.length - 1] === expectedEnd;
}

async function handleRequest(value: unknown): Promise<void> {
  const request = validateRequest(value);
  if (request.type === 'load') {
    await loadModel(request);
    post({ id: request.id, type: 'result', result: { type: 'loaded' } });
    return;
  }
  if (request.type === 'embed-text') {
    post({ id: request.id, type: 'result', result: { type: 'embedding', vector: await embedText(request.text) } });
    return;
  }
  if (request.type === 'embed-image') {
    post({ id: request.id, type: 'result', result: { type: 'embedding', vector: await embedImage(request) } });
    return;
  }
  const matches = findDuplicateAssetsPacked(request.vectors, request.threshold);
  post({ id: request.id, type: 'result', result: { type: 'duplicates', matches } });
}

workerScope.onmessage = (event: MessageEvent<unknown>) => {
  void handleRequest(event.data).catch((reason: unknown) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    const id = event.data && typeof event.data === 'object' && Number.isInteger((event.data as { id?: unknown }).id)
      ? Number((event.data as { id: number }).id)
      : -1;
    post({ id, type: 'error', message });
  });
};
