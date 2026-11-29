// RS-1275: the user's taste across reels. Every director run started fresh, so a correction ("too much zoom-blur") or
// praise ("the punch-caps were great") was lost by the next reel. The profile keeps at most TASTE_MAX one-line rules,
// each with its reason, the reel it came from and the date. Rules come only from what the user said (reels_remember),
// never guessed from runs. A rule on the same subject replaces the older one; past the cap the oldest go.
// Pure: the server store (server/reelsmith/tasteStore.ts) and the browser both use it.

export interface TasteRule {
  id: string;
  /** what the rule is about, lowercased: "zoom-blur", "punch-caps", "ending" */
  subject: string;
  /** the rule in one line: "no zoom-blur on climbing shots" */
  rule: string;
  /** why, in the user's terms: "it smears the faces" */
  reason?: string;
  /** the reel it came from */
  reel?: string;
  /** ISO date (yyyy-mm-dd) it was said */
  date: string;
}

/** The route's body (server/reelsmith/tasteStore.ts tasteOp). */
export type TasteRequest =
  | { op: 'list' }
  | { op: 'remember'; subject: string; rule: string; reason?: string; reel?: string }
  | { op: 'edit'; id: string; patch: Partial<Pick<TasteRule, 'subject' | 'rule' | 'reason'>> }
  | { op: 'delete'; id: string };
export interface TasteResponse { rules: TasteRule[]; replaced?: TasteRule; dropped?: TasteRule[] }

export const TASTE_MAX = 25;
/** What stage 1 carries of them (the external agent's result limit is 16k; stage 1 is near it). */
export const TASTE_TEXT_MAX = 1500;
const RULE_MAX = 160;
const FIELD_MAX = 80;

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
export const tasteSubject = (v: unknown) => clean(v, FIELD_MAX).toLowerCase().replace(/[.!?;:]+$/, '');

/** A rule as given (by the agent or the box), cleaned, or the reason it cannot be kept. */
export function parseTasteInput(raw: Record<string, unknown>): { subject: string; rule: string; reason?: string; reel?: string } | { error: string } {
  const rule = clean(raw.rule, RULE_MAX);
  const subject = tasteSubject(raw.subject);
  if (!rule) return { error: 'rule is required: the user\'s preference in one line ("no zoom-blur on climbing shots")' };
  if (!subject) return { error: 'subject is required: what the rule is about in a word or two ("zoom-blur", "ending", "captions")' };
  const reason = clean(raw.reason, RULE_MAX);
  const reel = clean(raw.reel, FIELD_MAX);
  return { subject, rule, ...(reason ? { reason } : {}), ...(reel ? { reel } : {}) };
}

/** Rules read from disk: anything malformed is dropped, newest last, at most TASTE_MAX. */
export function normalizeTaste(raw: unknown): TasteRule[] {
  const list = Array.isArray((raw as { rules?: unknown })?.rules) ? (raw as { rules: unknown[] }).rules : Array.isArray(raw) ? raw : [];
  const out: TasteRule[] = [];
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const p = parseTasteInput(r as Record<string, unknown>);
    const id = clean((r as { id?: unknown }).id, 40);
    const date = clean((r as { date?: unknown }).date, 10);
    if ('error' in p || !id || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    out.push({ id, date, ...p });
  }
  return out.slice(-TASTE_MAX);
}

/** Add a rule: one on the same subject is replaced; past the cap the oldest go. Newest last. */
export function addTasteRule(rules: readonly TasteRule[], input: Omit<TasteRule, 'id' | 'date'>, id: string, date: string): { rules: TasteRule[]; replaced?: TasteRule; dropped: TasteRule[] } {
  const replaced = rules.find((r) => r.subject === input.subject);
  const rest = rules.filter((r) => r.subject !== input.subject);
  const all = [...rest, { id, date, ...input }];
  const dropped = all.slice(0, Math.max(0, all.length - TASTE_MAX));
  return { rules: all.slice(-TASTE_MAX), ...(replaced ? { replaced } : {}), dropped };
}

/** Edit one rule in place (its words, reason or subject); a subject another rule holds takes that rule's place. */
export function editTasteRule(rules: readonly TasteRule[], id: string, patch: Record<string, unknown>): TasteRule[] | { error: string } {
  const old = rules.find((r) => r.id === id);
  if (!old) return { error: `no rule ${id}` };
  const p = parseTasteInput({ subject: old.subject, rule: old.rule, reason: old.reason, reel: old.reel, ...patch });
  if ('error' in p) return p;
  const next: TasteRule = { id, date: old.date, ...p };
  return rules.filter((r) => r.id === id || r.subject !== next.subject).map((r) => (r.id === id ? next : r));
}

export const tasteLine = (r: TasteRule) => `${r.rule}${r.reason ? `: ${r.reason}` : ''} (${r.reel ? `${r.reel}, ` : ''}${r.date})`;

/** The rules as stage 1 reads them, newest first, cut to TASTE_TEXT_MAX characters. */
export function tasteText(rules: readonly TasteRule[], max = TASTE_TEXT_MAX): string[] {
  const out: string[] = [];
  let n = 0;
  for (const r of [...rules].reverse()) {
    const line = tasteLine(r);
    if (n + line.length + 1 > max) break;
    out.push(line);
    n += line.length + 1;
  }
  return out;
}

const NEGATIVE = /\b(no|not|never|don'?t|do not|avoid|less|stop|without|too much|fewer|skip|drop|hate)\b/i;

/**
 * Rules against something this reel uses: a negative rule ("no zoom-blur on climbing shots") naming one of the ids the
 * plan or treatment uses. The rule may be narrower than the id (only on climbing shots): the finding says to check.
 */
export function tasteBreaks(rules: readonly TasteRule[], usedIds: Iterable<string>): Array<{ rule: TasteRule; id: string }> {
  const used = [...new Set(usedIds)].filter((x) => x.length > 2);
  const out: Array<{ rule: TasteRule; id: string }> = [];
  for (const r of rules) {
    const text = `${r.subject} ${r.rule}`.toLowerCase();
    if (!NEGATIVE.test(r.rule)) continue;
    const hit = used.find((id) => new RegExp(`(^|[^a-z0-9-])${id.toLowerCase().replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}s?($|[^a-z0-9-])`).test(text));
    if (hit) out.push({ rule: r, id: hit });
  }
  return out;
}
