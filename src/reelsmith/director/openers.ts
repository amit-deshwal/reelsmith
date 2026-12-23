// RS-1313: the first picture. Every Goa run of 2026-12-22 lost its hook on it ("two men sitting deadpan in a car", "a
// calm beer cheers at a table") while the footage had a friend shouting into the lens and two of them laughing on the
// promenade. Which frame has someone reacting cannot be told from sharpness or tags; the clip's own sound says it: a
// laugh, a cheer or a shout with a face in the picture. Stage 1 names those moments, the treatment is told when its
// first picture is a quiet one, and the first build opens on one for the hook's first shot.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { soundWord, type SoundMoment, type SoundTag } from '../../../shared/reelsmith/clipSounds';
import type { ClipFeatures } from '../assembler/scoring';
import { FEW_BLACK, blackShare } from '../assembler/litStretch';
import { atOf } from './planMoments';
import { DOING } from './posedHook';

export interface OpenerClip { n: number; seconds: number; kind?: 'video' | 'image'; features?: ClipFeatures | null; someone?: boolean; soft?: boolean; doing?: number }
export interface Opener { n: number; at: number; tag: SoundTag; score: number }

const REACTS: ReadonlySet<SoundTag> = new Set(['laughter', 'cheering', 'shouting']);
/** A shot of a hook runs about this long (s). */
const SHOT_SEC = 0.6;
/** A face this much of the frame can be read at a glance (the pool's laughing heads, seen from across it, cannot). */
const FACE = 0.008;
const SHARP = 0.3;
/** Mean brightness an opener needs: a laugh in the club (0.15-0.2) is a dark blur on a phone, the promenade reads 0.7. */
const BRIGHT = 0.3;
/** The faces carry on a little after the sound ends (s). */
const AFTER = 0.7;

const reactions = (c: Pick<OpenerClip, 'features'>): SoundMoment[] => (Array.isArray(c.features?.sounds) ? c.features.sounds : []).filter((m) => REACTS.has(m.tag));
const r1 = (x: number) => Math.round(x * 10) / 10;

/** The footage's moments of someone laughing, cheering or shouting with their face in a lit, sharp picture; best first, one a clip. */
export function openerMoments(clips: readonly OpenerClip[], fps: number): Opener[] {
  return clips.flatMap((c) => {
    const f = c.features;
    if (c.kind === 'image' || c.soft || !f?.windows.length) return [];
    const measured = f.windows.some((w) => w.face !== undefined);
    if (!measured && !c.someone) return [];
    const mean = (at: number) => { const v = f.lightCurve?.values.slice(Math.floor(at * f.lightCurve.hz), Math.ceil((at + SHOT_SEC) * f.lightCurve.hz)) ?? []; return v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined; };
    const found = reactions(c).flatMap((m) => {
      let best: Opener & { q: number } | undefined;
      for (let at = Math.max(0, m.from); at <= Math.min(m.to + AFTER, c.seconds) - SHOT_SEC + 1e-6; at += 0.1) {
        const over = f.windows.filter((w) => w.endFrame > at * fps && w.startFrame < (at + SHOT_SEC) * fps);
        const face = Math.max(0, ...over.map((w) => w.face ?? 0));
        if (!over.length || (measured && face < FACE) || over.some((w) => w.text || w.sharpness < SHARP)) continue;
        if ((blackShare(f.lightCurve, at, at + SHOT_SEC) ?? 0) > FEW_BLACK) continue;
        if ((f.shotBoundariesFrame ?? []).some((b) => b > at * fps && b < (at + SHOT_SEC) * fps)) continue;
        const lumas = over.flatMap((w) => (w.color ? [w.color.luma] : []));
        if ((mean(at) ?? (lumas.length ? Math.min(...lumas) : BRIGHT)) < BRIGHT) continue;
        // the moment of the laugh with the most face in it, the sound still on
        const close = Math.min(0.4, face * 5), score = m.peak + close, q = close - Math.max(0, at - m.to) * 0.1;
        if (!best || q > best.q + 1e-6) best = { n: c.n, at: r1(at), tag: m.tag, score, q };
      }
      return best ? [best] : [];
    });
    const top = found.sort((a, b) => b.score - a.score || a.at - b.at)[0];
    return top ? [{ n: top.n, at: top.at, tag: top.tag, score: Math.round(top.score * 100) / 100 }] : [];
  }).sort((a, b) => b.score - a.score || a.n - b.n);
}

const named = (o: Opener) => `#${o.n}@${o.at} (${soundWord(o.tag)})`;
/** Stage 1's line: the openers by name, or undefined when the footage has none. */
export const openersText = (openers: readonly Opener[]): string | undefined => (openers.length ? openers.slice(0, 4).map(named).join(', ') : undefined);

/** Someone is reacting, or doing something, in the first shot. */
export function strikes(ref: string, clip: OpenerClip | undefined): boolean {
  const at = atOf(ref);
  // unknown clip, or one the build picks the moment of: not judged
  if (!clip || at === undefined || clip.kind === 'image') return true;
  return (clip.doing ?? 0) >= DOING || reactions(clip).some((m) => at < m.to + AFTER && at + 1.5 > m.from);
}

interface OpenerInput { clips: readonly OpenerClip[]; clipNumber: (ref: string) => number | undefined; fps: number }

/** The treatment's first picture is a quiet one while the footage has better: named, before the plan is written. */
export function quietOpening(ref: string | undefined, i: OpenerInput): { issue: string; fix: string } | undefined {
  const n = ref === undefined ? undefined : i.clipNumber(ref);
  if (n === undefined || strikes(ref!, i.clips.find((c) => c.n === n))) return undefined;
  const text = openersText(openerMoments(i.clips, i.fps));
  return text ? { issue: `the first picture (${ref}) is a quiet one: nobody in it reacts or does anything`, fix: `open the hook on one beat of a face reacting (${text}), then ${ref}: the line plays against it` } : undefined;
}

/**
 * Puts a face reacting first in a hook that opens on a quiet picture: one the hook already has, else the best of the
 * footage in place of the hook's last shot. Returns the new clips and which opener, or undefined when nothing is better.
 * `needed` says which shots may not go.
 */
export function strongerOpening(plan: ReelPlan, i: OpenerInput, needed: (ref: string) => boolean): { clips: string[]; first: string; tag: SoundTag } | undefined {
  const refs = plan.sections[0]?.clips ?? [];
  const clip = (ref: string) => { const n = i.clipNumber(ref); return i.clips.find((c) => c.n === n); };
  if (refs.length < 2 || strikes(refs[0]!, clip(refs[0]!))) return undefined;
  const openers = openerMoments(i.clips, i.fps);
  const same = (ref: string, o: Opener) => i.clipNumber(ref) === o.n && Math.abs((atOf(ref) ?? -99) - o.at) < 1;
  for (const o of openers) {
    const own = refs.findIndex((r) => same(r, o));
    if (own > 0) return { clips: [refs[own]!, ...refs.filter((_, k) => k !== own)], first: refs[own]!, tag: o.tag };
  }
  // not a moment the reel shows later: it would play twice
  const free = openers.find((o) => !plan.sections.slice(1).some((s) => (s.clips ?? []).some((r) => same(r, o))));
  const drop = refs.map((_, k) => k).reverse().find((k) => k > 0 && !needed(refs[k]!));
  if (!free || drop === undefined) return undefined;
  const first = `#${free.n}@${free.at}`;
  return { clips: [first, ...refs.filter((_, k) => k !== drop)], first, tag: free.tag };
}
