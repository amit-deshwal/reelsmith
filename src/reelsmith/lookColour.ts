// RS-1273: a look may not drain the colour out of a shot. Cinematic travel took 24% of the saturation off a red car and
// nobody saw it until the user complained. How much a look takes depends on the shot (green grass at night loses a
// fifth, a beach gains), so it is measured on the reel's own footage: each graded clip is rendered alone, once as graded
// and once with the look at strength 0 (any GL effect shifts colour a little, so the plain clip is no baseline), and where
// the colour drops past the limit the look is turned down on that clip. Looks that take colour out on purpose (a bleach,
// a sepia, a pencil sketch) or tint the whole picture are left alone, and a turned-down look is measured again and
// kept only when the shot really has more colour with it. No agent turn: the build does it and says so in its notes.
import { reduce } from '../editor/reducerTimeline';
import type { Action, AtomicAction } from '../editor/reducerActions';
import type { ClipEffect, TimelineItem, TimelineState } from '../editor/types';
import { isLookEffect, LOOK_EFFECT_PREFIX, REEL_LOOKS } from './looks';
import { bindTracks } from './trackBinding';

/** Mean chroma (0..255 scale, like ffmpeg's SATAVG) of each frame of a timeline. */
export type FrameChroma = (state: TimelineState, frames: number[]) => Promise<number[]>;

/** A look that keeps colour may take this much of it before it is turned down. */
export const MAX_COLOUR_LOSS = 0.15;
/** Turned down to here, a little inside the limit (blended colours lose slightly more than their share). */
const TARGET_LOSS = 0.12;
/** Below this the shot has no colour to lose (a dark club, fog): a percentage of it means nothing. */
const MIN_CHROMA = 4;
/** A look is never turned down past this: weaker, the clip would no longer match its neighbours. */
const MIN_STRENGTH = 0.35;
/** Files measured in one build, those longest on screen first (two frames each). */
const MAX_FILES = 12;

const keepers = REEL_LOOKS.filter((l) => l.keepsColour);
const lookOf = (item: TimelineItem) => {
  const id = item.effects?.find(isLookEffect)?.id.slice(LOOK_EFFECT_PREFIX.length);
  return id ? keepers.find((l) => id.startsWith(`${l.id}_`)) : undefined;
};
const atStrength = (effects: readonly ClipEffect[], k: number): ClipEffect[] => effects.map((e) => (
  isLookEffect(e) ? { ...e, mix: { ...e.mix, amount: Math.round((e.mix?.amount ?? 1) * k * 100) / 100 } } : e));

/** Strength for a look that takes `loss` (0..1) of the colour; 1 when it may stay as it is. */
export function strengthFor(before: number, after: number): number {
  const loss = before >= MIN_CHROMA ? 1 - after / before : 0;
  return loss <= MAX_COLOUR_LOSS ? 1 : Math.max(MIN_STRENGTH, TARGET_LOSS / loss);
}

/** The measured clips one after another, each graded then with its look at 0, with nothing over them. */
export function colourProbe(state: TimelineState, shots: readonly TimelineItem[], strengths: readonly number[] = [1, 0]): { state: TimelineState; frames: number[] } {
  const items: TimelineItem[] = [];
  const frames: number[] = [];
  let at = 0;
  for (const shot of shots) {
    for (const k of strengths) {
      items.push({ ...shot, id: `${shot.id}__look${k}`, track: shots[0]!.track, startFrame: at, effects: atStrength(shot.effects ?? [], k) });
      frames.push(at + Math.floor(shot.durationInFrames / 2));
      at += shot.durationInFrames;
    }
  }
  return { state: { ...state, items, transitions: [], selectedId: null }, frames };
}

/** What was measured already (a fix round builds the same shots again). */
const measured = new Map<string, number>();
const shotKey = (i: TimelineItem) => JSON.stringify([i.src, i.srcInFrame ?? 0, i.durationInFrames, i.effects]);

/**
 * Turns the look down on the clips it drains, in place, in actions about to be committed ('add' or 'setEffects').
 * Returns notes; a frame that does not render leaves the look as it is (the build must not fail on a check).
 */
export async function keepLookColour(actions: AtomicAction[], state: TimelineState, chroma: FrameChroma | undefined, onProgress?: (text: string) => void): Promise<string[]> {
  if (!chroma) return [];
  const touched = new Set(actions.flatMap((a) => (a.type === 'add' ? [a.item.id] : a.type === 'setEffects' ? [a.id] : [])));
  if (!actions.some((a) => (a.type === 'add' ? a.item.effects : a.type === 'setEffects' ? a.effects : undefined)?.some(isLookEffect))) return [];
  const next = bindTracks({ type: 'batch', label: 'look check', actions }, state).actions.reduce((s, a) => reduce(s, a as Action), state);
  const graded = next.items.filter((i) => touched.has(i.id) && lookOf(i));
  // one reading a file and look, on its longest shot: shots of one clip keep one strength
  const files = new Map<string, { shot: TimelineItem; ids: string[]; frames: number }>();
  for (const i of graded) {
    const key = `${lookOf(i)!.id}|${i.src ?? i.id}`;
    const f = files.get(key);
    if (!f) files.set(key, { shot: i, ids: [i.id], frames: i.durationInFrames });
    else { f.ids.push(i.id); f.frames += i.durationInFrames; if (i.durationInFrames > f.shot.durationInFrames) f.shot = i; }
  }
  const picked = [...files.values()].sort((a, b) => b.frames - a.frames).slice(0, MAX_FILES);
  const unread = picked.filter((f) => !measured.has(shotKey(f.shot)));
  if (unread.length) {
    onProgress?.('Checking the look keeps the colour');
    const probe = colourProbe(next, unread.map((f) => f.shot));
    const read = await chroma(probe.state, probe.frames).catch((e: unknown) => { console.warn('[look colour] not measured:', e); return []; });
    if (read.length === probe.frames.length) {
      unread.forEach((f, k) => measured.set(shotKey(f.shot), strengthFor(read[2 * k + 1]!, read[2 * k]!)));
      // measured again: blended colours do not always gain (a tint over its opposite passes through grey)
      const low = unread.flatMap((f, k) => (measured.get(shotKey(f.shot))! < 1 ? [{ f, was: read[2 * k]! }] : []));
      if (low.length) {
        const again = colourProbe(next, low.map(({ f }) => ({ ...f.shot, effects: atStrength(f.shot.effects ?? [], measured.get(shotKey(f.shot))!) })), [1]);
        const now = await chroma(again.state, again.frames).catch(() => []);
        low.forEach(({ f, was }, k) => { if (!((now[k] ?? 0) > was)) measured.set(shotKey(f.shot), 1); });
      }
    }
  }
  const strength = new Map<string, number>();
  for (const f of picked) {
    const k = measured.get(shotKey(f.shot)) ?? 1;
    if (k < 1) f.ids.forEach((id) => strength.set(id, k));
  }
  if (!strength.size) return [];
  for (const a of actions) {
    if (a.type === 'add' && strength.has(a.item.id!)) a.item = { ...a.item, effects: atStrength(a.item.effects ?? [], strength.get(a.item.id!)!) };
    else if (a.type === 'setEffects' && strength.has(a.id)) a.effects = atStrength(a.effects, strength.get(a.id)!);
  }
  const low = Math.round(Math.min(...strength.values()) * 100);
  return [`the look took more than ${MAX_COLOUR_LOSS * 100}% of the colour out of ${strength.size} shot${strength.size === 1 ? '' : 's'}; it was turned down there (to ${low}% at the lowest)`];
}
