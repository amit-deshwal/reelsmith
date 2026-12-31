// Sampling configuration for local semantic indexing.
//
// Frame sampling for BOTH web and desktop runs happens in the renderer
// (mediaFrames.ts; the desktop native worker only encodes the sampled
// frames), so tuning these values here covers every runtime.
//
// Persisted in localStorage so tuning survives reloads; defaults mirror the
// original hard-coded constants in mediaFrames.ts. Invalid or missing values
// always fall back to the defaults — bad storage must never break indexing.

export interface SemanticSamplingConfig {
  /** Fallback interval between samples when scene detection is unavailable (seconds). */
  readonly intervalSeconds: number;
  /** Hard cap on fallback-mode sample count (per asset). */
  readonly maxFallbackFrames: number;
  /** Hard cap on scene-aware sample count (per asset). */
  readonly maxSceneFrames: number;
  /** How many semantic matches a search returns at most. */
  readonly resultLimit: number;
  /** Relative floor: results scoring below <best> * floor are discarded (0..1). */
  readonly relativeFloor: number;
  /** Similarity at/above which two assets are reported as suspected duplicates (0..1). */
  readonly duplicateThreshold: number;
  /** Videos at/above this duration (seconds) attempt scene-aware indexing. */
  readonly longVideoSeconds: number;
}

export const DEFAULT_SAMPLING_CONFIG: SemanticSamplingConfig = {
  // Reelsmith: a frame every 3 s (it was 15 s, 12 frames at most: half of the Goa clips were judged by a single frame)
  intervalSeconds: 3,
  maxFallbackFrames: 48,
  maxSceneFrames: 48,
  resultLimit: 24,
  relativeFloor: 0.65, // Reelsmith RS-1331: SigLIP 2 scores spread wider than Chinese-CLIP's (0.85)
  duplicateThreshold: 0.985,
  longVideoSeconds: 60,
};

/** The sampling defaults before 2027-01-01. The settings form saves every field, so a user who only changed another one has these stored. */
const OLD_SAMPLING = { intervalSeconds: 15, maxFallbackFrames: 12, maxSceneFrames: 96 };

/** Stored settings whose sampling was never touched follow the new sampling defaults; any other stored value wins. */
export function withoutOldSampling(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  const fields = Object.keys(OLD_SAMPLING) as Array<keyof typeof OLD_SAMPLING>;
  if (!fields.every((k) => record[k] === undefined || Number(record[k]) === OLD_SAMPLING[k])) return value;
  return Object.fromEntries(Object.entries(record).filter(([k]) => !(k in OLD_SAMPLING)));
}

export const SAMPLING_CONFIG_KEY = 'cc.semanticSamplingConfig';

const INTERVAL_MIN = 1;
const INTERVAL_MAX = 300;
const FRAMES_MIN = 1;
const FRAMES_MAX = 480;
const RESULT_LIMIT_MIN = 1;
const RESULT_LIMIT_MAX = 100;
const RATIO_MIN = 0;
const RATIO_MAX = 1;
const DUPLICATE_THRESHOLD_MAX = 0.999;
const LONG_VIDEO_MIN = 10;
const LONG_VIDEO_MAX = 600;

function finiteInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? Math.round(value) : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function finiteRatio(value: unknown, fallback: number, max = RATIO_MAX): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(RATIO_MIN, parsed));
}

export function normalizeSamplingConfig(value: unknown): SemanticSamplingConfig {
  const record = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return {
    intervalSeconds: finiteInt(
      record.intervalSeconds, DEFAULT_SAMPLING_CONFIG.intervalSeconds, INTERVAL_MIN, INTERVAL_MAX,
    ),
    maxFallbackFrames: finiteInt(
      record.maxFallbackFrames, DEFAULT_SAMPLING_CONFIG.maxFallbackFrames, FRAMES_MIN, FRAMES_MAX,
    ),
    maxSceneFrames: finiteInt(
      record.maxSceneFrames, DEFAULT_SAMPLING_CONFIG.maxSceneFrames, FRAMES_MIN, FRAMES_MAX,
    ),
    resultLimit: finiteInt(
      record.resultLimit, DEFAULT_SAMPLING_CONFIG.resultLimit, RESULT_LIMIT_MIN, RESULT_LIMIT_MAX,
    ),
    relativeFloor: finiteRatio(record.relativeFloor, DEFAULT_SAMPLING_CONFIG.relativeFloor),
    duplicateThreshold: finiteRatio(record.duplicateThreshold, DEFAULT_SAMPLING_CONFIG.duplicateThreshold, DUPLICATE_THRESHOLD_MAX),
    longVideoSeconds: finiteInt(
      record.longVideoSeconds, DEFAULT_SAMPLING_CONFIG.longVideoSeconds, LONG_VIDEO_MIN, LONG_VIDEO_MAX,
    ),
  };
}

export function readSamplingConfig(): SemanticSamplingConfig {
  if (typeof localStorage === 'undefined') return DEFAULT_SAMPLING_CONFIG;
  try {
    const raw = localStorage.getItem(SAMPLING_CONFIG_KEY);
    if (!raw) return DEFAULT_SAMPLING_CONFIG;
    return normalizeSamplingConfig(withoutOldSampling(JSON.parse(raw)));
  } catch {
    return DEFAULT_SAMPLING_CONFIG;
  }
}

export function writeSamplingConfig(config: SemanticSamplingConfig): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SAMPLING_CONFIG_KEY, JSON.stringify(normalizeSamplingConfig(config)));
  } catch {
    // Best-effort: in-memory defaults stay active for this session.
  }
}
