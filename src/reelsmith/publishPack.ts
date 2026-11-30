// RS-1291: the publish pack. Next to the export and its cover, <name>.post.txt holds what the user types into Instagram:
// a caption (the reel's hook and the user's story), 3-5 hashtags from the places, the people and what they did, an
// alt-text line, and the song with where to start it in Instagram's music picker (RS-1241). Code only, no model turn:
// everything comes from the reel the director saved (the story is the user's own words), the clips' shot tags and the
// people stage 1 found when that run is still in memory, and the song on the timeline.
import type { TimelineState } from '../editor/types';
import { clock, songOnTimeline } from './exportMusic';
import { directorSession, findSavedDirector } from './director/directorSession';
import { instagramReportStore } from './instagramExport';

export interface PublishPackInput {
  /** the user's story (the treatment's `story`, their words verbatim) */
  story?: string;
  /** the reel's on-screen lines in order, with the text style each is drawn in */
  lines: Array<{ text: string; style?: string }>;
  /** words of the reel's graphics (a route map's stops, a boarding pass) */
  graphicTexts?: string[];
  /** names the user gave the people in the clips (never the P1/P2 labels) */
  people?: string[];
  /** how many different people the clips show (stage 1's face groups) */
  peopleCount?: number;
  /** each clip's strongest shot tag (scenery, water, night...), for what the words do not say */
  shotTags?: string[];
  seconds: number;
  song?: { name: string; fromSec: number; atReelSec: number; bundled: boolean };
}

export interface PublishPack { caption: string; hashtags: string[]; alt: string; song?: string; text: string }

/** Text styles whose words are a place or the trip's name (the catalogue's place and title styles). */
const PLACE_STYLES = new Set(['location-tag', 'landscape-title', 'cinematic-title', 'title-shuffle', 'behind-you']);
/** words in a place-style line that are not the place ("GOA DIARIES", "DAY 2 · MANALI") */
const TITLE_FILLER = new Set(['diaries', 'diary', 'trip', 'days', 'day', 'vibes', 'vlog', 'tour', 'weekend', 'escape', 'calling', 'chronicles', 'story', 'the', 'a', 'an', 'of', 'in', 'to', 'at', 'and', 'with', 'my', 'our', 'we', 'i', 'welcome', 'hello', 'freedom', 'mood', 'summit', 'top', 'view', 'arrived', 'finally', 'back', 'again', 'from', 'trek', 'road', 'pm', 'am']);

