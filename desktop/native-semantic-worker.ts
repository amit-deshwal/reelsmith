import { env } from '@huggingface/transformers';
import type {
  DesktopInferenceBackend,
  DesktopInferenceProgress,
  DesktopSemanticRequest,
  DesktopSemanticResponse,
} from '../shared/desktop-inference.ts';
import {
  isDesktopInferenceRequestId,
  parseDesktopSemanticRequest,
} from '../shared/desktop-inference.ts';
import { loadVisualModel, type VisualModel } from '../shared/reelsmith/visualModel.ts';
import { findDuplicateAssetsPackedInterruptible } from '../src/media/semantic-search/vectorSearch.ts';

interface NativeSemanticWorkerConfig {
  readonly origin: string;
  readonly cacheDir: string;
  readonly platform: NodeJS.Platform;
  readonly preferredBackend: DesktopInferenceBackend;
}

interface LoadedSemanticModel {
  readonly backend: DesktopInferenceBackend;
  readonly model: VisualModel;
}

const port = process.parentPort;
if (!port) throw new Error('native semantic process requires a parent port');
let runtime: NativeSemanticWorkerConfig | null = null;
let loaded: LoadedSemanticModel | null = null;
let loading: Promise<LoadedSemanticModel> | null = null;
let queue = Promise.resolve();
const canceled = new Set<string>();

function throwIfCanceled(requestId: string): void {
  if (canceled.has(requestId)) {
    throw new DOMException('Native semantic request canceled', 'AbortError');
  }
}

function initialize(value: unknown): void {
  if (typeof value !== 'object' || value === null) {
    throw new Error('invalid native semantic configuration');
  }
  const config = value as Partial<NativeSemanticWorkerConfig>;
  if (typeof config.origin !== 'string'
    || typeof config.cacheDir !== 'string' || config.cacheDir.length === 0
    || typeof config.platform !== 'string'
    || !isNativeModelBackend(config.preferredBackend)) {
    throw new Error('invalid native semantic configuration');
  }
  const origin = new URL(config.origin);
  if (origin.protocol !== 'http:' && origin.protocol !== 'https:') {
    throw new Error('invalid native semantic origin');
  }
  runtime = {
    origin: origin.origin,
    cacheDir: config.cacheDir,
    platform: config.platform,
    preferredBackend: config.preferredBackend,
  };
  env.localModelPath = config.cacheDir;
  env.cacheDir = config.cacheDir;
  env.useFSCache = true;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
}

function isNativeModelBackend(value: unknown): value is DesktopInferenceBackend {
  return value === 'cuda' || value === 'directml' || value === 'native-cpu';
}

function backendDevice(backend: DesktopInferenceBackend): 'cpu' | 'cuda' | 'dml' {
  if (backend === 'directml') return 'dml';
  if (backend === 'cuda') return 'cuda';
  return 'cpu';
}

function requireRuntime(): NativeSemanticWorkerConfig {
  if (!runtime) throw new Error('native semantic process is not initialized');
  return runtime;
}

function progressInfo(value: unknown): Omit<DesktopInferenceProgress, 'requestId'> {
  if (typeof value !== 'object' || value === null) return {};
  const progress = value as { progress?: unknown; file?: unknown };
  return {
    ...(typeof progress.progress === 'number' ? { progress: progress.progress } : {}),
    ...(typeof progress.file === 'string' ? { file: progress.file } : {}),
  };
}

function postProgress(requestId: string, value: unknown): void {
  const progress: DesktopInferenceProgress = { requestId, ...progressInfo(value) };
  port.postMessage({ type: 'progress', progress });
}

async function loadModel(requestId: string, backend: DesktopInferenceBackend): Promise<LoadedSemanticModel> {
  return { backend, model: await loadVisualModel(backendDevice(backend), (value) => postProgress(requestId, value)) };
}

async function createLoadedModel(requestId: string): Promise<LoadedSemanticModel> {
  const preferred = requireRuntime().preferredBackend;
  if (preferred === 'native-cpu') return loadModel(requestId, preferred);
  try {
    return await loadModel(requestId, preferred);
  } catch {
    return loadModel(requestId, 'native-cpu');
  }
}

async function ensureLoaded(requestId: string): Promise<LoadedSemanticModel> {
  if (loaded) return loaded;
  if (!loading) {
    loading = createLoadedModel(requestId).then((result) => {
      loaded = result;
      return result;
    }).finally(() => {
      loading = null;
    });
  }
  return loading;
}

async function embedText(request: Extract<DesktopSemanticRequest, { action: 'embed-text' }>) {
  const active = await ensureLoaded(request.requestId);
  return { backend: active.backend, vector: await active.model.embedText(request.text) };
}

async function embedImage(request: Extract<DesktopSemanticRequest, { action: 'embed-image' }>) {
  const active = await ensureLoaded(request.requestId);
  const { data, width, height } = request.frame;
  return { backend: active.backend, vector: await active.model.embedImage(data, width, height) };
}

async function respond(request: DesktopSemanticRequest): Promise<DesktopSemanticResponse> {
  if (request.action === 'load') {
    const active = await ensureLoaded(request.requestId);
    return { requestId: request.requestId, backend: active.backend, result: { type: 'loaded' } };
  }
  if (request.action === 'embed-text') {
    const result = await embedText(request);
    return { requestId: request.requestId, backend: result.backend,
      result: { type: 'embedding', vector: result.vector } };
  }
  if (request.action === 'embed-image') {
    const result = await embedImage(request);
    return { requestId: request.requestId, backend: result.backend,
      result: { type: 'embedding', vector: result.vector } };
  }
  const backend: DesktopInferenceBackend = 'native-cpu';
  const matches = await findDuplicateAssetsPackedInterruptible({
    assetIds: [...request.vectors.assetIds],
    assetVectorOffsets: request.vectors.assetVectorOffsets,
    vectorValueOffsets: request.vectors.vectorValueOffsets,
    values: request.vectors.values,
  }, request.threshold, () => throwIfCanceled(request.requestId),
  () => new Promise((resolve) => setImmediate(resolve)));
  return { requestId: request.requestId, backend, result: { type: 'duplicates', matches } };
}

async function handle(value: unknown): Promise<void> {
  const request = parseDesktopSemanticRequest(value);
  try {
    throwIfCanceled(request.requestId);
    const response = await respond(request);
    throwIfCanceled(request.requestId);
    port.postMessage({ type: 'result', response });
  } catch (error) {
    const name = error instanceof Error ? error.name : 'Error';
    const message = error instanceof Error ? error.message : String(error);
    port.postMessage({ type: 'error', requestId: request.requestId, name, message });
  } finally {
    canceled.delete(request.requestId);
  }
}

port.on('message', (event) => {
  const value = event.data;
  if (typeof value === 'object' && value !== null && Reflect.get(value, 'type') === 'initialize') {
    initialize(Reflect.get(value, 'config'));
    return;
  }
  if (typeof value === 'object' && value !== null && Reflect.get(value, 'type') === 'cancel') {
    const requestId = Reflect.get(value, 'requestId');
    if (!isDesktopInferenceRequestId(requestId)) throw new Error('invalid native semantic cancellation');
    canceled.add(requestId);
    return;
  }
  queue = queue.then(() => handle(value), () => handle(value));
});
