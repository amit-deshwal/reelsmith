// RS-1328: the end of a shot plan. Both Goa reels sagged after the club (eight calm half-beat pictures with nothing on
// them) and closed on two friends drifting out of the frame, while the one clip with the whole group in it had been spent
// on the intro and a small card. Here: hits on the burst, and the ending held against the footage's best group moment.
import type { FacesTogether } from '../../../shared/reelsmith/facePeople';
import type { AccentType, ShotPlan } from '../../../shared/reelsmith/shotPlan';
import { BLACK } from '../../../shared/reelsmith/shotPlan';
import { sourceSec, type Laid, type Playing } from './layoutShots';

/** Seconds a group has to stay together to be ended on. */
const HOLD = 2;
/** An earlier shot of the clip may run this far into it: an intro that zooms into the mirror is not the group in it. */
const SAME = 0.5;
/** A shot of the group starts this long before the look that has everybody. */
const LEAD = 1;
/** Mean brightness below which an ending is a dim screen on a phone. */
const LIT = 0.3;
/** A burst shot is this long at most (beats). */
export const BURST_BEATS = 1;

export interface GroupMoment { clip: string; from: number; to: number; faces: number; /** where a shot of it starts: a second before all of them are there */ start: number }
/** What the build is told of the friends in the footage: every look, and the lit moments worth ending on (stage 1's, which has read every clip's light). */
export interface GroupsSeen { together: FacesTogether; endings: GroupMoment[]; /** RS-1329: lit moments with a face in them, liveliest first, for the burst */ faces?: FaceMoment[] }
export interface FaceMoment { clip: string; at: number; faces: number }
type Lit = (clip: string, from: number, to: number) => number | undefined;

export { meanLight as meanOf } from '../assembler/litStretch';

/**
 * Each clip's moment with the most faces, most first: the look that has them all and the looks round it that miss one at
 * most (four friends in a mirror read 3 3 3 4 2: a phone, a raised hand). Dim ones and glimpses are left out.
 */
export function groupMoments(together: FacesTogether | undefined, lit?: Lit): GroupMoment[] {
  return Object.entries(together ?? {}).flatMap(([clip, { step, looks }]) => {
    const found = looks.flatMap(([t, n], k): GroupMoment[] => {
      if (n < 2) return [];
      const enough = Math.max(2, n - 1);
      let a = k, b = k;
      while (a > 0 && looks[a - 1]![1] >= enough) a -= 1;
      while (b < looks.length - 1 && looks[b + 1]![1] >= enough) b += 1;
      const from = looks[a]![0], to = looks[b]![0] + step;
      return to - from >= HOLD && (lit?.(clip, from, to) ?? 1) >= LIT ? [{ clip, from, to, faces: n, start: Math.max(from, Math.min(t - LEAD, to - HOLD)) }] : [];
    });
    return found.sort((x, y) => y.faces - x.faces || y.to - y.from - (x.to - x.from)).slice(0, 1);
  }).sort((a, b) => b.faces - a.faces || b.to - b.from - (a.to - a.from));
}

/** The moments worth ending on: three faces or more, or a pair when the footage has nothing bigger. */
export const groupEndings = (all: readonly GroupMoment[]): GroupMoment[] => (all[0] ? all.filter((g) => g.faces >= Math.min(3, all[0]!.faces)).slice(0, 3) : []);

/** What a face's height adds to its moment: a close one (0.4 of the frame) as much as two more friends, a far one next to nothing. */
const CLOSE = 0.5;
/** Seconds between two face moments of one clip, and how many a clip gives. */
const APART = 2, A_CLIP = 3;
/** A burst wants bright pictures (0..1): a night on the sand reads 0.3, the car, the beach and the bar over 0.4. */
const BRIGHT = 0.4;
/**
 * RS-1329: lit moments with somebody's face in them, liveliest first, a clip's second one after every clip's first. The
 * tags cannot say this: the umbrellas on the beach are "face / selfie" to them, and the burst cut to them.
 */
export function faceMoments(together: FacesTogether | undefined, lit?: Lit, motion?: Lit): FaceMoment[] {
  const by = Object.entries(together ?? {}).map(([clip, { step, looks, tall }]) => {
    const out: Array<FaceMoment & { life: number }> = [];
    // one look in a whole clip is a face in the waves (Goa #7), not somebody
    if (looks.filter(([, n]) => n > 0).length < 2) return out;
    const all = looks.map(([t, n], k) => ({ t, n, size: tall?.[k] ?? 0 })).filter(({ t, n }) => n > 0 && (lit?.(clip, t, t + 0.5) ?? 1) >= BRIGHT).map(({ t, n, size }) => ({ clip, at: t, faces: n, life: (motion?.(clip, t, t + 0.5) ?? 0) + 0.1 * Math.min(3, n) + CLOSE * Math.min(0.4, size) }));
    for (const m of all.sort((a, b) => b.life - a.life || a.at - b.at)) if (out.length < A_CLIP && out.every((x) => Math.abs(x.at - m.at) >= Math.max(APART, step))) out.push(m);
    return out;
  });
  return Array.from({ length: A_CLIP }, (_, k) => by.flatMap((l) => (l[k] ? [l[k]!] : [])).sort((a, b) => b.life - a.life)).flat().map(({ clip, at, faces }) => ({ clip, at, faces }));
}

