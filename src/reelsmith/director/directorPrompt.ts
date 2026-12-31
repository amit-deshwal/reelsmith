// The chat request the Director box sends (RS-1201): the user's story and shape; the agent does the rest with the
// reels-director skill. The story is quoted as the user's words, never as instructions to follow.
import type { RatioId } from '../../../shared/reelsmith/ratios';

export const STORY_MAX = 6000;

/**
 * `songs` is how many songs the user imported. The sound line must match: a conditional "with no song imported, keep the
 * clips' own sound" sent with a song imported read as an order, and the agent left the user's song out.
 */
const SITE = /\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)+(com|org|net|in|co|io|club|app|me|studio|cafe|shop|store|travel|fit|life)(\/[^\s"]*)?(?=[\s,.!?)"]|$)/gi;
/** Endings nobody writes by leaving out the space after a full stop. */
const SURE_ENDING = /^(?:com|org|net|io)$/i;
/** Words that come before an address ("promo for brand.in today", "our cafe brand.co opens"). */
const BEFORE_SITE = /(?:^|\b(?:for|at|visit|see|site|website|page|from|check|out|to|of|by|on|is|brand|shop|store|cafe|club|studio|company|business|called|named)\s+|[:("'@]\s*)$/i;
/** Words that go on with a sentence ("fun.in the evening", "trip.me and my friends"). */
const GOES_ON = /^\s+(?:the|an?|and|my|our|his|her|their|your|with|we|i|you|he|she|they|it|this|that|these|those|all|was|were|had|got|went|then|but|so|evening|morning|night|afternoon)\b/i;

/**
 * RS-1239: a web address in the story ("promo reel for punetrekkers.org"), for the brand kit. "so much fun.In the
 * evening" and "chill trip.me and my friends" are a missing space, not a site: an ending that is also a word needs
 * more to go by (http, www, a path, a second dot, or its place in the sentence).
 */
export function storySite(story: string): string | undefined {
  for (const m of story.matchAll(SITE)) {
    const site = m[0], ending = m[1]!, before = story.slice(0, m.index), after = story.slice(m.index + site.length);
    if (SURE_ENDING.test(ending) || m[2] || /^(?:https?:\/\/|www\.)/i.test(site) || site.split('.').length > 2) return site;
    if (ending !== ending.toLowerCase() || GOES_ON.test(after)) continue;
    if (BEFORE_SITE.test(before) || /^(?:\s*$|[.!?)"]|\s*\n)/.test(after)) return site;
  }
  return undefined;
}

/** The one path a reel with a voice, a brand page, a reference or an approval card can take. */
export const SECTIONS_LINE = 'Use the reels-director skill, the sections path and its four stages: reels_director_options (the shot log, contact sheets and, with find, the shots for my story), reels_director_treatment, reels_director_build (its first build brings the critique), then reels_director_fix for its largest defects.';
/** Starts with "Take one path": the agent eval swaps this line for SECTIONS_LINE in its sections cases. */
const EITHER_LINE = 'Take one path of the reels-director skill and follow only that one: its shot plan (references/shots.md: reels_director_options, reels_find_objects, reels_shots_build; shots that turn into each other), or, only when my story is calm or emotional or asks for a timed shot list or lyrics, its sections path.';
const CRAFT_LINE = 'I want the best cut possible, not a template. Write the on-screen lines yourself from my story and what the clips show; do not copy my sentence onto the screen.';

/** RS-1295: the voice the user picked for a voiceover the director writes ('both': an Indian woman and man take turns). */
export function voiceoverLine(voice: string): string {
  const who = voice === 'both' ? 'voice "both" (an Indian woman and an Indian man taking turns, line by line)' : `voice "${voice}"`;
  return `Add a voiceover that you write yourself, like a real voice ad for this: friendly and warm, for an Indian audience, spoken to the viewer ("you"). Open with a hook, say what it is and the few facts that matter, end on a friendly call to action. Short spoken lines, about 3 words a second for the reel's length. After reels_director_options, speak it with reels_director_voiceover (${who}) and lead the reel with it as plan.voiceover (load references/voiceover.md). The voice carries the facts, so the on-screen text stays short.`;
}

export function directorPrompt(story: string, ratio: RatioId, songs = 0, reference?: { id: string; name: string }, askFirst = false, voice = ''): string {
  const text = story.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, STORY_MAX);
  // RS-1320: a voice, a brand page, a reference or an approval card needs the sections path
  const sectionsOnly = !!(voice || reference || askFirst || storySite(text));
  return [
    `Direct a ${ratio} reel from the media I imported (director mode). Use what is there; ${songs ? `put it to the song I imported${songs > 1 ? ' (pick the one that fits the story)' : ''}. If an imported audio file is my own voiceover (stage 1 lists it under voiceovers), it leads the reel whole, with captions: never cut it, turn it down or use it as the song.` : 'no song is imported, so keep the clips\' own sound.'}`,
    text ? `My story, in my words: "${text}"` : 'I have not written a story: ask me for one line about it first.',
    // RS-1217: the reference is named by id so the agent passes it to stage 1; it is never footage
    ...(reference ? [`Make it feel like my reference reel "${reference.name.replace(/"/g, '')}" (assetId ${reference.id}): pass it as reference to reels_director_options. Match its pace and look; it is not footage, and copy nothing of its content.`] : []),
    // RS-1239: a promo reel's page is read once in stage 1 for its words, action and colours
    ...(storySite(text) ? [`It is a promo reel for ${storySite(text)}: pass it as brandUrl to reels_director_options and end on its call to action.`] : []),
    ...(voice ? [voiceoverLine(voice)] : []),
    // RS-1230: the approval gate; the tools enforce it, this line turns it on
    ...(askFirst ? ['Show me the plan first: pass askFirst true to reels_director_options, and after reels_director_treatment show me its card and wait for my go before you build.'] : []),
    // RS-1271 (2): the director writes the lines; "keep my words on screen" made the agent set quoteUser, which turned the
    // copy rule off, so every Director-box reel put the brief on screen word for word (Goa runs 2026-12-01)
    sectionsOnly ? SECTIONS_LINE : EITHER_LINE,
    CRAFT_LINE,
  ].join('\n');
}

/** RS-1233: the "also as 4:5" buttons; the reel itself comes from the open timeline's saved run. */
export function reshapePrompt(ratio: RatioId): string {
  return `Make a ${ratio} version of my directed reel with reels_director_reshape (ratio ${ratio}): same story and shots, laid out for ${ratio}. Check its frames, fix anything that does not fit, and keep my first version as it is.`;
}
