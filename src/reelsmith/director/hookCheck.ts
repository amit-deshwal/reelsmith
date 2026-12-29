// RS-1289: the hook's words, scored on five tests (from viral-video-edit-skills' `hooks-and-text.md`, a review of 158
// hooks): read in one glance, sounds like something a person would text (not a poster's aphorism), someone specific feels
// addressed, it leaves a question the reel answers, and it has one tension word or a specific number. Under 4 the
// treatment check asks for a rewrite, and the build refuses a plan once whose hook scores under 4 (the plan may shorten it). Code only: no model turn, and the agent fixes it while it writes the plan.

import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { PlanViolation } from './validatePlan';

export const HOOK_TESTS = ['glance', 'texted', 'addressed', 'question', 'tension'] as const;
export type HookTest = (typeof HOOK_TESTS)[number];

export interface HookScore { score: number; passed: HookTest[]; missed: HookTest[] }

const tokens = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{N}':,.]+/u).map((w) => w.replace(/^[,.:']+|[,.:']+$/g, '')).filter(Boolean);

// poster words: the line could sit on any reel (Kino's bar: "collecting memories" says nothing about this trip)
const ABSTRACT = new Set(['life', 'journey', 'journeys', 'memories', 'memory', 'soul', 'souls', 'adventure', 'adventures', 'wanderlust', 'moments', 'beauty', 'happiness', 'dreams', 'dream', 'freedom', 'paradise', 'magic', 'magical', 'escape', 'vibes', 'serenity', 'bliss', 'peace', 'nature', 'wonder', 'heaven', 'eternity', 'destiny', 'cherish', 'unforgettable', 'wanderer', 'explore', 'stories']);
const APHORISM = /^(not all|life is|the best (things|views|memories)|where (the )?\w+ meets?|collect(ing)? |good times|happiness is|take only|live (life|your)|lost in|chasing |find(ing)? (yourself|peace))/i;
const ADDRESS = new Set(['you', 'your', "you're", 'youre', 'u', 'ur', 'yall', "y'all", 'bro', 'bhai', 'yaar', 'dost', 'guys', 'gang', 'squad', 'boys', 'girls', 'friends', 'mom', 'mum', 'dad', 'mummy', 'papa', 'trekkers', 'travellers', 'travelers', 'beginners', 'anyone', 'everyone', 'pov']);
const OPEN = new Set(['said', 'says', 'told', 'promised', 'lied', 'thought', 'expected', 'supposed', 'but', 'until', 'then', 'turns', 'instead', 'almost', 'nearly', 'why', 'how', 'what', 'who', 'guess', 'wait', 'pov', 'nobody', 'before', 'after', 'this', 'here', 'bola', 'kaha', 'socha']);
const TENSION = new Set(['easy', 'easiest', 'hard', 'hardest', 'toughest', 'tough', 'worst', 'never', 'nobody', 'almost', 'nearly', 'lied', 'wrong', 'mistake', 'lost', 'secret', 'last', 'only', 'scared', 'regret', 'broke', 'stop', 'quit', 'crazy', 'insane', 'ruined', 'actually', 'dare', 'banned', 'warning', "don't", 'dont', "can't", 'cant', "didn't", 'didnt', 'shouldnt', "shouldn't", 'gave', 'zero', 'no', 'too', 'strangers', 'sorry', 'cheapest', 'free', 'hidden', 'skip']);
const NUMBER_WORDS = new Set(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'twenty', 'hundred', 'thousand', 'lakh', 'crore']);
const CLOCK = /\b\d{1,2}[:.]\d{2}\s*(am|pm)?\b|\b\d{1,2}\s*(am|pm)\b/i;

