// RS-1275: reels_remember, and the user's taste rules for the director's stages. The rules live in the profile
// (server/reelsmith/tasteStore.ts), so a correction in one project reaches the next project's plan and critique.
import type { AgentContext } from '../../agent/context';
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { parseTasteInput, tasteBreaks, tasteLine, tasteText, type TasteRule } from '../../../shared/reelsmith/taste';
import { directorSession, updateDirectorSession } from '../director/directorSession';
import { projectId, type ReelsDeps } from './reelsTools';

/** Read the profile's rules into the director session (stage 1, and a critique after a reload); [] when unavailable. */
export async function loadTaste(ctx: AgentContext, deps: ReelsDeps): Promise<TasteRule[]> {
  const r = await deps.api.taste?.({ op: 'list' }).catch(() => null);
  const rules = r && !('error' in r) ? r.rules : directorSession(projectId(ctx))?.taste ?? [];
  updateDirectorSession(projectId(ctx), { taste: rules });
  return rules;
}

/** What stage 1 says about them: the rules, newest first (capped), and how to use them. */
export function tasteForStage1(rules: readonly TasteRule[]): Record<string, unknown> {
  if (!rules.length) return {};
  return {
    yourRules: tasteText(rules),
    yourRulesNote: 'The user\'s own rules from their earlier reels: follow every one in the treatment and the plan, unless this brief asks otherwise.',
  };
}

/** Every catalogue id a plan uses: moves, text styles, transitions, effects, looks and graphics. */
export function planIds(plan: Pick<ReelPlan, 'sections'> & Partial<Pick<ReelPlan, 'look' | 'graphics' | 'overlays'>>): string[] {
  const ids = new Set<string>();
  const add = (x: unknown) => { if (typeof x === 'string' && x) ids.add(x); };
  add(plan.look);
  for (const s of plan.sections) {
    add(s.move); add(s.textStyle); add(s.transition); add((s as { look?: string }).look);
    for (const e of (s as { effects?: Array<{ id?: string }> }).effects ?? []) add(e.id);
  }
  for (const g of plan.graphics ?? []) add((g as { graphic?: string }).graphic);
  for (const o of plan.overlays ?? []) add((o as { style?: string }).style);
  return [...ids];
}

/** The critique's view of the rules: the checklist lines, and the ones the built plan names and seems to break. */
export function tasteForCritique(rules: readonly TasteRule[], plan: Parameters<typeof planIds>[0]): { lines: string[]; breaks: string[] } {
  return {
    lines: tasteText(rules),
    breaks: tasteBreaks(rules, planIds(plan)).map((b) => `the reel uses ${b.id} and the user said "${b.rule.rule}"${b.rule.reason ? ` (${b.rule.reason})` : ''}: check each place it is used, and take it out where the rule reaches`),
  };
}

/** reels_remember: keep a rule the user just stated (a correction or praise), for every reel after this one. */
export async function rememberTool(args: Record<string, unknown>, ctx: AgentContext, deps: ReelsDeps): Promise<unknown> {
  if (!deps.api.taste) return { error: 'remembering is not available here' };
  const story = directorSession(projectId(ctx))?.treatment?.story;
  const reel = typeof args.reel === 'string' && args.reel.trim() ? args.reel : story ? story.replace(/\s+/g, ' ').trim().slice(0, 40) : undefined;
  const input = parseTasteInput({ ...args, ...(reel ? { reel } : {}) });
  if ('error' in input) return { error: input.error };
  const r = await deps.api.taste({ op: 'remember', ...input });
  if ('error' in r) return { error: r.error };
  updateDirectorSession(projectId(ctx), { taste: r.rules });
  const saved = r.rules[r.rules.length - 1]!;
  return {
    ok: true,
    saved: tasteLine(saved),
    ...(r.replaced ? { replaced: tasteLine(r.replaced) } : {}),
    ...(r.dropped?.length ? { dropped: r.dropped.map(tasteLine) } : {}),
    rules: r.rules.length,
    next: 'Saved for every reel after this one (the user can edit or delete it in the Director box). Carry on with what they asked; mention it in one short clause at most.',
  };
}
