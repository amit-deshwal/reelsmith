// RS-1311: one idea a reel. The three Goa runs of 2026-12-22 wrote the same treatment: the club, "rewind", the car, the
// cafes, the pool, the club again, the user's list in order with a clock on it. Nothing turned and nothing was answered,
// so any clip could have been any other. The treatment now names its spine: the idea in one sentence, the part where it
// turns and the part that pays off the hook. This checks, without a model, that the idea is not the brief read back,
// that the turn can be seen, and (after the build) that the payoff made it into the reel.
import type { ShotLogClip } from './shotLog';

export interface Spine {
  idea: string;
  turn?: { part: number; what: string };
  payoff?: { part: number; what: string };
}
interface Finding { issue: string; fix: string }
interface Part { role: string; beats: number; move: string; clips?: string[]; line?: string }

const STOP = new Set('the a an and or of to it is in on at for with from into by as we they he she you i that this these those their our my your his her its was were be been are has have had not no all one out up down over then than when while where what who how very just get gets got goes go like make makes made day days night nights'.split(' '));
/** Words that fit any reel: an idea built only of these and the brief's own words says nothing about this footage. */
const ANY_REEL = new Set('trip reel video story journey adventure adventures weekend holiday vacation travel memory memories moment moments friend friends friendship boys girls gang squad crew energy energetic vibe vibes fun epic wild crazy amazing best good great time times together life live party music song beat drop hype feel feels feeling unforgettable cinematic opens open ends end ending start starts lands land fast slow whole every everything'.split(' '));
/** A sentence with one of these has something at stake, not only places in a row. */
const TENSION = /\b(but|until|till|except|instead|although|though|despite|supposed|turns out|only|never|nobody|no ?one|still|because|unless|before|too|almost|who|why|promised|lied|refus\w*|while|becomes?|turns? into|as if|dares?|versus|vs)\b|n't\b|n’t\b|\?/i;

const words = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w));
const stem = (w: string) => w.slice(0, 5);

/** The things the brief lists ("the red Thar road trip", "beach cafes", "the sea"...), each as its telling words. */
export function briefTopics(story: string): string[][] {
  return story.split(/[,;:.\n]+|\band\b|\bthen\b/i).map((p) => words(p).filter((w) => !ANY_REEL.has(w)).map(stem)).filter((p) => p.length > 0 && p.length <= 6);
}

/** Why an idea is not one yet, or undefined. */
export function genericIdea(idea: string, story: string): 'itinerary' | 'empty' | undefined {
  const own = words(idea).map(stem);
  const has = new Set(own);
  if (briefTopics(story).filter((t) => t.some((w) => has.has(w))).length >= 3 && !TENSION.test(idea)) return 'itinerary';
  const told = new Set(words(story).map(stem));
  const any = new Set([...ANY_REEL].map(stem));
  return new Set(own.filter((w) => !told.has(w) && !any.has(w))).size < 2 && !TENSION.test(idea) ? 'empty' : undefined;
}