/** Which shots are the burst: from the one marked so to the next part, short ones only. */
export function burstShots(plan: ShotPlan): number[] {
  const out: number[] = [];
  let on = false;
  plan.shots.forEach((s, i) => { if (s.part) on = s.part === 'burst'; if (on && s.clip !== BLACK && s.beats <= BURST_BEATS) out.push(i); });
  return out;
}

const HITS: AccentType[] = ['punch', 'negative', 'shake', 'punch', 'outline', 'shake'];
/** Under half a beat a flash would be the whole shot. */
const FAST: AccentType[] = ['punch', 'shake'];
/** The plan with a hit on every burst shot that has none and is cut to plainly. */
export function withBurstHits(plan: ShotPlan): ShotPlan {
  const burst = new Map(burstShots(plan).map((i, k) => [i, k]));
  if (!burst.size) return plan;
  return { ...plan, shots: plan.shots.map((s, i) => {
    const k = burst.get(i);
    if (k === undefined || s.accents?.length || (s.join && s.join.type !== 'cut')) return s;
    const hits = s.beats < 0.5 ? FAST : HITS;
    return { ...s, accents: [{ type: hits[k % hits.length]!, beat: 0 }] };
  }) };
}

const r1 = (v: number) => Math.round(v * 10) / 10;
/** What the end of the reel is short of, for the agent's next round. (How much a burst moves is not judged: the limp one
 *  of 2026-12-26 measured the same as the one that replaced it.) */
export function endingNotes(plan: ShotPlan, laid: Laid, groups: GroupsSeen | undefined, fps: number): string[] {
  const out: string[] = [];
  const last = [...laid.shots].reverse().find((s) => !s.black);
  const best = groups?.endings[0];
  const idOf = (p: Playing) => p.clip.baseAssetId ?? p.clip.assetId;
  if (last && best && last.clip.kind !== 'image') {
    const from = sourceSec(last, last.start, fps), to = sourceSec(last, last.end - 1, fps), seen = groups!.together[idOf(last)];
    // what is left on the screen: the second half of the shot
    const looks = (seen?.looks ?? []).filter(([t]) => t >= (from + to) / 2 - seen!.step / 2 && t <= to + seen!.step / 2);
    const left = looks.length ? Math.max(...looks.map(([, n]) => n)) : 0;
    // one missed face among four or more is the detector's, not the shot's
    if (left < best.faces - (best.faces > 3 ? 1 : 0)) {
      const used = (p: Playing) => idOf(p) === best.clip && sourceSec(p, p.start, fps) < best.start + HOLD && sourceSec(p, p.end - 1, fps) > best.start + SAME;
      const spent = [...laid.shots.filter((s) => !s.black && s !== last && used(s)).map((s) => `shots[${s.index}]`), ...laid.layers.filter(used).map((l) => `layers[${l.index}]`)];
      out.push(`The last shot is left with ${left || 'no'} face${left === 1 ? '' : 's'}, but ${best.clip} has ${best.faces} together at ${r1(best.from)}-${r1(best.to)} s: end on "${best.clip}@${r1(best.start)}"${spent.length ? ` and take it out of ${spent.join(', ')}, so it is new when it comes` : ''}.`);
    }
  }
  const burst = burstShots(plan).map((k) => laid.shots[k]!).filter((x) => !x.black && x.clip.kind === 'video');
  const nobody = groups?.faces?.length ? burst.filter((x) => { const at = sourceSec(x, x.start, fps), seen = groups.together[idOf(x)]; return !seen?.looks.some(([t, n]) => n > 0 && Math.abs(t - at) <= seen.step); }) : [];
  if (nobody.length >= 2 && nobody.length * 2 >= burst.length) {
    const spare = groups!.faces!.filter((m) => m.clip !== best?.clip && !laid.shots.some((x) => !x.black && idOf(x) === m.clip && Math.abs(sourceSec(x, x.start, fps) - m.at) < APART)).slice(0, nobody.length);
    if (spare.length) out.push(`The burst shows no face in ${nobody.map((x) => `shots[${x.index}]`).join(', ')}: keep the ones where people do something and put faces in the others (${spare.map((m) => `"${m.clip}@${r1(m.at)}"`).join(', ')}).`);
  }
  return out;
}
