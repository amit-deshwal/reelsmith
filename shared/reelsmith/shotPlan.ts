// RS-1320: the plan of the rewritten director. A reel is a chain of shots, and what matters is how one becomes the next:
// each shot names its join, tied to a thing in the picture (the toy plane becomes the real one; the last shot shrinks into
// a round sign). The old plan (directorPlan.ts) was a row of sections that never shared the frame, so none of this fitted.
import { isRatioId, type RatioId } from './ratios';
import type { ObjectBox } from './objectTrack';

export const JOINS = {
  cut: 'A hard cut on the beat.',
  'match-zoom': 'Dives into a thing in the last shot and comes out of a like thing in this one, at the same place and size (toy plane to real plane, sign to mirror). Needs `from` and `to`.',
  'pop-in': 'This shot\'s subject pops into the last shot first, as a white silhouette then in colour, and on the beat its own scene fills in behind it. Needs `to`.',
  'out-of': 'The last shot turns out to be playing inside a thing in this one (a sign, a mirror, a screen) as the camera pulls back. Needs `to`.',
  into: 'This shot is already playing inside a thing in the last one (a phone, a car screen, a window) and the camera dives into it. Needs `from`.',
  card: 'The last shot shrinks to a small card that stays on this one for a moment, then drops away.',
} as const;
export type JoinType = keyof typeof JOINS;
export const JOIN_TYPES = Object.keys(JOINS) as JoinType[];

export const ACCENTS = {
  negative: 'the picture flips to its negative for three frames',
  red: 'a red and black print for three frames',
  outline: 'glowing white outlines on black for four frames',
  glitch: 'torn slices and split colours for a quarter second',
  punch: 'the frame jumps closer and settles',
  shake: 'the frame shakes with the hit',
} as const;
export type AccentType = keyof typeof ACCENTS;
export const ACCENT_TYPES = Object.keys(ACCENTS) as AccentType[];
export const CAMERAS = ['push', 'pull', 'still'] as const;
export type Camera = (typeof CAMERAS)[number];

export interface ShotJoin {
  type: JoinType;
  /** the thing in the shot before, in words */
  from?: string;
  /** the thing in this shot, in words */
  to?: string;
  /** where the thing is, when words are not enough (shares of the source picture) */
  fromBox?: ObjectBox;
  toBox?: ObjectBox;
  /** beats the join takes on its moving side (default per join) */
  beats?: number;
}
export interface ShotAccent { type: AccentType; /** beats from the shot's start */ beat: number }
export interface ShotText { text: string; style: string; params?: Record<string, string | number | boolean>; /** a thing of this shot the words go behind ("man", "tower") */ behind?: string }
export interface Shot {
  /** the clip and the source second it starts at: "assetId@4.5" */
  clip: string;
  beats: number;
  speed?: number;
  camera?: Camera;
  /** mirrored, so two like things face the same way */
  flip?: boolean;
  join?: ShotJoin;
  accents?: ShotAccent[];
  text?: ShotText;
}
export interface ShotPlan {
  version: 2;
  ratio: RatioId;
  music?: string;
  musicStart?: 'firstDownbeat' | 'fromStart' | number;
  look?: string;
  sfx?: 'auto' | 'subtle' | 'off';
  shots: Shot[];
}

export const MAX_SHOTS = 80;
const NEEDS: Partial<Record<JoinType, Array<'from' | 'to'>>> = { 'match-zoom': ['from', 'to'], 'pop-in': ['to'], 'out-of': ['to'], into: ['from'] };
const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The plan checked, every problem named in plain words. */
export function parseShotPlan(raw: unknown): { ok: true; plan: ShotPlan } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!rec(raw)) return { ok: false, errors: ['the plan must be an object'] };
  const ratio = raw.ratio ?? '9:16';
  if (typeof ratio !== 'string' || !isRatioId(ratio)) errors.push(`ratio "${String(ratio)}" is not one of the app's ratios`);
  if (raw.musicStart !== undefined && !finite(raw.musicStart) && raw.musicStart !== 'firstDownbeat' && raw.musicStart !== 'fromStart') errors.push('musicStart must be a second of the song, "firstDownbeat" or "fromStart"');
  if (raw.sfx !== undefined && !['auto', 'subtle', 'off'].includes(raw.sfx as string)) errors.push('sfx must be auto, subtle or off');
  const shots = Array.isArray(raw.shots) ? raw.shots : [];
  if (!shots.length) errors.push('the plan needs shots');
  if (shots.length > MAX_SHOTS) errors.push(`at most ${MAX_SHOTS} shots`);
  shots.forEach((s, i) => {
    const at = `shots[${i}]`;
    if (!rec(s)) { errors.push(`${at} must be an object`); return; }
    if (typeof s.clip !== 'string' || !s.clip) errors.push(`${at}.clip is missing`);
    if (!finite(s.beats) || s.beats < 0.25 || s.beats > 32) errors.push(`${at}.beats must be 0.25 to 32`);
    if (s.speed !== undefined && (!finite(s.speed) || s.speed < 0.25 || s.speed > 4)) errors.push(`${at}.speed must be 0.25 to 4`);
    if (s.camera !== undefined && !CAMERAS.includes(s.camera as Camera)) errors.push(`${at}.camera must be ${CAMERAS.join(', ')}`);
    if (s.join !== undefined) {
      const j = s.join;
      if (!rec(j) || !JOIN_TYPES.includes(j.type as JoinType)) errors.push(`${at}.join.type must be one of ${JOIN_TYPES.join(', ')}`);
      else {
        if (i === 0 && j.type !== 'cut') errors.push(`${at}: the first shot has nothing to join from`);
        for (const side of NEEDS[j.type as JoinType] ?? []) if (typeof j[side] !== 'string' || !(j[side] as string).trim()) errors.push(`${at}.join (${String(j.type)}) needs \`${side}\`: the thing in ${side === 'from' ? 'the shot before' : 'this shot'}, in words`);
        for (const side of ['fromBox', 'toBox']) if (j[side] !== undefined && !(Array.isArray(j[side]) && (j[side] as unknown[]).length === 4 && (j[side] as unknown[]).every((v) => finite(v) && v >= 0 && v <= 1))) errors.push(`${at}.join.${side} must be [x, y, w, h], shares of the picture`);
        if (j.beats !== undefined && (!finite(j.beats) || j.beats <= 0 || j.beats > 8)) errors.push(`${at}.join.beats must be over 0, at most 8`);
      }
    }
    if (s.accents !== undefined && !Array.isArray(s.accents)) errors.push(`${at}.accents must be a list`);
    else (s.accents as unknown[] | undefined)?.forEach((a, k) => { if (!rec(a) || !ACCENT_TYPES.includes(a.type as AccentType) || !finite(a.beat) || a.beat < 0) errors.push(`${at}.accents[${k}] needs a type (${ACCENT_TYPES.join(', ')}) and a beat from the shot's start`); });
    if (s.text !== undefined && (!rec(s.text) || typeof s.text.text !== 'string' || !s.text.text.trim() || typeof s.text.style !== 'string')) errors.push(`${at}.text needs text and style`);
  });
  return errors.length ? { ok: false, errors } : { ok: true, plan: { ...(raw as object), version: 2, ratio } as ShotPlan };
}