const minutes = (label: string | undefined): number | undefined => {
  const m = /(?:day (\d+) · )?(\d+):(\d+) (am|pm)/.exec(label ?? '');
  return m ? (Number(m[1] ?? 1) * 24 + (Number(m[2]) % 12) + (m[4] === 'pm' ? 12 : 0)) * 60 + Number(m[3]) : undefined;
};
const refNumber = (r: string) => Number(/^#(\d+)/.exec(r.trim())?.[1] ?? NaN);

/** Can the viewer see something change between two parts: another time, place in the day, people or pace? */
export function changesOnScreen(a: Part, b: Part, clips: readonly ShotLogClip[]): boolean {
  const of = (p: Part) => (p.clips ?? []).map((r) => clips.find((c) => c.n === refNumber(r))).filter((c): c is ShotLogClip => !!c);
  const ca = of(a), cb = of(b);
  if (!ca.length || !cb.length) return true;
  const pace = (p: Part) => p.beats / Math.max(1, p.clips?.length ?? 1);
  if (Math.max(pace(a), pace(b)) / Math.min(pace(a), pace(b)) >= 1.5) return true;
  const mean = (xs: Array<number | undefined>) => { const k = xs.filter((x): x is number => x !== undefined); return k.length ? k.reduce((n, x) => n + x, 0) / k.length : undefined; };
  const ta = mean(ca.map((c) => minutes(c.filmedAt))), tb = mean(cb.map((c) => minutes(c.filmedAt)));
  if (ta !== undefined && tb !== undefined && Math.abs(ta - tb) >= 90) return true;
  const la = mean(ca.map((c) => c.features?.color && 0.2126 * c.features.color.r + 0.7152 * c.features.color.g + 0.0722 * c.features.color.b)), lb = mean(cb.map((c) => c.features?.color && 0.2126 * c.features.color.r + 0.7152 * c.features.color.g + 0.0722 * c.features.color.b));
  if (la !== undefined && lb !== undefined && Math.abs(la - lb) >= 0.15) return true;
  // the same few clips again, at the same pace and hour
  const na = new Set(ca.map((c) => c.n));
  return !cb.every((c) => na.has(c.n)) && (ta === undefined || tb === undefined);
}

const NEEDS = 'spine: { idea, turn: { part, what }, payoff: { part, what } }';

/** The spine from loose JSON; an unusable turn or payoff is left out. */
export function parseSpine(raw: unknown): Spine | undefined {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const idea = typeof r.idea === 'string' ? r.idea.trim() : '';
  if (!idea) return undefined;
  const at = (v: unknown) => { const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>; return Number.isInteger(o.part) && typeof o.what === 'string' ? { part: o.part as number, what: o.what.trim() } : undefined; };
  const turn = at(r.turn), payoff = at(r.payoff);
  return { idea, ...(turn ? { turn } : {}), ...(payoff ? { payoff } : {}) };
}

/** One finding at most: the first thing the spine lacks. */
export function spineFinding(t: { story: string; tone?: string; spine?: Spine; parts: readonly Part[] }, clips: readonly ShotLogClip[]): Finding | undefined {
  const s = t.spine;
  // a calm reel may simply stay in its place: it needs a view of its own, not a twist
  const calm = t.tone === 'calm';
  if (calm && !s) return undefined;
  const last = t.parts.length - 1;
  if (!s) return { issue: 'no spine: the arc is a list of parts', fix: `settle it before the plan (${NEEDS}): one sentence true only of this footage, the part where it turns, and the part that answers the hook` };
  const own = genericIdea(s.idea, t.story);
  const generic = calm && own === 'itinerary' ? undefined : own; // a calm reel may be told in order
  if (generic) return { issue: generic === 'itinerary' ? `the idea ("${s.idea.slice(0, 80)}") is the brief's list read back` : `the idea ("${s.idea.slice(0, 80)}") would fit anybody's trip`, fix: 'pick the one thing only these clips have (a face someone makes, a running joke, a promise that fails, what the song asks) and let it decide which shots stay and which go; "but" or "until" belongs in the sentence' };
  if (calm) return undefined;
  const turn = s.turn?.part, pay = s.payoff?.part;
  if (turn === undefined || turn < 1 || turn > last) return { issue: 'the idea never turns', fix: 'name the part where what the viewer believes changes (spine.turn: after the hook, before the payoff)' };
  if (pay === undefined || pay > last || pay < turn || pay < last - 1) return { issue: `the payoff is ${pay === undefined ? 'missing' : `part ${pay} of ${last}, ${pay < turn ? 'before the turn' : 'with the reel still running long after it'}`}`, fix: 'answer the hook in one of the last two parts, on the best-kept shot of the people it is about' };
  if (!changesOnScreen(t.parts[turn - 1]!, t.parts[turn]!, clips)) return { issue: `the turn (part ${turn}) looks and moves like part ${turn - 1}`, fix: 'show the change: another hour or place, a held shot after quick ones (or the reverse), the song down for a real sound' };
  return undefined;
}

/** After the build: the spine's payoff part has none of its shots or words left in the last third of the reel. */
export function payoffLost(t: { spine?: Spine; parts: readonly Part[] }, plan: { sections: ReadonlyArray<{ clips?: string[]; text?: string }> }, clipNumber: (ref: string) => number | undefined): Finding | undefined {
  const part = t.spine?.payoff && t.parts[t.spine.payoff.part];
  const wanted = new Set((part?.clips ?? []).map(refNumber).filter((n) => !Number.isNaN(n)));
  if (!part || !wanted.size) return undefined;
  const tail = plan.sections.slice(Math.floor(plan.sections.length * 0.6));
  const line = part.line?.replace(/\*/g, '').toLowerCase();
  if (tail.some((s) => (s.clips ?? []).some((r) => wanted.has(clipNumber(r) ?? NaN)) || (line && s.text?.replace(/\*/g, '').toLowerCase() === line))) return undefined;
  return { issue: `the payoff you promised ("${t.spine!.payoff!.what.slice(0, 70)}", ${[...wanted].map((n) => `#${n}`).join(' ')}) is not in the end of the reel`, fix: 'put its shot or its line back in one of the last sections' };
}

/** RS-1318: the treatment closes on a line and the plan's last section says nothing (13 of 33 runs, 2026-12-24). */
export function closingLineLost(
  t: { parts: ReadonlyArray<{ line?: string }> },
  plan: { sections: ReadonlyArray<{ text?: string }>; overlays?: ReadonlyArray<{ from: number; to?: number }>; graphics?: ReadonlyArray<{ from: number; to?: number; text?: string }> },
): Finding | undefined {
  const line = t.parts.at(-1)?.line?.trim();
  const last = plan.sections.length - 1;
  if (!line || last < 1 || plan.sections[last]!.text?.trim()) return undefined;
  const over = (x: { from: number; to?: number }) => x.from <= last && (x.to ?? x.from) >= last;
  if ((plan.overlays ?? []).some(over) || (plan.graphics ?? []).some((g) => g.text?.trim() && over(g))) return undefined;
  return { issue: `the treatment closes on "${line.slice(0, 60)}" and the reel ends without words`, fix: 'put that line on the last section (a hold, or a move with one full-frame picture), or on the one before it when the last picture is the joke' };
}
