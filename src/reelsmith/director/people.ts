// RS-1282: who is in each shot, for the director. The server groups the clips' faces into people (shared/reelsmith/
// facePeople.ts); here they become words the agent plans from ("with Rohan (close), P2 (small)"), a preference when
// the build casts open sections (the plan's `people`), and the review's check that everyone the plan wanted is seen.
import type { PlanPeople } from '../../../shared/reelsmith/directorPlan';
import { personLabel, sizeWord, type ClipPerson, type FacesTogether } from '../../../shared/reelsmith/facePeople';
import type { ReviewFinding } from './review';
import type { AssemblyClip } from '../assembler/types';

/** What the build and the shot log need of the people: who they are and where each shows. */
export interface PeopleOf {
  people: Array<{ id: string; name?: string; clips: number; seen: number }>;
  /** by assetId */
  byClip: Record<string, ClipPerson[]>;
  /** RS-1319: by assetId, the seconds filmed with the phone turned */
  sideways?: Record<string, Array<[number, number]>>;
  /** RS-1328: by assetId, how many faces are in the picture at each look */
  together?: FacesTogether;
}

/** The shot log's words for one clip's people: "with Rohan (close, most of it), P2 (small)". */
export function clipPeopleText(list: readonly ClipPerson[] | undefined, people: PeopleOf['people']): string {
  if (!list?.length) return '';
  const name = (id: string) => personLabel(people.find((p) => p.id === id) ?? { id });
  const one = (c: ClipPerson) => {
    const bits = [sizeWord(c.size), c.share >= 0.6 ? 'most of it' : c.share < 0.2 ? `${c.spans[0]![0].toFixed(0)}-${c.spans.at(-1)![1].toFixed(0)} s` : ''].filter(Boolean);
    return `${name(c.id)} (${bits.join(', ')})`;
  };
  return `with ${list.slice(0, 4).map(one).join(', ')}`;
}

/** Stage 1's list of the people: "P1 Rohan: 3 clips (#16 #17 #19); P2: 2 clips (#16 #17)". */
export function peopleSummary(of: PeopleOf, number: (assetId: string) => number): string {
  return of.people.map((p) => {
    const clips = Object.entries(of.byClip).filter(([, l]) => l.some((c) => c.id === p.id)).map(([id]) => number(id)).filter((n) => n > 0).sort((a, b) => a - b);
    return `${p.id}${p.name ? ` ${p.name}` : ''}: ${clips.length} clip${clips.length === 1 ? '' : 's'} (${clips.map((n) => `#${n}`).join(' ')})`;
  }).join('; ');
}

/** A person by id (P2) or by the name the user gave (any case). */
export function resolvePerson(ref: string, people: ReadonlyArray<{ id: string; name?: string }>): string | undefined {
  const r = ref.trim().toLowerCase();
  return people.find((p) => p.id.toLowerCase() === r || p.name?.toLowerCase() === r)?.id;
}

/** The person ids the plan wants more of (hero first), and whether everyone should be seen. */
export function wanted(plan: PlanPeople | undefined, people: ReadonlyArray<{ id: string; name?: string }>): { everyone: boolean; favour: string[] } {
  if (!plan) return { everyone: false, favour: [] };
  const favour = [...(plan.hero ? [plan.hero] : []), ...(plan.more ?? [])].map((r) => resolvePerson(r, people)).filter((x): x is string => !!x);
  return { everyone: plan.everyone === true, favour: [...new Set(favour)] };
}

/**
 * The casting preference of a clip (higher first): with `everyone`, a clip showing someone not cast yet; then a clip
 * with a favoured person. `shown` are the people of the clips cast so far.
 */
export function peopleCastScore(clipPeople: readonly string[] | undefined, want: { everyone: boolean; favour: string[] }, shown: ReadonlySet<string>): number {
  if (!clipPeople?.length) return 0;
  let s = 0;
  if (want.everyone && clipPeople.some((p) => !shown.has(p))) s += 2;
  if (want.favour.some((p) => clipPeople.includes(p))) s += 1;
  return s;
}

/**
 * The build's casting by the plan's people. Each round (one clip to pick) knows who is on screen so far: the shots
 * placed (their source frames against where each person shows) and the clips this section already cast for someone.
 * `unseen` ranks first: with `everyone`, a friend not on screen yet comes before a fresh clip (their only clips may be
 * used already, at another moment; each friend asks for this once). `who` ranks after the clip's uses; `start` starts a
 * clip cast for a person where they show (its best moment may be before they walk in).
 */
