// Shot matching: phone clips, messaged photos and screenshots arrive with different exposure and white balance, so one
// look on top of them reads as several different pictures. The plan is colorMatch.ts (RS-1287: per shot, balanced and
// matched within its scene); this is the one gain per channel it puts on the clip, as the colour-wheels effect.
import type { ClipEffect } from '../editor/types';

export type Gain = [number, number, number];

export const MATCH_EFFECT_ID = 'match_gain';
/** Shots darker than this (mean luma) are night or low-key by intent: they neither move nor set the target. */
export const NIGHT_LUMA = 0.18;
/** The colour-wheels effect carrying the gain (its gain wheel: 0.5 is neutral, gain = 0.25 + 1.5 * wheel). */
export function matchEffect(gain: Gain): ClipEffect {
  return { id: MATCH_EFFECT_ID, assetId: 'builtin:fx-color-wheels', overrides: { gainColor: gain.map((g) => Math.min(1, Math.max(0, (g - 0.25) / 1.5))), intensity: 1 } };
}
