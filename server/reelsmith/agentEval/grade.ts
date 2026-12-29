// How a trial of the agent eval is scored. Two questions, so that loosening a rule cannot buy a better score:
// did the agent's calls go through (every refused or failed call costs the user a model turn), and does the reel it
// built keep the rules of the frozen baseline version, whatever the version under test allows.
export interface ToolCall { tool: string; args: Record<string, unknown>; error?: string; waiting?: boolean; ms: number }
export interface Trial {
  case: string; variant: string; trial: number; calls: ToolCall[];
  /** the baseline's rules the built plan breaks; undefined when nothing was built */
  finalBreaks?: string[];
  turns: number; outputTokens: number; seconds: number; stopped: 'built' | 'finished' | 'timeout' | 'cli-error' | 'limit';
}
export interface Grade { pass: boolean; score: number; refusals: string[][]; toolErrors: string[]; builds: number }

const BUILDS = new Set(['reels_director_build', 'reels_shots_build', 'reels_director_fix']);
/** The rules a refusal names: "[ends] the first picture ..." */
export const rulesIn = (error: string): string[] => [...new Set([...error.matchAll(/\[([a-z][a-z0-9-]*)\] /g)].map((m) => m[1]!))];

/** The error in a tool's answer, as the agent reads it. */
export function errorOf(result: unknown): string | undefined {
  if (!result || typeof result !== 'object') return undefined;
  const r = result as Record<string, unknown>;
  if (typeof r.error === 'string') return r.error;
  if (r.outcome === 'rejected' || r.outcome === 'failed' || r.outcome === 'stale') return String(r.message ?? r.outcome);
  return r.ok === false || r.success === false ? JSON.stringify(r.problems ?? r.message ?? 'not ok').slice(0, 600) : undefined;
}

export function grade(t: Pick<Trial, 'calls' | 'finalBreaks'>): Grade {
  const refusals: string[][] = [], toolErrors: string[] = [];
  for (const c of t.calls) {
    if (!c.error) continue;
    const rules = BUILDS.has(c.tool) ? rulesIn(c.error) : [];
    if (rules.length) refusals.push(rules); else toolErrors.push(`${c.tool}: ${c.error.slice(0, 200)}`);
  }
  const builds = t.calls.filter((c) => BUILDS.has(c.tool) && !c.waiting).length;
  const built = t.finalBreaks !== undefined;
  const pass = built && !refusals.length && !toolErrors.length && !t.finalBreaks!.length;
  const calls = Math.max(0, 1 - 0.3 * (refusals.length + toolErrors.length));
  const reel = built ? Math.max(0, 1 - 0.25 * t.finalBreaks!.length) : 0;
  return { pass, score: built ? Math.round(100 * (0.6 * calls + 0.4 * reel)) : 0, refusals, toolErrors, builds };
}
