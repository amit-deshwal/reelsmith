// RS-1316: a place the user never named must not be on their reel. A Goa brief with no place in it (2026-12-24) came back
// with an "Anjuna" pin over a beach: the clips have GPS but nothing that names it, and the name was a guess (it is an
// example in our own catalogue). A wrong pin is the one mistake everybody who was there sees. Place tags, map labels and
// lines that carry the subject of a `know` entry are held to the names in the brief.
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { ShotPlan } from '../../../shared/reelsmith/shotPlan';
import type { KnownFact } from './ownKnowledge';
import type { PlanViolation } from './validatePlan';

/** Words of a place tag that name no place. */
const GENERIC = new Set(('day night morning evening afternoon sunrise sunset dawn dusk the and for from near somewhere nowhere here there home start finish base camp basecamp top summit peak viewpoint view trail trailhead trek hike climb way back out '
  + 'beach sea shore river lake lakeside waterfall hill hills hilltop fort cave caves temple forest jungle mountain mountains valley road highway city town village old new north south east west our we with this that weekend last first next stop one two three '
  + 'hotel hostel villa pool cafe shack bar club party market station airport house car parking dinner lunch breakfast chai food').split(' '));
const MAPS = new Set(['trip-route', 'trek-route', 'map-intro', 'route-map']);
const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
const words = (s: string) => s.replace(/[*'’]/g, '').split(/[^\p{L}\p{M}]+/u).filter((w) => w.length >= 3);

/** The names in a tag that the brief does not have. Spelling may differ a little (Ghoradeshwar, Ghorawadeshwar). */
export function unnamedPlaces(tag: string, story: string): string[] {
  const told = words(story).map(norm);
  const caps = tag === tag.toUpperCase();
  return [...new Set(words(tag).filter((w) => (caps || /^\p{Lu}/u.test(w)) && !GENERIC.has(norm(w)) && !told.some((t) => t === norm(w) || (t.length >= 5 && t.slice(0, 5) === norm(w).slice(0, 5)))))];
}

const FIX = 'name only places the user named: use theirs, a time or a day ("day 1", the filmed clock) instead, and ask them for the name in your report';

/** The same on the treatment: a line with the subject of a `know` entry that the brief never mentions. */
export function guessedSubjects(lines: readonly string[], know: readonly KnownFact[] | undefined, story: string): string[] {
  const names = (know ?? []).flatMap((f) => unnamedPlaces(f.about, story).filter((n) => /^\p{Lu}/u.test(f.about) && n.length >= 4));
  return [...new Set(names.filter((n) => lines.some((l) => words(l).map(norm).includes(norm(n)))))];
}

export function guessedPlaceFinding(lines: readonly string[], know: readonly KnownFact[] | undefined, story: string): { issue: string; fix: string } | undefined {
  const bad = guessedSubjects(lines, know, story);
  return bad.length ? { issue: `${bad.map((b) => `"${b}"`).join(', ')} is in a line and the user never said it: you guessed where or what this is`, fix: FIX } : undefined;
}

/** The plan rule 'place'. */
export function guessedPlaceViolations(plan: ReelPlan, input: { story?: string; know?: readonly KnownFact[] }): PlanViolation[] {
  const story = input.story;
  if (!story) return [];
  const bad: Array<{ k: number; name: string }> = [];
  const look = (k: number, text: string | undefined, tag: boolean) => {
    if (!text) return;
    for (const name of tag ? unnamedPlaces(text, story) : guessedSubjects([text], input.know, story)) bad.push({ k, name });
  };
  plan.sections.forEach((s, k) => look(k, s.text, s.textStyle === 'location-tag'));
  for (const o of plan.overlays ?? []) look(o.from, o.text, o.style === 'location-tag');
  for (const g of plan.graphics ?? []) if (MAPS.has(g.graphic)) look(g.from, g.text, true);
  if (!bad.length) return [];
  return [{ rule: 'place', sections: [...new Set(bad.map((b) => b.k))].sort((a, b) => a - b), issue: `a place the user never named is on screen: ${[...new Set(bad.map((b) => `"${b.name}"`))].slice(0, 4).join(', ')}`, fix: FIX }];
}

/** The same on a shot plan: lines in the place look and location tags. */
export function guessedShotPlaces(plan: ShotPlan, story: string): string[] {
  const tags = [
    ...(plan.words ?? []).flatMap((w) => [w.look === 'name' ? w.text : '', w.sub?.look === 'name' ? w.sub.text : '']),
    ...plan.shots.map((s) => (s.text?.style === 'location-tag' ? s.text.text : '')),
  ];
  // "|" only times the parts of a word
  return [...new Set(tags.flatMap((t) => unnamedPlaces(t.replaceAll('|', ''), story)))];
}