/** Words capitalised in the story or brand (places, people, the club): a hook that names one speaks to someone. */
const namesIn = (text: string) => new Set([...text.matchAll(/(?:^|[^.!?]\s)([A-Z][\p{L}']{2,})/gu)].map((m) => m[1]!.toLowerCase().replace(/'s$/, '')));

/** Scores a hook line on the five tests; undefined for a line it cannot judge (no Latin letters, e.g. Devanagari). */
export function scoreHook(line: string, context = ''): HookScore | undefined {
  const text = line.trim();
  if (!/[a-z]/i.test(text)) return undefined;
  const ws = tokens(text);
  if (!ws.length) return undefined;
  const bare = ws.map((w) => w.replace(/[:,.]/g, '').replace(/'s$/, ''));
  const names = namesIn(context);
  const hasNumber = /\d/.test(text) || bare.some((w) => NUMBER_WORDS.has(w));
  // one shouted word in a lower-case line ("then you get THIS view") is the tension the voice puts on it
  const shout = /[a-z]/.test(text) && /\b[A-Z]{3,}\b/.test(text);
  const pass: Record<HookTest, boolean> = {
    glance: ws.length <= 6 && text.length <= 34,
    texted: !APHORISM.test(text) && !bare.some((w) => ABSTRACT.has(w)),
    addressed: bare.some((w) => ADDRESS.has(w) || names.has(w)),
    question: /[?…]|\.\.\.|:\s*$/.test(text) || CLOCK.test(text) || bare.some((w) => OPEN.has(w)) || /\w[.:]\s+\w/.test(text),
    tension: hasNumber || shout || bare.some((w) => TENSION.has(w)),
  };
  const passed = HOOK_TESTS.filter((k) => pass[k]);
  return { score: passed.length, passed, missed: HOOK_TESTS.filter((k) => !pass[k]) };
}

/** RS-1301: a poster's line, not a friend's: an aphorism, or two or more abstract words (one alone can be a place's name or a joke). */
export const posterLine = (line: string): boolean => APHORISM.test(line.trim()) || new Set(tokens(line).filter((w) => ABSTRACT.has(w))).size >= 2;

const HOW: Record<HookTest, string> = {
  glance: '6 words at most, read in one glance',
  texted: 'words a friend would text, not a poster (no "memories", "journey", "adventure", "life is")',
  addressed: 'speak to someone: "you", "bro", the gang, or a place or name from their story',
  question: 'leave a question the reel answers: a contrast ("bro said easy hike"), a promise ("then you get THIS view"), a filmed time, a "?", or one of: said, told, promised, thought, supposed, but, until, then, why, how, what, wait, nobody, before, after, this',
  tension: 'one tension word (hardest, never, almost, lied, only, no, wrong, lost, crazy, hidden, skip, stop, don\'t, can\'t) or a specific number they gave',
};

/**
 * The treatment finding for a hook under 4 of 5, or undefined. The kicker is read with the line: "4:24 am" over "WE NEVER
 * SLEPT." is the filmed time this check asks for, and two of the three runs of 2026-12-22 were refused for not having one
 * (the treatment's line held it; the plan moved it to the kicker). Whether it reads in a glance is the line's own.
 */
export function hookFinding(line: string | undefined, context: string, kicker?: string): { issue: string; fix: string } | undefined {
  const own = line ? scoreHook(line, context) : undefined;
  const both = own && kicker?.trim() ? scoreHook(`${kicker} ${line}`, context) : undefined;
  const passed = both ? HOOK_TESTS.filter((k) => own!.passed.includes(k) || (k !== 'glance' && k !== 'texted' && both.passed.includes(k))) : own?.passed ?? [];
  const s = own && { score: passed.length, missed: HOOK_TESTS.filter((k) => !passed.includes(k)) };
  if (!s || s.score >= 4) return undefined;
  return {
    issue: `the hook "${line!.trim()}" scores ${s.score}/5 (misses: ${s.missed.join(', ')})`,
    fix: `rewrite it in the plan: ${s.missed.map((k) => HOW[k]).join('; ')}. Never bait (tag a friend, comment below)`,
  };
}

// Meta demotes engagement bait (asking for tags, comments, likes, votes or shares in so many words)
export const BAIT = /\b(tag (a|your|someone|that)\b|comment (below|if|yes|['"]?\w+['"]? (below|for))|drop a comment|like if|like this if|vote (for|with)|share (this )?with \d|type ['"]?\w+['"]? (below|in the comments))/i;

/** Lines of the arc that ask for engagement in so many words. */
export function baitFinding(lines: readonly (string | undefined)[]): { issue: string; fix: string } | undefined {
  const bad = lines.map((l, i) => (l && BAIT.test(l) ? `part ${i} "${l}"` : '')).filter(Boolean);
  if (!bad.length) return undefined;
  return { issue: `engagement bait (Instagram demotes it): ${bad.join(', ')}`, fix: 'ask for something real instead: "dates in bio", "WhatsApp link in bio", or end on the payoff with no ask' };
}

/** How long section 0 may run for a second line to still count as the hook (the second-line drop). */
export const HOOK_LINE2_BY_SEC = 1.5;

/** The words on screen in the hook: section 0's line, a second line dropped by 1.5 s, and overlays from section 0. */
export function hookWords(plan: ReelPlan, firstSectionSec: number): string {
  const lines = [plan.sections[0]?.text];
  if (plan.sections.length > 1 && firstSectionSec <= HOOK_LINE2_BY_SEC) lines.push(plan.sections[1]!.text);
  for (const o of plan.overlays ?? []) if (o.from === 0) lines.push(o.text);
  return lines.filter((l): l is string => !!l?.trim()).map((l) => l.replace(/\*/g, '').replace(/\//g, ' ').replace(/\s+/g, ' ').trim()).join(' ');
}

/**
 * The plan rules 'hook-words' (the hook scored again: the real Goa run's treatment hook "GOA. THE BOYS. NO PLAN." passed
 * and the plan shortened it to "GOA WITH THE BOYS", 3 of 5, after a words-per-second finding) and 'bait'.
 */
export function planHookViolations(plan: ReelPlan, firstSectionSec: number, input: { hookContext?: string; quoteUser?: boolean; /** section 0's small line as the agent wrote it */ kicker?: string }): PlanViolation[] {
  const out: PlanViolation[] = [];
  if (!plan.shotList && !input.quoteUser && input.hookContext !== undefined && plan.sections.length) {
    const words = hookWords(plan, firstSectionSec);
    const f = words ? hookFinding(words, input.hookContext, input.kicker) : undefined;
    if (f) out.push({ rule: 'hook-words', sections: [0], issue: f.issue, fix: `${f.fix}. Out of time for more words: give section 0 more beats, or drop a second line at 0.8-1.3 s (a 2-beat section 0 with line 1, line 2 on section 1)` });
  }
  // the hook shown whole opens on a small picture between blurred bands: in the Ghoradeshwar run of 2026-12-09 a
  // landscape push-up clip read as "tiny, distant, inside blurry grey bars" and stopped no one (stopScroll 2/5)
  // (a clip too small to fill the frame is not refused: the build crops it to fill in section 0, rsFit 'fill')
  if (!plan.shotList && plan.sections[0]?.fit === 'whole') out.push({ rule: 'hook-fit', sections: [0], issue: 'section 0 is fit "whole": the reel opens on a small picture between blurred bands, the weakest first frame a scroller can see', fix: 'drop fit "whole" from section 0: the hook fills the frame (a landscape clip is cropped to its subject), and keep fit "whole" for a later section' });
  const lines = [...plan.sections.map((s, k) => ({ text: s.text, k })), ...(plan.overlays ?? []).map((o) => ({ text: o.text, k: o.from }))];
  const bad = lines.filter((l) => l.text && BAIT.test(l.text.replace(/[*/]/g, ' ')));
  if (bad.length) out.push({ rule: 'bait', sections: [...new Set(bad.map((l) => l.k))].sort((a, b) => a - b), issue: `engagement bait (Instagram demotes it): ${bad.slice(0, 3).map((l) => `"${l.text}" (section ${l.k})`).join(', ')}`, fix: 'ask for something real instead ("dates in bio", "WhatsApp link in bio"), or end on the payoff with no ask' });
  return out;
}
