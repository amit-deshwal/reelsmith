// Stage 1's answer must reach the user's own CLI whole: past the external agent's cap (TOOL_ARTIFACT_THRESHOLD characters)
// the call fails as "too large". 26 clips came to 14-14.5k, a list can hold 60. What is repeated or least used goes
// first; the clip lines, which the reel is cast from, are shortened last.
import { TOOL_ARTIFACT_THRESHOLD } from '../../agent/runtime-ledger-serialization';

/** Room is left for what the edit session adds round a result. */
export const STAGE1_MAX_CHARS = TOOL_ARTIFACT_THRESHOLD - 600;
type Result = Record<string, unknown>;

export const stage1Chars = ({ __images: _images, ...rest }: Result): number => JSON.stringify(rest).length;

const obj = (v: unknown): Result | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? v as Result : undefined);
const each = (v: unknown, change: (o: Result, i: number) => Result): unknown => (Array.isArray(v) ? v.map((x, i) => { const o = obj(x); return o ? change(o, i) : x; }) : v);
const drop = (o: Result, ...keys: string[]): Result => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const inSuggest = (song: Result, change: (s: Result) => Result): Result => { const s = obj(song.suggest); return s ? { ...song, suggest: change(s) } : song; };
const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1)).trimEnd()}…`);

const withoutFourBar = (song: Result) => inSuggest(song, (s) => { const p = obj(s.phrases); return p ? { ...s, phrases: drop(p, 'songFourBarSec') } : s; });
const lines = (r: Result, change: (line: string) => string): Result => (Array.isArray(r.clips) ? { ...r, clips: r.clips.map((c) => (typeof c === 'string' ? change(c) : c)) } : r);
/** A clip line without its parts that start like this (the parts are joined with " · "; the first says which clip it is). */
const without = (re: RegExp) => (line: string) => { const [head, ...rest] = line.split(' · '); return [head, ...rest.filter((p) => !re.test(p))].join(' · '); };

const STEPS: ReadonlyArray<(r: Result) => Result> = [
  // every 4-bar boundary of the whole song: only for a start other than the suggested one
  (r) => ({ ...r, songs: each(r.songs, withoutFourBar), libraryMusic: each(r.libraryMusic, withoutFourBar), ...(typeof r.songHint === 'string' ? { songHint: r.songHint.replace(/; for any other start, use songFourBarSec/, '') } : {}) }),
  // two shots a phrase are enough to cast from
  (r) => { const s = obj(r.shots); return s ? { ...r, shots: { ...s, results: each(s.results, (x) => ({ ...x, ...(Array.isArray(x.shots) ? { shots: x.shots.slice(0, 2) } : {}), ...(Array.isArray(x.heard) ? { heard: x.heard.slice(0, 2) } : {}) })) } } : r; },
  // the first song is the reel's; the others keep their start
  (r) => { const brief = (song: Result) => inSuggest(song, (s) => ({ musicStart: s.musicStart, ...(s.note ? { note: s.note } : {}) })); return { ...r, songs: each(r.songs, (x, i) => (i ? brief(x) : x)), libraryMusic: each(Array.isArray(r.libraryMusic) ? r.libraryMusic.slice(0, 4) : r.libraryMusic, (x, i) => (i ? brief(x) : x)) }; },
  // long file names: a clip is named by its number
  (r) => lines(r, (l) => l.replace(/^(#\d+ )(.*?)( [\d.]+s (?:video|photo))/, (_, n: string, name: string, tail: string) => n + cut(name, 18) + tail)),
  (r) => lines(r, without(/^cuts at /)),
  (r) => lines(r, without(/^(?:face$|talking )/)),
  (r) => ({ ...r, ...(Array.isArray(r.footageFit) ? { footageFit: r.footageFit.slice(0, 8) } : {}), ...(typeof r.leftOut === 'string' ? { leftOut: cut(r.leftOut, 300) } : {}) }),
  (r) => lines(r, (l) => l.replace(/ \([^()]{30,}\)/g, '')),
  (r) => lines(r, without(/^moving /)),
  (r) => ({ ...drop(r, 'peopleHint'), ...(Array.isArray(r.people) ? { people: r.people.slice(0, 8) } : {}) }),
];

/** The result as it is when it fits, else shortened step by step until it does. */
export function fitStage1<T extends Result>(result: T, max = STAGE1_MAX_CHARS): T {
  let r: Result = result;
  if (stage1Chars(r) <= max) return result;
  const said = 'Some details were left out to keep this answer readable; view_asset_frames shows more of a clip.';
  r = { ...r, shortened: said };
  for (const step of STEPS) {
    r = step(r);
    if (stage1Chars(r) <= max) return r as T;
  }
  // still too long: an equal share of what is left for each clip
  const clips = Array.isArray(r.clips) ? r.clips.length : 0;
  if (clips) {
    // what to cast and what to avoid first, so the cut takes the description
    r = lines(r, (l) => { const [head, ...rest] = l.split(' · '); const first = (p: string) => (/^best @/.test(p) ? 0 : /^(?:sideways|soft\/dark) /.test(p) ? 1 : 2); return [head, ...rest.sort((x, y) => first(x) - first(y))].join(' · '); });
    let share = Math.floor((max - stage1Chars({ ...r, clips: [] })) / clips) - 3;
    for (; share > 40 && stage1Chars(lines(r, (l) => cut(l, share))) > max; share -= 5);
    r = lines(r, (l) => cut(l, Math.max(40, share)));
  }
  return r as T;
}
