export type ModelPackId = 'rhythm-lite' | 'music-semantics-lite' | 'visual-semantics-lite' | 'depth-lite';

export type ModelPackCapability =
  | '节拍定位'
  | '下拍定位'
  | 'BPM 与拍号'
  | '节拍能量'
  | '音乐语义向量'
  | '音乐相似度'
  | '画面语义向量'
  | '中文画面检索'
  | '重复镜头检测'
  | 'Photo depth';

export interface ModelPackFile {
  readonly path: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface ModelPackDefinition {
  readonly id: ModelPackId;
  readonly label: string;
  readonly description: string;
  readonly modelId: string;
  readonly revision: string;
  readonly license: 'MIT' | 'Apache-2.0';
  readonly sizeBytes: number;
  readonly recommendedMemoryBytes: number;
  readonly capabilities: readonly ModelPackCapability[];
  readonly files: readonly ModelPackFile[];
}

export type ModelPackStatus = 'absent' | 'downloading' | 'installed' | 'error';

export interface ModelPackTask {
  readonly id: ModelPackId;
  readonly status: Exclude<ModelPackStatus, 'absent'>;
  readonly bytesDone: number;
  readonly bytesTotal: number;
  readonly filesDone: number;
  readonly filesTotal: number;
  readonly error?: string;
}

export interface ModelPackCatalogEntry extends ModelPackDefinition {
  readonly status: ModelPackStatus;
  readonly installedBytes: number;
  readonly task?: ModelPackTask;
  readonly error?: string;
}

const GIB = 1024 * 1024 * 1024;

export const MODEL_PACKS = [
  {
    id: 'rhythm-lite',
    label: '节奏分析轻量包',
    description: '本地分析节拍、下拍、速度、拍号与节拍能量。',
    modelId: 'musetric/beat-this-onnx',
    revision: '4e971bd43753023e1bf961c34a0cb74985cfcb88',
    license: 'MIT',
    sizeBytes: 83_407_111,
    recommendedMemoryBytes: 1 * GIB,
    capabilities: ['节拍定位', '下拍定位', 'BPM 与拍号', '节拍能量'],
    files: [
      {
        path: 'beat_this.onnx',
        sizeBytes: 83_143_431,
        sha256: '078572af6ca47741e06a82d09525d13c793eaa8e311a8cf15e831dcd7e73f218',
      },
      {
        path: 'config.json',
        sizeBytes: 1_024,
        sha256: '56cc961ddc588c57787c20c01ec6ab483b23af1049e65bd33d599a81803acd69',
      },
      {
        path: 'mel-filterbank.bin',
        sizeBytes: 262_656,
        sha256: '1ee975d96f44ccf2c3bfe37825c1c1f0b089f5703c7a12a84b1f0a3bce004533',
      },
    ],
  },
  {
    id: 'music-semantics-lite',
    label: '音乐语义轻量包',
    description: '在本机生成音乐语义向量，用于检索与相似度匹配。',
    modelId: 'Xenova/clap-htsat-unfused',
    revision: 'c28f2883575e590e04d3146ff0713c2448d691ba',
    license: 'Apache-2.0',
    sizeBytes: 34_302_907,
    recommendedMemoryBytes: 2 * GIB,
    capabilities: ['音乐语义向量', '音乐相似度'],
    files: [
      {
        path: 'config.json',
        sizeBytes: 699,
        sha256: '39c6d90fe29cf2cce650dd5c92c38a1e35b130d9ce0bb98585222ad687ad979b',
      },
      {
        path: 'preprocessor_config.json',
        sizeBytes: 541,
        sha256: '9739f58296aa6f9ac18008fd0150fb2649bc554985fbde86d0a4041c882ac753',
      },
      {
        path: 'onnx/audio_model_quantized.onnx',
        sizeBytes: 34_301_667,
        sha256: '3fcff2c8824e7bcb83a983f2a49edab3b60cbcf4872ac70efee517355173bd1f',
      },
    ],
  },
  {
    id: 'visual-semantics-lite',
    label: '画面语义轻量包',
    description: '在本机生成画面与文本向量，用于语义检索和重复镜头检测。',
    // Reelsmith RS-1331: SigLIP 2, its 4-bit image half and 8-bit text half
    modelId: 'onnx-community/siglip2-base-patch16-224-ONNX',
    revision: 'dedd1e35000301332db9d8d769b3c0f9d5af72ad',
    license: 'Apache-2.0',
    sizeBytes: 381_117_485,
    recommendedMemoryBytes: 2 * GIB,
    capabilities: ['画面语义向量', '中文画面检索', '重复镜头检测'],
    files: [
      {
        path: 'config.json',
        sizeBytes: 435,
        sha256: 'e43a9f7692d3819886a82cb2097048258d444f123c67d37ec825f9345b019cf2',
      },
      {
        path: 'preprocessor_config.json',
        sizeBytes: 394,
        sha256: '9b36b57ebaf20f09bf4c22100ccc21877ea6bfe5aead0c00c59f8af8ccefacfc',
      },
      {
        path: 'special_tokens_map.json',
        sizeBytes: 636,
        sha256: 'baec30ea10906f16adb8c18af7a34023002c1746542612b8b41c9f09e1351351',
      },
      {
        path: 'tokenizer.json',
        sizeBytes: 34_363_039,
        sha256: 'cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322',
      },
      {
        path: 'tokenizer_config.json',
        sizeBytes: 47_240,
        sha256: '7c3a247599e741bceba1a3fe0285aea88d1044dc1fad2caa1e48cdd9fd25f630',
      },
      {
        path: 'onnx/vision_model_q4.onnx',
        sizeBytes: 63_267_466,
        sha256: '03e61be280fb24114facd87a1e1e6b2b654aad49845686da2f930c72740914aa',
      },
      {
        path: 'onnx/text_model_quantized.onnx',
        sizeBytes: 283_438_275,
        sha256: '3a0603d3a00c05a80a6ded4743c16aaac7b1e62cdcc7e362e7ce418659b96400',
      },
    ],
  },
  // Reelsmith RS-1238: depth maps that make photos move (photo parallax). fp32: onnxruntime-node cannot load the fp16 export
  // on CPU, and the 8-bit ones soften the edges the parallax separates
  {
    id: 'depth-lite',
    label: 'Photo depth',
    description: 'Reads how far away each part of a photo is, so photos can move in 3D (photo parallax).',
    modelId: 'onnx-community/depth-anything-v2-small',
    revision: '4472b7362082ad9968fee890ca0f1e5aca36b93d',
    license: 'Apache-2.0',
    sizeBytes: 99_061_338,
    recommendedMemoryBytes: 1 * GIB,
    capabilities: ['Photo depth'],
    files: [
      {
        path: 'config.json',
        sizeBytes: 38,
        sha256: '3aee5b9bc4f711ee885c2526d871f0c8c6c8c4b26b8e04253d0167f6a83264f5',
      },
      {
        path: 'preprocessor_config.json',
        sizeBytes: 461,
        sha256: '03576db3c13dd0471fdf5f5e1428befcb95de063fe699879150b293dc9e0a2c6',
      },
      {
        path: 'onnx/model.onnx',
        sizeBytes: 99_060_839,
        sha256: 'afb6a5c28f3b6bf1618c6e43f02073ef9dfdc70e937502d51603e57b0a1df10c',
      },
    ],
  },
] as const satisfies readonly ModelPackDefinition[];

export function modelPackDefinition(id: string): ModelPackDefinition | undefined {
  return MODEL_PACKS.find((pack) => pack.id === id);
}

const MUSIC_PACK_PAGE = { zh: '节拍与音乐分析', en: 'Beat and music analysis' } as const;
/** The 设置 → 本地模型 page whose buttons install each pack. */
const PACK_SETTINGS_PAGES = new Map<string, { readonly zh: string; readonly en: string }>([
  ['rhythm-lite', MUSIC_PACK_PAGE],
  ['music-semantics-lite', MUSIC_PACK_PAGE],
  ['visual-semantics-lite', { zh: '画面语义搜索', en: 'Visual semantic search' }],
  ['depth-lite', { zh: 'Photo depth', en: 'Photo depth' }],
]);

/**
 * User-facing install guidance for missing model packs (used by agent tools).
 * Bilingual because the assistant relays it in the user's language. It names
 * the page that has the install buttons; it used to send users to
 * 设置 → 转写 → 本地模型, which has none (#126).
 */
export function modelPackInstallGuidance(packs: readonly { id: string }[]): string {
  const names = packs.map((pack) => {
    const def = MODEL_PACKS.find((entry) => entry.id === pack.id);
    return def ? `${def.label}（${def.id}）` : pack.id;
  }).join('、');
  const pages = packs.flatMap((pack) => PACK_SETTINGS_PAGES.get(pack.id) ?? []);
  const page = (language: 'zh' | 'en'): string => {
    const titles = [...new Set(pages.map((entry) => entry[language]))];
    return titles.length > 0 ? ` → ${titles.join(' / ')}` : '';
  };
  return `请到 设置 → 本地模型${page('zh')} 下载：${names}（Settings → Local models${page('en')}: ${packs.map((pack) => pack.id).join(', ')}）`;
}