interface Activity { re: RegExp; tag: string; label: string }
/** What the reel is of, read from the user's words and the lines. A tag is a word people search, never filler. */
const ACTIVITIES: Activity[] = [
  { re: /\broad ?trips?\b|\bdriv(e|ing)\b/, tag: 'roadtrip', label: 'a road trip' },
  { re: /\btrek(s|king)?\b|\bhik(e|es|ing)\b|\bclimb(ing|ed)?\b|\bsummit\b/, tag: 'trekking', label: 'a trek' },
  { re: /\bbeach(es)?\b|\bsea\b|\bocean\b|\bwaves\b|\bshore\b/, tag: 'beach', label: 'the beach and the sea' },
  { re: /\bpool\b/, tag: 'poolday', label: 'a pool' },
  { re: /\bclub(s|bing)?\b|\bnight ?out\b|\bnightlife\b|\bpart(y|ying|ies)\b/, tag: 'nightlife', label: 'a night out' },
  { re: /\bcaf(e|é)s?\b|\bcoffee\b/, tag: 'cafehopping', label: 'cafes' },
  { re: /\bfood\b|\bdinner\b|\blunch\b|\bbreakfast\b|\bstreet food\b/, tag: 'foodie', label: 'food' },
  { re: /\bsunsets?\b/, tag: 'sunset', label: 'a sunset' },
  { re: /\bsunrises?\b/, tag: 'sunrise', label: 'a sunrise' },
  { re: /\bmountains?\b|\bhills\b|\bpeaks?\b|\bvalley\b/, tag: 'mountains', label: 'the mountains' },
  { re: /\bwaterfalls?\b/, tag: 'waterfall', label: 'a waterfall' },
  { re: /\bcamp(ing)?\b|\bbonfire\b|\bcampfire\b/, tag: 'camping', label: 'camping' },
  { re: /\bsurf(ing)?\b/, tag: 'surfing', label: 'surfing' },
  { re: /\bscuba\b|\bsnorkel(l?ing)?\b|\bdiving\b/, tag: 'scubadiving', label: 'diving' },
  { re: /\brafting\b/, tag: 'rafting', label: 'rafting' },
  { re: /\bparaglid(e|ing)\b/, tag: 'paragliding', label: 'paragliding' },
  { re: /\bbike ride\b|\bbiking\b|\bbikers?\b|\briding\b/, tag: 'bikeride', label: 'a bike ride' },
  { re: /\bsnow\b|\bski(ing)?\b/, tag: 'snow', label: 'snow' },
  { re: /\bwedding\b|\bshaadi\b/, tag: 'wedding', label: 'a wedding' },
  { re: /\bbirthday\b|\bbday\b/, tag: 'birthday', label: 'a birthday' },
  { re: /\bconcert\b|\bgig\b|\bfestival\b/, tag: 'concert', label: 'a concert' },
  { re: /\bgym\b|\bworkout\b/, tag: 'fitness', label: 'a workout' },
];
/** shot tags that stand for an activity when the words never name one (water across several clips is the beach) */
const TAG_ACTIVITY: Record<string, string> = { water: 'beach', night: 'nightlife', food: 'foodie', scenery: 'travel' };
const TRIP = /\btrip\b|\bvacation\b|\bholiday\b|\bgetaway\b|\btravel(s|ling)?\b/;

/** what is in a story that is not the reel: the length, the song, the shape, the edit ("make a 25 second reel", "keep 9:16") */
const INSTRUCTION = /\b\d+(\.\d+)?\s*(s|sec|secs|seconds?|min|minutes?)\b|\bsong\b|\bmusic\b|\baudio\b|\b\d+:\d+\b|\beffects?\b|\bcaptions?\b|\btransitions?\b|\bshots?\b|\bclips?\b|\bvideos?\b|\bexport\b|\bedit\b|\bcut\b|\bratio\b|\bfps\b|\bslow ?mo\b|\b(make|build|create|do)\b.*\breel\b|\bagain\b|\bplease\b|\bkeep\b|\binclude\b|\buse\b/i;

const WORD_NUMBERS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

/** "*WEEKENDS*" and "Pune / Lonavala" as plain words */
const plain = (s: string) => s.replace(/[*_]/g, '').replace(/\s*\/\s*/g, ' ').replace(/\s+/g, ' ').trim();

/** "LEGS: DEAD. MOOD: ELITE." → "Legs: dead. Mood: elite." (all-caps lines are shouting in a caption); known names keep their capital */
function sentenceCase(s: string, keep: ReadonlySet<string>): string {
  if (/[a-z]/.test(s) || !/[A-Z]{2}/.test(s)) return s;
  let start = true;
  return s.toLowerCase().replace(/[\p{L}\p{N}']+|[.!?]+/gu, (w) => {
    if (/^[.!?]+$/.test(w)) { start = true; return w; }
    const known = keep.has(w);
    const out = start || known || w === 'i' ? w[0]!.toUpperCase() + w.slice(1) : w;
    start = false;
    return out;
  });
}

const hashtag = (words: string) => words.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 30);

/**
 * Places the user named: a place-style line's words (less "diaries", "trip"...), a route map's stops, and a capitalised
 * word in the story that reads as a place ("Goa trip", "a Goa reel", "in Manali", "to Lonavala"), never a person's name.
 */
