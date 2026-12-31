// What a friend would say about a shot plan's words: too quick to read, a weak hook, copied from the brief, or a line that
// could sit on any reel. The sections path refuses plans for these; here they are notes, never a refusal.
import type { ShotPlan, WordLayer } from '../../../shared/reelsmith/shotPlan';
import { copiedRun, quotedPhrases } from '../director/copyLines';
import { BAIT, hookFinding } from '../director/hookCheck';
import { readingFinding } from '../director/review';
import { slopLine } from '../director/slopCheck';

const plain = (w: Pick<WordLayer, 'text' | 'parts'>) => w.text.replace(/\|/g, w.parts === 'swap' ? ' ' : '').replace(/\s+/g, ' ').trim();
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const count = (t: string) => t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** Lines on screen too briefly. One or two words are a hit, not a line to read. */
export function readingNotes(words: ReadonlyArray<{ words: WordLayer; start: number; end: number }>, fps: number): string[] {
  return words.flatMap((w) => {
    const text = plain(w.words), sub = w.words.sub?.text;
    const slow = count(text) + count(sub ?? '') < 3 ? null : readingFinding(text, sub, (w.end - w.start) / fps);
    return slow ? [slow] : [];
  }).slice(0, 3);
}

export function copyNotes(plan: ShotPlan, story = ''): string[] {
  const theirs = quotedPhrases(story).map(norm), out: string[] = [];
  const lines = [...(plan.words ?? []).slice().sort((a, b) => a.beat - b.beat).flatMap((w) => [plain(w), ...(w.sub ? [w.sub.text] : [])]), ...plan.shots.flatMap((s) => (s.text ? [s.text.text] : []))].filter((l) => l.trim() && !theirs.includes(norm(l)));
  const first = (plan.words ?? []).slice().sort((a, b) => a.beat - b.beat)[0];
  const hook = first && !theirs.includes(norm(plain(first))) ? hookFinding(plain(first), story, first.sub?.text) : undefined;
  if (hook) out.push(`${hook.issue}: ${hook.fix}`);
  const named = (bad: string[]) => bad.slice(0, 3).map((l) => `"${l.slice(0, 40)}"`).join(', ');
  const copied = lines.filter((l) => copiedRun(l, story)), stock = lines.filter(slopLine), bait = lines.filter((l) => BAIT.test(l));
  if (copied.length) out.push(`${named(copied)} repeats the user's brief: write a line of your own on what the shot shows.`);
  if (stock.length) out.push(`${named(stock)} could sit on any reel: say what happened in that shot, in words a friend would text.`);
  if (bait.length) out.push(`${named(bait)} is engagement bait (Instagram demotes it): end on the payoff instead.`);
  return out;
}