export function peopleCasting(
  plan: PlanPeople | undefined, clips: readonly AssemblyClip[], people: ReadonlyArray<{ id: string; name?: string }>,
  placed: () => ReadonlyArray<{ assetId: string; inFrame: number; frames: number }>, fps: number,
) {
  const want = wanted(plan, people);
  const active = want.everyone || want.favour.length > 0;
  const at = new Map(clips.map((c) => [c.baseAssetId ?? c.assetId, c.peopleAt]));
  const shownBy = (cast: readonly AssemblyClip[]) => {
    const seen = new Set<string>();
    if (!active) return seen;
    for (const m of placed()) {
      const a = m.inFrame / fps, b = (m.inFrame + m.frames) / fps;
      for (const [p, spans] of Object.entries(at.get(m.assetId) ?? {})) if (spans.some(([x, y]) => x < b && y > a)) seen.add(p);
    }
    for (const c of cast) if (c.castFor) seen.add(c.castFor);
    return seen;
  };
  return {
    round(cast: readonly AssemblyClip[]) {
      const shown = shownBy(cast);
      const who = (c: AssemblyClip) => peopleCastScore(c.people, want, shown);
      const unseen = (c: AssemblyClip) => Number(want.everyone && c.kind === 'video' && !!c.people?.some((p) => !shown.has(p)));
      const start = (c: AssemblyClip): AssemblyClip => {
        if (!active || c.kind !== 'video' || c.pinnedStartFrame !== undefined || who(c) <= 0) return c;
        const person = (want.everyone ? c.people?.find((p) => !shown.has(p)) : undefined) ?? want.favour.find((p) => c.people?.includes(p));
        const span = person ? [...(c.peopleAt?.[person] ?? [])].sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))[0] : undefined;
        return span ? { ...c, pinnedStartFrame: Math.min(Math.round(span[0] * fps), Math.max(0, c.durationInFrames - 1)), castFor: person } : c;
      };
      return { unseen, who, start };
    },
  };
}

/** Seconds each person is on screen in the built reel, from the shots used (source frames) and where they show. */
export function screenSeconds(used: ReadonlyArray<{ assetId: string; inFrame: number; frames: number }>, byClip: PeopleOf['byClip'], fps: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const u of used) {
    const list = byClip[u.assetId.split('#')[0]!] ?? [];
    const a = u.inFrame / fps, b = (u.inFrame + u.frames) / fps;
    for (const c of list) {
      const s = c.spans.reduce((n, [x, y]) => n + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0);
      if (s > 0) out.set(c.id, (out.get(c.id) ?? 0) + s);
    }
  }
  return out;
}

/**
 * The review: someone the plan wanted who is never on screen (with `everyone`, or anyone the user named), a hero who
 * is not the person seen most, and where to find them ("#17 from 3 s").
 */
export function peopleFindings(r: {
  plan: PlanPeople | undefined; of: PeopleOf; used: ReadonlyArray<{ assetId: string; inFrame: number; frames: number }>; fps: number;
  label: (assetId: string) => string;
}): ReviewFinding[] {
  const { of } = r;
  if (!of.people.length) return [];
  const secs = screenSeconds(r.used, of.byClip, r.fps);
  const want = wanted(r.plan, of.people);
  const out: ReviewFinding[] = [];
  const where = (id: string) => {
    const best = Object.entries(of.byClip).flatMap(([asset, l]) => l.filter((c) => c.id === id).map((c) => ({ asset, c })))
      .sort((x, y) => y.c.share * (0.5 + y.c.size) - x.c.share * (0.5 + x.c.size))[0];
    return best ? `${r.label(best.asset)}@${best.c.spans[0]![0].toFixed(1)}` : undefined;
  };
  const name = (id: string) => personLabel(of.people.find((p) => p.id === id) ?? { id });
  const missing = of.people.filter((p) => !(secs.get(p.id) ?? 0) && (want.everyone || p.name || want.favour.includes(p.id)));
  for (const p of missing.slice(0, 4)) {
    const at = where(p.id);
    out.push({ issue: `${name(p.id)} is never on screen`, fix: at ? `cast ${at} (they show there) in a section` : `cast a clip they are in` });
  }
  const hero = r.plan?.hero ? resolvePerson(r.plan.hero, of.people) : undefined;
  if (r.plan?.hero && !hero) out.push({ issue: `people.hero "${r.plan.hero}" is not one of the people found (${of.people.map((p) => personLabel(p)).join(', ')})`, fix: 'name a person from the shot log' });
  if (hero && (secs.get(hero) ?? 0) > 0) {
    const top = [...secs.entries()].sort((a, b) => b[1] - a[1])[0]!;
    if (top[0] !== hero) out.push({ issue: `the hero ${name(hero)} is on screen ${(secs.get(hero) ?? 0).toFixed(1)} s, less than ${name(top[0])} (${top[1].toFixed(1)} s)`, fix: `cast more of ${where(hero) ?? 'their clips'} or fewer shots of ${name(top[0])}` });
  }
  return out;
}
