// RS-1315: what the director knows that the user did not say. Told only "never invent facts" and "names, places and
// numbers only as they gave them", the agent kept its knowledge to itself: a reel asked to "make people want to go" to
// the Ghoradeshwar caves (2026-12-24) said nothing about them, not even that they are some 2,000 years old. The
// treatment now carries `know`: a few facts of the agent's own about the place, the song or the occasion, each marked
// sure or not. This checks, without a model, that only settled facts reach the screen (never a price, a timing or a
// phone number from memory), that a reel sending people somewhere tells them something about it, and lists the facts
// that did reach the screen so the user can check them.

export interface KnownFact { fact: string; about: string; /** settled and widely written: may be put on screen */ sure: boolean }
interface Finding { issue: string; fix: string }

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** `know` from loose JSON; undefined when the agent did not send it (an empty list is an answer: nothing known). */
export function parseKnow(raw: unknown): KnownFact[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.flatMap((f) => {
    const o = (f && typeof f === 'object' ? f : {}) as Record<string, unknown>;
    return str(o.fact) ? [{ fact: str(o.fact), about: str(o.about), sure: o.sure === true }] : [];
  }).slice(0, 8);
}

/** Goes stale or is easily misremembered: prices, timings, phone numbers, travel minutes. */
const VOLATILE = /[₹$€£]\s*\d|\b(?:rs\.?|inr)\s*\d|\b\d+\s*(?:rupees|rs|bucks|per (?:head|person))\b|\b(?:entry|ticket|parking)\s*(?:fee|price|cost|charge)|\bfree entry\b|\b(?:open|opens|closed|closes|timings?)\b.{0,20}\d|\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\b\d+\s*(?:min|mins|minutes|hrs?|hours?)\b|\+?\d[\d\s-]{8,}\d/i;
export const isVolatile = (text: string): boolean => VOLATILE.test(text);

const numbersOf = (text: string) => (text.match(/\d[\d,.]*/g) ?? []).map((n) => n.replace(/[,.]+$/, '').replace(/,/g, ''));
const SMALL = new Set('about around from with that this they them their were have has been than then into over under known called near built where when which what your some many more most very there here also the and for are was its'.split(' '));
const telling = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ*]/g, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !/^\d+$/.test(w) && !SMALL.has(w));
const stem = (w: string) => w.slice(0, 6);

/** The numbers a line may carry because the agent is sure of them. */
export const knownNumbers = (know: readonly KnownFact[] | undefined): ReadonlySet<string> => new Set((know ?? []).filter((f) => f.sure && !isVolatile(f.fact)).flatMap((f) => numbersOf(f.fact)));

/**
 * The line says the fact: it carries one of its numbers, or two of its telling words. What the user said themselves
 * (the brief's own words and numbers, the subject's name) does not count.
 */
export function saysFact(line: string, f: KnownFact, story: string): boolean {
  const told = new Set([...telling(story), ...telling(f.about)].map(stem));
  const toldNumbers = new Set(numbersOf(story));
  const own = numbersOf(f.fact).filter((n) => !toldNumbers.has(n) && n.length >= 2);
  const inLine = numbersOf(line);
  if (own.some((n) => inLine.includes(n))) return true;
  const facts = new Set(telling(f.fact).map(stem).filter((w) => !told.has(w)));
  const hits = new Set(telling(line).map(stem).filter((w) => facts.has(w)));
  return hits.size >= Math.min(2, Math.max(1, facts.size));
}

/** The user wants viewers to go somewhere: the reel owes them something about the place. */
const SENDS_PEOPLE = /\b(?:(?:make|making|people|viewers|everyone|others|them|you)\b[^.!?]{0,30}\bwant to (?:go|visit|come|see)|(?:should|must|need to|have to|to) (?:go|visit) (?:there|here|this|it)|must[- ]visit|worth (?:visiting|a visit|the trip)|travel guide|guide (?:to|for|reel)|places? to (?:go|visit|see)|hidden gem|explore this|recommend)\b/i;
export const sendsPeople = (story: string): boolean => SENDS_PEOPLE.test(story);

export function knowledgeFindings(t: { story: string; know?: readonly KnownFact[]; parts: ReadonlyArray<{ line?: string }>; quoteUser?: boolean }): Finding[] {
  if (t.quoteUser) return [];
  const out: Finding[] = [];
  if (!t.know) {
    out.push({ issue: 'nothing of your own knowledge is in the treatment (no `know`)', fix: 'before the plan, think what you know about the place, the song, the occasion or the craft that the user did not say; put one settled fact in a line or let it shape the idea (references/playbook.md). Nothing to add is a fine answer: `know: []`' });
    return out;
  }
  const lines = t.parts.map((p, i) => ({ i, line: p.line ?? '' })).filter((l) => l.line);
  const shaky = lines.flatMap(({ i, line }) => t.know!.filter((f) => (!f.sure || isVolatile(f.fact)) && saysFact(line, f, t.story)).map((f) => `part ${i} "${line.replace(/\*/g, '')}" (${f.sure ? 'a price, a timing or a number that changes' : 'you are not sure of it'})`));
  if (shaky.length) out.push({ issue: `facts from memory that must not be on screen: ${shaky.slice(0, 3).join('; ')}`, fix: 'say it without the fact, or use one you marked sure; prices, timings and phone numbers come only from the user or the page' });
  const settled = t.know.filter((f) => f.sure && !isVolatile(f.fact));
  if (sendsPeople(t.story) && settled.length && !lines.some(({ line }) => settled.some((f) => saysFact(line, f, t.story)))) {
    out.push({ issue: 'the reel asks people to go and tells them nothing about the place', fix: `put one thing you know in a line, set against the picture: ${settled.slice(0, 3).map((f) => `"${f.fact}"`).join(', ')}` });
  }
  return out;
}

/** The facts of the agent's own that the built reel shows, for the report. */
export function factsOnScreen(know: readonly KnownFact[] | undefined, lines: readonly string[], story: string): string[] {
  return (know ?? []).filter((f) => lines.some((l) => saysFact(l, f, story))).map((f) => (f.about ? `${f.about}: ${f.fact}` : f.fact));
}

/** Added to a build's or fix's `next`: the report names what the agent put on screen from its own knowledge. */
export function factsReportLine(t: { story: string; know?: readonly KnownFact[] } | undefined, plan: { sections: ReadonlyArray<{ text?: string; params?: Record<string, unknown> }>; overlays?: ReadonlyArray<{ text: string }> } | undefined): string {
  if (!t?.know?.length || !plan) return '';
  const kicker = (p: Record<string, unknown> | undefined) => (typeof p?.kicker === 'string' ? [p.kicker] : []).concat(typeof p?.sub === 'string' ? [p.sub] : []);
  const lines = [...plan.sections.flatMap((s) => [...(s.text ? [s.text] : []), ...kicker(s.params)]), ...(plan.overlays ?? []).map((o) => o.text)];
  const shown = factsOnScreen(t.know, lines, t.story);
  return shown.length ? ` REQUIRED last line of your reply (not counted in its three lines), word for word: "From my own knowledge, please check: ${shown.slice(0, 3).join('; ')}."` : '';
}
