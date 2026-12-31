// One colour correction a shot. The matching pass (withCropFocus) works by timeline item, and a shot is several of those (a
// ramp's stretches, a whip's halves, the cut-out in front of the words): two pieces of one clip got different gains, a
// step in the middle of the shot. Here every piece of a shot carries the shot's mean gain, split into brightness and colour.
import type { AtomicAction } from '../../editor/reducerActions';
import { MATCH_EFFECT_ID, matchEffect, type Gain } from '../shotMatch';

/**
 * Hard joins put two scenes side by side on purpose, so shots are only nudged towards each other: matched as fully as a
 * montage is, a car interior was lifted 22% and its windows and roof burned out (Goa, 2026-12-25).
 */
export const BRIGHT_ROOM = 0.075;
/** How far one channel may go from the others. Clamped with the brightness, a warm shot's cast stayed in it whole. */
export const COLOUR_ROOM = 0.1;
const NEGLIGIBLE = 0.005;

/** The part of a correction a shot plan keeps: brightness and colour each within their own room, the colour's direction kept. */
export function gentleGain(gain: Gain): Gain {
  const bright = 0.2126 * gain[0] + 0.7152 * gain[1] + 0.0722 * gain[2];
  const cast = gain.map((g) => g / bright - 1), most = Math.max(...cast.map(Math.abs));
  const kept = most > COLOUR_ROOM ? COLOUR_ROOM / most : 1, b = Math.min(1 + BRIGHT_ROOM, Math.max(1 - BRIGHT_ROOM, bright));
  return cast.map((c) => b * (1 + c * kept)) as Gain;
}

type Add = Extract<AtomicAction, { type: 'add' }>;
/** The shot (or layer) an item is a piece of. */
const pieceOf = (a: Add): string => {
  const p = a.item.props as { rsShot?: number; rsLayer?: number } | undefined;
  return p?.rsShot !== undefined ? `s${p.rsShot}` : p?.rsLayer !== undefined ? `l${p.rsLayer}` : a.item.id;
};
const gainOf = (a: Add): Gain => {
  const wheel = a.item.effects?.find((e) => e.id === MATCH_EFFECT_ID)?.overrides?.gainColor as unknown;
  return Array.isArray(wheel) ? (wheel.map((w: number) => 0.25 + 1.5 * w) as Gain) : [1, 1, 1];
};

export function evenShotColour(actions: AtomicAction[]): AtomicAction[] {
  const isPicture = (a: AtomicAction): a is Add => a.type === 'add' && (a.item.kind === 'video' || a.item.kind === 'image');
  const sums = new Map<string, { n: number; gain: Gain }>();
  for (const a of actions) {
    if (!isPicture(a)) continue;
    const key = pieceOf(a), n = a.item.durationInFrames, g = gainOf(a), was = sums.get(key) ?? { n: 0, gain: [0, 0, 0] as Gain };
    sums.set(key, { n: was.n + n, gain: was.gain.map((v, i) => v + g[i]! * n) as Gain });
  }
  return actions.map((a) => {
    if (!isPicture(a)) return a;
    const { n, gain } = sums.get(pieceOf(a))!, rest = (a.item.effects ?? []).filter((e) => e.id !== MATCH_EFFECT_ID);
    const mean = gentleGain(gain.map((v) => v / n) as Gain), effects = mean.some((g) => Math.abs(g - 1) > NEGLIGIBLE) ? [matchEffect(mean), ...rest] : rest;
    return effects.length || a.item.effects ? { ...a, item: { ...a.item, effects } } as AtomicAction : a;
  });
}
