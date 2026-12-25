// RS-1328: the end of a shot plan. Both Goa reels sagged after the club (eight calm half-beat pictures with nothing on
// them) and closed on two friends drifting out of the frame, while the one clip with the whole group in it had been spent
// on the intro and a small card. Here: hits on the burst, and the ending held against the footage's best group moment.
import type { FacesTogether } from '../../../shared/reelsmith/facePeople';
import type { AccentType, ShotPlan } from '../../../shared/reelsmith/shotPlan';
import { BLACK } from '../../../shared/reelsmith/shotPlan';
import type { LightCurve } from '../assembler/litStretch';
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
const BURST_BEATS = 1;

export interface GroupMoment { clip: string; from: number; to: number; faces: number; /** where a shot of it starts: a second before all of them are there */ start: number }
/** What the build is told of the friends in the footage: every look, and the lit moments worth ending on (stage 1's, which has read every clip's light). */
export interface GroupsSeen { together: FacesTogether; endings: GroupMoment[] }
type Lit = (clip: string, from: number, to: number) => number | undefined;

export const meanOf = (c: LightCurve | undefined, from: number, to: number): number | undefined => {
  const v = c?.values.slice(Math.floor(from * c.hz), Math.max(Math.floor(from * c.hz) + 1, Math.ceil(to * c.hz))) ?? [];
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined;
};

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

/** Which shots are the burst: from the one marked so to the next part, short ones only. */
function burstShots(plan: ShotPlan): number[] {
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
export function endingNotes(laid: Laid, groups: GroupsSeen | undefined, fps: number): string[] {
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
  return out;
}
