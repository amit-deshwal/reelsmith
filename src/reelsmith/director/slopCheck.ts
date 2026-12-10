// RS-1301 (from Cardboard's "Deslop" skill, 2026-12-10): what makes a reel look machine-made. Two things the other rules
// miss: poster lines after the hook (hookCheck.ts scores only the hook), and effects piled on most of the reel. Too many
// text styles and transitions are the treatment's and the critique's findings already. Code only: no model turn.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { quotedPhrases } from './copyLines';
import { posterLine } from './hookCheck';
import type { PlanViolation } from './validatePlan';

/** Stock phrases that could close any reel. */
const STOCK = /\b(making memories|memories (?:made|for life|that last)|unforgettable (?:memories|moments|journey)|adventure awaits|good vibes only|views for days|living (?:my|our) best li(?:fe|ves)|not all who wander|the journey (?:begins|continues|of a lifetime)|until next time|take me back|find your (?:peace|soul|escape)|escape the ordinary|where (?:dreams|magic)|pure (?:bliss|magic)|every (?:moment|step) (?:counts|matters)|it'?s not just an? .{1,24}, it'?s)/i;

const norm = (s: string) => s.toLowerCase().replace(/[*/]/g, ' ').replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();

export const slopLine = (line: string): boolean => { const t = line.replace(/[*/]/g, ' ').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim(); return STOCK.test(t) || posterLine(t); };

/** Sections with at least this many effects are piled up... */
const PILED = 2;
/** ...and a reel of at least this many sections with more than half of them piled up is. */
const MIN_SECTIONS = 4;

export function slopViolations(plan: ReelPlan, input: { story?: string; quoteUser?: boolean }): PlanViolation[] {
  if (plan.shotList) return [];
  const issues: string[] = [];
  const fixes: string[] = [];
  const ks = new Set<number>();
  if (!input.quoteUser) {
    const theirs = quotedPhrases(input.story ?? '').map(norm);
    const lines = [...plan.sections.flatMap((s, k) => (k > 0 && s.text ? [{ text: s.text, k }] : [])), ...(plan.overlays ?? []).filter((o) => o.from > 0).map((o) => ({ text: o.text, k: o.from }))];
    const bad = lines.filter((l) => slopLine(l.text) && !theirs.includes(norm(l.text)));
    if (bad.length) {
      bad.forEach((l) => ks.add(l.k));
      issues.push(`lines that could sit on any reel: ${bad.slice(0, 3).map((l) => `"${l.text.slice(0, 40)}" (section ${l.k})`).join(', ')}`);
      fixes.push('say what happened in that shot, in words a friend would text, or leave the line out');
    }
  }
  const piled = plan.sections.flatMap((s, k) => ((s.effects ?? []).length >= PILED ? [k] : []));
  if (plan.sections.length >= MIN_SECTIONS && piled.length > plan.sections.length / 2) {
    piled.forEach((k) => ks.add(k));
    issues.push(`${piled.length} of ${plan.sections.length} sections carry two or more effects: nothing stands out and it looks machine-made`);
    fixes.push('keep the effects on the hook and the drop, and let the footage play clean elsewhere');
  }
  return issues.length ? [{ rule: 'slop', sections: [...ks].sort((a, b) => a - b), issue: issues.join('; '), fix: fixes.join('; ') }] : [];
}
