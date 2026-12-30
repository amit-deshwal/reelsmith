import assert from 'node:assert/strict';
import { modelPackDefinition } from '../model-packs/catalog.ts';
import { SEMANTIC_INFERENCE_CONTRACT as C } from '../vector-inference-contract.ts';

// RS-1331: the pack that is downloaded is the model that is loaded, with the file each half asks for: the hf-proxy serves
// nothing outside the pack, so a missing one fails only in the app
const pack = modelPackDefinition('visual-semantics-lite')!;
assert.equal(pack.modelId, C.modelId);
assert.equal(pack.revision, C.revision);
const suffix = { q4: '_q4', q8: '_quantized' };
const paths = pack.files.map((f) => f.path);
for (const p of [`onnx/vision_model${suffix[C.dtype]}.onnx`, `onnx/text_model${suffix[C.textDtype]}.onnx`, 'config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json']) assert.ok(paths.includes(p), p);
assert.equal(pack.files.reduce((n, f) => n + f.sizeBytes, 0), pack.sizeBytes);
assert.equal(C.embeddingDimension, 768);
console.log('visualModel.verify: ok');
