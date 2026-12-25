// RS-1320, RS-1323: what an accent draws: effects on the clip for a moment, on all of it, on one thing or on what is round it.
import type { AccentType } from '../../../shared/reelsmith/shotPlan';
import type { SfxCue } from '../director/sfx';
import type { EffectMix, EffectRegion } from '../effectMix';

export interface Effect { id: string; assetId: string; overrides: Record<string, unknown>; mix?: EffectMix }

/** Frames (at 30 a second) a flash holds when no length is given. */
const FLASH: Partial<Record<AccentType, number>> = { negative: 3, red: 3, outline: 4, ink: 5, paint: 5 };
/** Seconds the rest take to die away on their own. */
const DECAY: Partial<Record<AccentType, number>> = { glitch: 0.12, shake: 0.14, punch: 0.07 };
/** How long it shows when the plan gives no length (seconds). */
export const accentSec = (type: AccentType) => (FLASH[type] ? FLASH[type]! / 30 : (DECAY[type] ?? 0.25) * 4);

const BW = { shadowColor: [0, 0, 0], highlightColor: [1, 1, 1], intensity: 1 };
const TINTS = [[[0, 0.05, 0.35], [0.45, 0.85, 1]], [[0.3, 0.03, 0], [1, 0.72, 0.2]], [[0.25, 0, 0.25], [1, 0.55, 0.85]]] as const;

/** Effect layers of one accent, `at` seconds into the item (before 0 when it began in an earlier piece of the shot). */
export function accentFx(type: AccentType, at: number, o: { fps: number; sec?: number; halfBeat: number; region?: EffectRegion; /** it starts or ends with its shot, so there is nothing to ease from or to */ whole?: { start: boolean; end: boolean }; id: (k: string) => string }): Effect[] {
  const sec = o.sec ?? accentSec(type), region = o.region ? { region: o.region } : {};
  const span: [number, number] = [at, at + sec - 0.5 / o.fps];
  const hold: EffectMix = { span, ...region };
  // a state eases in and out; a flash is there at once
  const state: EffectMix = { ...hold, ...(o.whole?.start ? {} : { fadeIn: Math.min(0.12, sec / 4) }), ...(o.whole?.end ? {} : { fadeOut: Math.min(0.12, sec / 4) }) };
  const hits = o.sec ? Array.from({ length: Math.max(1, Math.ceil(sec / o.halfBeat - 1e-6)) }, (_, k) => at + k * o.halfBeat) : [at];
  const hit: EffectMix = { hits, decay: DECAY[type] ?? 0.12, span, ...region };
  const fx = (key: string, assetId: string, overrides: Record<string, unknown>, mix: EffectMix): Effect => ({ id: o.id(key), assetId: `builtin:${assetId}`, overrides, mix });
  switch (type) {
    case 'negative': return [fx('neg', 'fx-invert', { intensity: 1 }, hold)];
    case 'red': return [fx('red', 'fx-duotone', { shadowColor: [0.03, 0, 0], highlightColor: [1, 0.05, 0.05], contrast: 2.1, intensity: 1 }, hold)];
    case 'outline': return [fx('line', 'fx-edge-glow', { strength: 4, threshold: 0.05, color: [1, 1, 1] }, hold), fx('ink', 'fx-duotone', { ...BW, contrast: 2.5 }, hold)];
    case 'ink': return [fx('levels', 'fx-levels', { inBlack: 0.4, inWhite: 0.6 }, hold), fx('ink', 'fx-duotone', { ...BW, contrast: 2.5 }, hold)];
    case 'paint': return [
      fx('wave', 'fx-water-ripple', { amplitude: 4, frequency: 9, speed: 6 }, hold), fx('flat', 'fx-posterize', { levels: 4, contrast: 1.6 }, hold),
      fx('paint', 'fx-duotone', { shadowColor: [0.1, 0.42, 0.45], highlightColor: [1, 0.2, 0.22], contrast: 2, intensity: 1 }, hold),
    ];
    case 'glitch': return [fx('tear', 'fx-glitch', { intensity: 1.4, blockSize: 22 }, hit), fx('rgb', 'fx-rgb-split', { amount: 0.02 }, hit)];
    case 'shake': return [fx('shake', 'fx-shake', { strength: 2.4, speed: 6 }, hit)];
    case 'punch': return [fx('punch', 'fx-zoom-blur', { amount: 0.16 }, hit)];
    case 'grey': return [fx('grey', 'look-mono', { intensity: 1 }, state)];
    case 'print': return [fx('grey', 'look-mono', { intensity: 1 }, state), fx('dots', 'fx-halftone', { dotSize: 7, contrast: 1.4, intensity: 0.75 }, state)];
    case 'liquid': return [fx('liquid', 'fx-liquid', { scale: 3, speed: 2.4, intensity: 0.92 }, state)];
    case 'blur': return [fx('blur', 'fx-soft-blur', { amount: 8 }, state)];
    case 'recolour': return TINTS.map(([dark, light], k) => fx(`tint${k}`, 'fx-duotone', { shadowColor: [...dark], highlightColor: [...light], contrast: 1.3, intensity: 0.85 }, { span: [at + (sec * k) / 3, at + (sec * (k + 1)) / 3 - 0.5 / o.fps], ...region }));
    case 'spin': return [];
  }
}
export const ACCENT_CUE: Partial<Record<AccentType, SfxCue>> = { negative: 'shutter', red: 'shutter', outline: 'shutter', ink: 'shutter', paint: 'shutter', glitch: 'glitch', punch: 'hit', shake: 'hit', spin: 'whoosh-soft', recolour: 'shutter' };
