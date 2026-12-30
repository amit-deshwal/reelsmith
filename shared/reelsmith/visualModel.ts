// RS-1331: the visual model (SigLIP 2 base, 224 px) as its two halves. Pictures go through the 4-bit image half and phrases
// through the 8-bit text half: on 40 searches over the Goa and Ghoradeshwar clips that pair put the right clip first 23
// times of 23, the 8-bit image half 20 (as did Chinese-CLIP before it). Vectors of the two image halves do not mix
// (cosine 0.79 between them), so every runtime uses the same files. Used by the browser worker, the desktop worker and
// the offline tools.
import { AutoProcessor, AutoTokenizer, RawImage, SiglipTextModel, SiglipVisionModel } from '@huggingface/transformers';
import { SEMANTIC_INFERENCE_CONTRACT } from '../vector-inference-contract.ts';

export type VisualDevice = 'webgpu' | 'wasm' | 'cpu' | 'cuda' | 'dml';
export interface VisualModel {
  /** unit vector of a phrase */
  embedText(text: string): Promise<number[]>;
  /** unit vector of a picture (RGBA) */
  embedImage(data: Uint8ClampedArray, width: number, height: number): Promise<number[]>;
  dispose(): Promise<void>;
}
interface Half { (inputs: unknown): Promise<unknown>; dispose(): Promise<unknown> }

const { modelId, revision, inputEdge, embeddingDimension, dtype, textDtype, maxTextTokens } = SEMANTIC_INFERENCE_CONTRACT;

function unitVector(output: unknown): number[] {
  const data = (output as { pooler_output?: { data?: ArrayLike<number> } } | null)?.pooler_output?.data;
  if (!data || data.length !== embeddingDimension) throw new Error('the visual model returned no embedding');
  let sum = 0;
  for (let i = 0; i < data.length; i += 1) sum += Number(data[i]) ** 2;
  const size = Math.sqrt(sum);
  if (!Number.isFinite(size) || size === 0) throw new Error('the visual model returned an invalid embedding');
  return Array.from(data, (x) => Number(x) / size);
}

/** Loads both halves and runs the image one once (WebGPU compiles its shaders on the first picture). */
export async function loadVisualModel(device: VisualDevice, onProgress?: (value: unknown) => void): Promise<VisualModel> {
  const options = { revision, ...(onProgress ? { progress_callback: onProgress } : {}) };
  // the 8-bit half does not run on WebGPU
  const textDevice = device === 'webgpu' || device === 'wasm' ? 'wasm' : 'cpu';
  const halves = await Promise.allSettled([
    SiglipVisionModel.from_pretrained(modelId, { ...options, device, dtype }),
    SiglipTextModel.from_pretrained(modelId, { ...options, device: textDevice, dtype: textDtype }),
  ]);
  const loaded = halves.flatMap((h) => (h.status === 'fulfilled' ? [h.value as unknown as Half] : []));
  const dispose = async () => { await Promise.all(loaded.map((h) => h.dispose())); };
  try {
    for (const h of halves) if (h.status === 'rejected') throw h.reason;
    const [vision, text] = loaded as [Half, Half];
    const [tokenizer, processor] = await Promise.all([AutoTokenizer.from_pretrained(modelId, options), AutoProcessor.from_pretrained(modelId, options)]);
    const model: VisualModel = {
      // lower case and a fixed length of 64: how SigLIP 2 was trained
      embedText: async (phrase) => unitVector(await text(tokenizer([phrase.toLowerCase()], { padding: 'max_length', max_length: maxTextTokens, truncation: true }))),
      embedImage: async (data, width, height) => unitVector(await vision(await processor(new RawImage(data, width, height, 4)))),
      dispose,
    };
    await model.embedImage(new Uint8ClampedArray(inputEdge * inputEdge * 4), inputEdge, inputEdge);
    return model;
  } catch (error) {
    await dispose().catch(() => undefined);
    throw error;
  }
}
