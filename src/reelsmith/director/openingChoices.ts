// What this reel can open on, settled once. Four rules judge the first picture (ends: not an empty view; hook-behind: not
// people's backs; hook-posed: not a posed photo when a clip shows people doing something; crop: not a landscape group cut
// to a third), and each named openers the next one refused: on the Ghoradeshwar trek every replayed run went view -> #14
// (backs) -> a group photo (posed) -> #14 again, 2 refused builds and a hook that still broke a rule (agent eval,
// 2026-12-29). Here the candidates pass all four, the visual model's look included; stage 1 names them, the refusals name
// the same ones, and the first build puts one first instead of refusing.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { planEndsViolations } from './endsCheck';
import { openingLuma, type HookClip } from './hookRepair';
import { openerMoments } from './openers';
import { sidewaysShare } from '../assembler/uprightStretch';
import { atOf } from './planMoments';
import { DOING, posedViolations } from './posedHook';
import { liveliestStart } from './stillShots';
import type { PlanViolation } from './validatePlan';

export interface OpeningClip extends HookClip { group?: boolean }
export type Look = (n: number, atSec: number) => Promise<boolean | undefined>;
export interface OpeningChoices {
  /** refs that may open the reel, best first */
  refs: string[];
  /** clips of people doing something whose lively moment shows their backs */
  backs: number[];
  /** the refs are photos: no clip opens better */
  photos: boolean;
}
const SHOT_SEC = 1.5;
const LIT = 0.35;
/** The visual model looks at this many clips at most (a second or so each, and the build asks for the same ones again). */
const LOOKS = 4;

const cropped = (c: OpeningClip) => c.shape === 'landscape' && !!c.people && (c.doing ?? 0) < DOING;
const lively = (c: OpeningClip) => Math.round((liveliestStart(c.features?.motionCurve, c.seconds, Math.min(SHOT_SEC, c.seconds))?.at ?? 0) * 100) / 100;

export async function openingChoices(clips: readonly OpeningClip[], fps: number, look: Look): Promise<OpeningChoices> {
  const reacting = openerMoments(clips, fps).map((o) => `#${o.n}@${o.at}`);
  const acting = clips.filter((c) => c.kind === 'video' && c.someone && !c.view && !c.soft && !cropped(c) && (c.doing ?? 0) >= DOING).sort((a, b) => b.doing! - a.doing!).slice(0, LOOKS);
  const backs: number[] = [], good: string[] = [];
  for (const c of acting) {
    const at = lively(c);
    if (sidewaysShare(c.sideways, at, at + SHOT_SEC) > 0) continue;
    if (await look(c.n, at)) { backs.push(c.n); continue; }
    if ((openingLuma(c, at, fps) ?? 1) >= LIT && !reacting.some((r) => r.startsWith(`#${c.n}@`))) good.push(`#${c.n}@${at}`);
  }
  const refs = [...reacting, ...good];
  if (refs.length) return { refs, backs, photos: false };
  const photos = clips.filter((c) => c.kind === 'image' && c.someone && !c.soft && !cropped(c)).sort((a, b) => Number(!!b.group) - Number(!!a.group) || a.n - b.n).map((c) => `#${c.n}`);
  return { refs: photos, backs, photos: photos.length > 0 };
}

/** The openers for a refusal or a finding: "#24@19.4, #14@3". */
export const choicesText = (c: OpeningChoices | undefined): string | undefined => (c?.refs.length ? c.refs.slice(0, 4).join(', ') : undefined);

/** Stage 1's line, when no face reacts in the footage (that line is openers.ts's own). */
export function choicesNote(c: OpeningChoices | undefined): string | undefined {
  const refs = choicesText(c);
  if (!refs) return undefined;
  const backs = c!.backs.length ? `; ${c!.backs.map((n) => `#${n}`).join(', ')} shows people from behind: never first, good right after` : '';
  return c!.photos ? `${refs} (photos): no clip here shows people doing something from the front, so a photo of the people is the strongest first picture${backs}` : `${refs}: people doing something, facing the camera, lit${backs}`;
}

/** Moves that play their clips one after another: the first clip named is the first picture. */
const IN_TURN = new Set(['cut', 'flash-cuts', 'zoom-punch', 'match-cut', 'break-in']);
const OPENING = new Set(['ends', 'hook-behind', 'hook-posed', 'crop']);

