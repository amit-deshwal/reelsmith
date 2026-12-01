// RS-1271 (4): the hook teases the whole reel. The treatment's hook for the Goa brief was "car, sea, pool, club", and
// four app runs of it (2026-12-01) opened on the road trip and the beach and never showed the pool or the club. The
// treatment check asks for a tease across the parts; the plan rule `hook` (validatePlan.ts) then holds the build to it.

interface SpanPart { role: string; move: string; clips?: readonly string[] }

/** RS-1271 (4): a hook of this many shots is a tease, and should show this many of the later parts. */
const TEASE_SHOTS = 3;
/** Endings that show the whole reel again: a hook shot found only there tells nothing about which part it previews. */
const RECAP_MOVES = new Set(['cards-finale', 'postcard-band', 'photo-stack', 'film-strip']);

/**
 * A hook of 3+ shots, at least 3 of them cast again in later parts (recaps aside), that previews fewer than 3 of the
 * parts (each shot counted in the first part that casts its clip) in an arc of 4+ later parts. A hook built of
 * moments cast nowhere else is not judged (they may be the trip's own). The plan rule `hook` then holds the build to it.
 */
export function hookSpanFinding(parts: readonly SpanPart[], clipNumber: (ref: string) => number | undefined): { issue: string; fix: string } | undefined {
  const nums = (p: SpanPart) => new Set((p.clips ?? []).map(clipNumber).filter((n): n is number => n !== undefined));
  if (!parts.length) return undefined;
  const hook = nums(parts[0]!);
  const later = parts.slice(1).map((p) => (RECAP_MOVES.has(p.move) ? new Set<number>() : nums(p)));
  const filled = later.filter((s) => s.size).length;
  if (hook.size < TEASE_SHOTS || filled < 4) return undefined;
  const found = [...hook].map((n) => later.findIndex((s) => s.has(n))).filter((i) => i >= 0);
  const reached = new Set(found);
  if (found.length < TEASE_SHOTS || reached.size >= TEASE_SHOTS) return undefined;
  const offer = later.map((s, i) => (reached.has(i) || !s.size ? '' : `part ${i + 1}, the ${parts[i + 1]!.role}: ${[...s].slice(0, 2).map((n) => `#${n}`).join(' or ')}`)).filter(Boolean).slice(0, 4);
  return {
    issue: `the hook's ${hook.size} shots preview ${reached.size} of the ${filled} later parts: it teases one corner of the story`,
    fix: `cast the hook as a tease of the whole reel, one shot from each of ${TEASE_SHOTS}-4 later parts${offer.length ? ` (${offer.join('; ')})` : ''}, so the first seconds show everything to come`,
  };
}
