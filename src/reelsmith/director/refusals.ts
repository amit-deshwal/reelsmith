// RS-1316: which of a plan's rule breaks still stop the build. Each rule refuses once (RS-1267). Fixing one taste rule
// often broke the next: a trek run paid four refused builds in a row, 75 s, for hook-behind, hook-posed, ends and then
// hook-words. After two refusals the rules of taste go in the build's notes, for the fix round; the brief's own rules
// (its length, its shots, the user's words) still refuse once each.
import type { PlanViolation } from './validatePlan';

const TASTE: ReadonlySet<string> = new Set(['hook', 'hook-behind', 'hook-posed', 'hook-fit', 'hook-words', 'ends', 'group', 'plain', 'crop', 'still']);
export const ENOUGH_REFUSALS = 2;

/**
 * A fix round repairs a reel that was built already: how plain its arc is was settled then. A fix the user asked for in
 * their own words (RS-1273) is their timing: its rule breaks go in the notes, not a refusal (the session that remembered
 * a refusal is rebuilt from the reel on every fix, so each one paid a refused call).
 */
export function refusing<T extends Pick<PlanViolation, 'rule'>>(violations: readonly T[], so: { refusedRules?: readonly string[]; refusals?: number; userFix?: boolean; fixRound?: boolean }): T[] {
  if (so.userFix) return [];
  const enough = (so.refusals ?? 0) >= ENOUGH_REFUSALS;
  return violations.filter((v) => !(so.refusedRules ?? []).includes(v.rule) && !(enough && TASTE.has(v.rule)) && !(so.fixRound && v.rule === 'plain'));
}

/** The rules about what the first and the last picture show. */
const ENDS_RULES: ReadonlySet<string> = new Set(['ends', 'group', 'hook-posed']);

/**
 * RS-1318: a reel built although its first or last picture breaks a rule says so in the review's findings, not only in
 * the notes: a trek reel opened on empty woods, told so on the treatment, in a refusal and in the notes, and its three fix
 * rounds went to text sizes and moves (Ghoradeshwar 2026-12-24, stopScroll 2/5, "the group photo would open better").
 */
export function endsFindings(violations: readonly PlanViolation[], userFix = false): Array<{ section?: number; issue: string; fix: string }> {
  if (userFix) return [];
  return violations.filter((v) => ENDS_RULES.has(v.rule)).map((v) => ({
    ...(v.sections?.length ? { section: v.sections[0]! } : {}),
    issue: `${v.issue} (still so in the built reel)`,
    fix: `${v.fix}. Name this among the defects of the next reels_director_fix, before text sizes and moves`,
  }));
}