export interface MendInput {
  clips: readonly OpeningClip[]; clipNumber: (ref: string) => number | undefined; choices: OpeningChoices | undefined;
  story?: string; tone?: string; mustUse?: readonly string[]; useAll?: boolean; repaired?: string[];
}

/**
 * A first picture one of the four rules refuses: the hook opens on a choice instead (one it already has, else the best of
 * the footage in place of its last shot), said in the build's notes. Where the hook is one shot, the refusal stays and
 * names the choices.
 */
export function mendOpening(violations: readonly PlanViolation[], plan: ReelPlan, input: MendInput): PlanViolation[] {
  const choices = input.choices, hook = plan.sections[0];
  const mine = violations.filter((v) => OPENING.has(v.rule) && v.sections?.includes(0));
  if (!mine.length || !choices?.refs.length || !hook?.clips?.length || plan.shotList) return [...violations];
  const num = input.clipNumber, first = hook.clips[0]!;
  const opens = mine.some((v) => v.rule !== 'ends' || /^the first picture/.test(v.issue));
  if (!opens) return [...violations];
  const named = choicesText(choices)!;
  const told = violations.map((v) => (v.rule === 'hook-behind' ? { ...v, fix: `open on ${named} and let this shot come right after it` } : v));
  if (!input.repaired || plan.keep?.[0] || !IN_TURN.has(hook.move) || hook.clips.length < 2) return told;

  const byN = new Map(input.clips.map((c) => [c.n, c]));
  const near = (a: string, b: string) => num(a) === num(b) && (byN.get(num(a)!)?.kind === 'image' || Math.abs((atOf(a) ?? 0) - (atOf(b) ?? 0)) < 1);
  // a landscape group in a tall hook loses its heads wherever it sits, so it leaves; the others only move back
  const out = mine.some((v) => v.rule === 'crop') ? hook.clips.filter((r) => { const c = byN.get(num(r) ?? -1); return !!c && cropped(c); }) : [];
  const rest = hook.clips.filter((r) => !out.includes(r));
  const later = plan.sections.slice(1).flatMap((s) => s.clips ?? []);
  const needed = (r: string) => !later.some((x) => num(x) === num(r)) && (!!input.useAll || (input.mustUse ?? []).some((m) => num(m) === num(r)));
  if (out.some(needed)) return told;
  const badFirst = mine.some((v) => v.rule !== 'crop') || out.includes(first);
  const own = badFirst ? rest.find((r) => choices.refs.some((c) => near(c, r))) : rest[0];
  const fresh = choices.refs.filter((c) => !hook.clips!.some((r) => near(c, r)));
  const unused = fresh.filter((c) => !later.some((r) => near(c, r)));
  const lead = own ?? unused[0] ?? fresh[0];
  if (!lead) return told;
  const clips = [lead, ...rest.filter((r) => r !== lead)];
  // the hook keeps its number of shots: what left is filled from the choices, what came in replaces the last one free
  for (const c of unused) if (clips.length < hook.clips.length && c !== lead) clips.push(c);
  if (clips.length > hook.clips.length) {
    const drop = clips.map((_, i) => i).reverse().find((i) => i > 0 && !needed(clips[i]!));
    if (drop === undefined) return told;
    clips.splice(drop, 1);
  }
  const was = [...hook.clips];
  hook.clips = clips;
  hook.order = 'as-listed';
  input.repaired.push(`[hook] the hook opened on ${first} (${mine.map((v) => v.issue.replace(/ \(#.*$/, '').split(':')[0]).join('; ')}); it now opens on ${lead}: ${was.join(', ')} -> ${clips.join(', ')}`);
  const again = { clipNumber: num, clips: input.clips, backs: choices.backs, openers: named, ...(input.story ? { story: input.story } : {}), ...(input.tone ? { tone: input.tone } : {}) };
  const stillCropped = out.length ? violations.filter((v) => v.rule === 'crop').flatMap((v) => { const ks = v.sections!.filter((k) => k !== 0); return ks.length ? [{ ...v, sections: ks }] : []; }) : violations.filter((v) => v.rule === 'crop');
  return [...violations.filter((v) => !OPENING.has(v.rule)), ...stillCropped, ...planEndsViolations(plan, again), ...posedViolations(plan, again)]
    .filter((v, i, all) => all.findIndex((x) => x.rule === v.rule) === i);
}