export function placesOf(input: Pick<PublishPackInput, 'story' | 'lines' | 'graphicTexts' | 'people'>): string[] {
  const out: string[] = [];
  const people = new Set((input.people ?? []).map((p) => p.toLowerCase()));
  const add = (raw: string) => {
    const words = plain(raw).split(/[\s·,|–—-]+/).map((w) => w.replace(/[^\p{L}]/gu, '')).filter((w) => w.length > 1 && !TITLE_FILLER.has(w.toLowerCase()) && !people.has(w.toLowerCase()));
    if (!words.length || words.length > 3) return;
    const name = words.map((w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase()).join(' ');
    if (!out.some((p) => p.toLowerCase() === name.toLowerCase())) out.push(name);
  };
  const story = input.story ?? '';
  const re = /(?:\b(?:in|to|at|from|around|across|of|visit(?:ed|ing)?)\s+)((?:\p{Lu}[\p{L}]+)(?:\s+\p{Lu}[\p{L}]+)?)|((?:\p{Lu}[\p{L}]+)(?:\s+\p{Lu}[\p{L}]+)?)\s+(?:trip|reel|diaries|vacation|holiday|getaway|weekend|tour|days)\b/gu;
  for (const m of story.matchAll(re)) add(m[1] ?? m[2] ?? '');
  for (const l of input.lines) if (l.style && PLACE_STYLES.has(l.style)) add(l.text);
  for (const g of input.graphicTexts ?? []) for (const stop of g.split('/')) add(stop);
  return out;
}

/** The user's story as a caption: the clauses about the trip, without the edit instructions ("25 second", "song from 0:15"). */
export function storyCaption(story: string | undefined): string {
  if (!story) return '';
  const clauses = story.replace(/\s+/g, ' ').split(/(?<=[.!?;\n])\s+|\s*\n\s*/).map((c) => c.trim()).filter(Boolean)
    .flatMap((c) => (INSTRUCTION.test(c) ? c.split(/,\s*|\s+-\s+/).filter((part) => !INSTRUCTION.test(part)) : [c]))
    .map((c) => c.replace(/^[,;:\s-]+|[,;:\s-]+$/g, ''))
    .filter((c) => c.split(/\s+/).length >= 2);
  const text = clauses.join('. ').replace(/\.\./g, '.').trim();
  if (text.split(/\s+/).length < 3) return '';
  return text[0]!.toUpperCase() + text.slice(1) + (/[.!?]$/.test(text) ? '' : '.');
}

/**
 * The song's name as Instagram's music search knows it, from a downloaded file's name: "Char Baj Gaye Full Video -
 * F.A.L.T.U Jackky Bhagnani ..." → "Char Baj Gaye", "Mohit_Chauhan_-_Phir_Se_Ud_Chala_(mp3.pm)" → "Mohit Chauhan - Phir Se Ud Chala".
 */
export function songTitle(name: string): string {
  let t = name.replace(/\.(mp3|m4a|wav|aac|flac|ogg)$/i, '').replace(/_/g, ' ').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ');
  const marker = t.search(/\b(full|official|lyric(al)?|music|hd|4k)\s+(video|song|audio)\b|\blyrics?\b|\bofficial\b/i);
  if (marker > 0) t = t.slice(0, marker);
  t = t.replace(/\b[\w-]+\.(pm|com|in|net|org)\b/gi, ' ').replace(/\s+/g, ' ').replace(/^[\s|:-]+|[\s|:-]+$/g, '').trim();
  return t || name;
}

/** "a, b and c" */
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

export function publishPack(input: PublishPackInput): PublishPack {
  const places = placesOf(input);
  const keep = new Set(places.flatMap((p) => p.toLowerCase().split(' ')).concat((input.people ?? []).map((p) => p.toLowerCase())));
  const lines = input.lines.map((l) => ({ ...l, text: plain(l.text) })).filter((l) => l.text);
  const words = [input.story ?? '', ...lines.map((l) => l.text), ...(input.graphicTexts ?? [])].join(' \n ').toLowerCase();

  // caption: the hook as the first line, then the story in the user's words (or the reel's other lines without one)
  const first = lines[0] ? sentenceCase(lines[0].text, keep) : '';
  const hook = first && first[0]!.toUpperCase() + first.slice(1);
  const told = storyCaption(input.story);
  const rest = lines.slice(1).map((l) => sentenceCase(l.text, keep)).filter((t, k, all) => all.indexOf(t) === k && t !== hook);
  const body = told || rest.slice(0, 3).map((t) => (/[.!?]$/.test(t) ? t : `${t}.`)).join(' ');
  const named = (input.people ?? []).filter((p) => !/^P\d+$/i.test(p));
  const withLine = named.length ? `With ${list(named)}.` : '';
  const caption = [hook, body, withLine].filter(Boolean).join('\n');

  // hashtags: places first (at most two), what they did, then who with; never filler, never engagement bait (#viral)
  const activities = ACTIVITIES.filter((a) => a.re.test(words));
  const tagCounts = new Map<string, number>();
  for (const t of input.shotTags ?? []) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
  const fromShots = [...tagCounts].filter(([t, n]) => TAG_ACTIVITY[t] && n >= 2).sort((a, b) => b[1] - a[1]).map(([t]) => TAG_ACTIVITY[t]!);
  const trip = TRIP.test(words) || activities.some((a) => a.tag === 'roadtrip');
  const crowd = (input.peopleCount ?? 0) >= 3 || named.length >= 2;
  const who = /\b(the )?boys\b/.test(words) ? (trip ? 'boystrip' : 'boys')
    : /\b(the )?girls\b/.test(words) ? (trip ? 'girlstrip' : 'girls')
      : /\bfamily\b|\bparents\b/.test(words) ? (trip ? 'familytrip' : 'family')
        : /\bfriends?\b|\bsquad\b|\bgang\b|\bcrew\b/.test(words) || crowd ? (trip ? 'friendstrip' : 'friends') : '';
  // one slot is kept for who it was with, so a reel of five activities still says it was the boys' trip
  const tags: string[] = [];
  const room = 5 - (who ? 1 : 0);
  const push = (t: string) => { const h = hashtag(t); if (h.length >= 3 && !tags.includes(h) && tags.length < room) tags.push(h); };
  places.slice(0, 2).forEach(push);
  for (const a of activities) push(a.tag);
  for (const t of fromShots) if (t !== 'travel' || tags.length < 2) push(t);
  if (places[0] && trip && !who && tags.length < 3) push(`${places[0]}trip`);
  if (who && !tags.includes(who)) tags.push(who);
  const hashtags = tags;

  // alt text: what the video shows, for someone who cannot see it. A number only for people the user named: the face
  // groups also count strangers (13 "people" on the Goa clips, the club crowd among them)
  const group = who.replace(/trip$/, '');
  const people = named.length >= 2 ? ` of ${WORD_NUMBERS[named.length] ?? named.length} friends` : named.length === 1 ? ` of ${named[0]}`
    : group === 'boys' || group === 'girls' ? ` of the ${group}` : group === 'family' ? ' of a family' : group === 'friends' ? ' of friends' : '';
  const where = places[0] ? ` in ${places[0]}` : '';
  const did = activities.slice(0, 4).map((a) => a.label);
  const onScreen = lines.slice(0, 3).map((l) => `“${sentenceCase(l.text, keep)}”`);
  const alt = `${Math.max(1, Math.round(input.seconds))}-second video${people}${where}${did.length ? `: ${list(did)}` : ''}.${onScreen.length ? ` On-screen text: ${onScreen.join(', ')}.` : ''}`;

  const title = input.song ? songTitle(input.song.name) : '';
  const song = input.song && (input.song.bundled
    ? `“${title}” (from Reelsmith's library; it is in the video).`
    : `“${title}”. To use Instagram's licensed copy, post the .no-song.mp4 file, add the song from Instagram's music and start it at ${clock(input.song.fromSec)}${input.song.atReelSec >= 0.5 ? `, coming in ${input.song.atReelSec.toFixed(1)} s into the reel` : ''}; the cuts follow its beat.`);

  const text = [
    'CAPTION', caption || '(no lines or story to write one from)', '', hashtags.map((h) => `#${h}`).join(' '), '',
    'ALT TEXT', alt, '',
    ...(song ? ['SONG', song, ''] : []),
  ].join('\n');
  return { caption, hashtags, alt, ...(song ? { song } : {}), text };
}

/** What the timeline and the director's run (saved on it, and in memory while the app is open) give the pack. */
export function publishPackInput(state: Pick<TimelineState, 'items' | 'fps'>, seconds: number, projectId?: string): PublishPackInput {
  const saved = findSavedDirector(state.items as never);
  const plan = saved?.build?.plan;
  const lines: PublishPackInput['lines'] = [];
  if (plan) {
    const overlays = plan.overlays ?? [];
    plan.sections.forEach((s, k) => {
      for (const o of overlays.filter((o) => o.from === k)) lines.push({ text: o.text, style: o.style });
      if (s.text) lines.push({ text: s.text, ...(s.textStyle ? { style: s.textStyle } : {}) });
    });
  } else {
    // a reel built by hand: its text items in time order
    for (const i of [...state.items].filter((i) => i.kind === 'text').sort((a, b) => a.startFrame - b.startFrame)) {
      const t = (i as { props?: { text?: unknown } }).props?.text;
      if (typeof t === 'string' && t.trim()) lines.push({ text: t });
    }
  }
  const seen = new Set<string>();
  const unique = lines.filter((l) => { const k = plain(l.text).toLowerCase(); return k && !seen.has(k) && !!seen.add(k); });
  const session = projectId ? directorSession(projectId) : undefined;
  const people = session?.people?.people ?? [];
  const song = songOnTimeline(state);
  return {
    ...(saved?.treatment?.story ? { story: saved.treatment.story } : {}),
    lines: unique,
    graphicTexts: (plan?.graphics ?? []).filter((g) => g.text && ['route-map', 'boarding-pass'].includes(g.graphic)).map((g) => g.text!),
    people: people.map((p) => p.name).filter((n): n is string => !!n),
    ...(people.length ? { peopleCount: people.length } : {}),
    shotTags: (session?.clips ?? []).map((c) => (c.tags && c.tags.confidence >= 0.5 ? c.tags.top : '')).filter(Boolean),
    seconds,
    ...(song ? { song: { name: song.name, fromSec: song.fromSec, atReelSec: song.atReelSec, bundled: !!song.src?.startsWith('/audio/') } } : {}),
  };
}

export const postSidecarName = (videoName: string) => `${videoName.replace(/\.[^./\\]+$/, '')}.post.txt`;

/** Never throws: the video is already delivered. The outcome (with the hashtags) goes under the export's report. */
export async function deliverPublishPack(opts: {
  state: Pick<TimelineState, 'items' | 'fps'>; seconds: number; videoName: string; projectId?: string;
  write: (filename: string, blob: Blob) => Promise<void>;
}): Promise<{ status: 'written'; name: string; pack: PublishPack } | { status: 'failed'; message: string }> {
  try {
    const pack = publishPack(publishPackInput(opts.state, opts.seconds, opts.projectId));
    const name = postSidecarName(opts.videoName);
    await opts.write(name, new Blob([pack.text], { type: 'text/plain;charset=utf-8' }));
    instagramReportStore.patch({ post: `Caption and hashtags saved as ${name}${pack.hashtags.length ? ` (${pack.hashtags.map((h) => `#${h}`).join(' ')})` : ''}.` });
    return { status: 'written', name, pack };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    instagramReportStore.patch({ post: `No post text: ${message}` });
    return { status: 'failed', message };
  }
}
