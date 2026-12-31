// reels_find_shots (RS-1256): "which clips show this?" answered by the visual model instead of by squinting at sheets.
// Each line of the story (or each part of the treatment) becomes a vector; the nearest frames of the numbered clips come
// back as ready-to-use "#n@seconds" references. Read-only: it changes nothing on the timeline.
import type { AgentContext } from '../../agent/context';
import type { ClipCheckAnswer, ClipCheckAsk } from '../../../shared/reelsmith/clipCheck';
import { isMomentary, searchMoments, showsOf, type FrameVector, type ShotHit } from '../director/shotSearch';
import { anySoundQuery, heardShots, type HeardClip } from '../director/heardSearch';
import { directorSession } from '../director/directorSession';
import { directorVisuals } from './directorTools';
import { projectId, type ReelsDeps } from './reelsTools';

import { MAX_QUERIES, MAX_QUERY_CHARS } from './directorOptions';
/** How long the shot checker may take over a search; stage 1 gives it what is left of its own time (`withinMs`). */
const CHECK_MS = 25_000;
/** Less than this and the checker is not asked: reading the frames and loading it take up to 6 s. */
const CHECK_LEAST_MS = 9_000;

/** An action is looked for in this many of the best clips: a pool with people in it can outrank the clip with the jump. */
const ACTION_CLIPS = 3;
/** The least match worth a look for an action (a real jump into a pool scored 0.092, clips without water under 0.055). */
const ACTION_LEAST = 0.07;
const MAX_ASKS = 12;

/**
 * RS-1332: a second look, frames in order, where a still leaves it open: an action over in a moment (along the best few
 * clips) and a "maybe" (around the best match). Answers by phrase, then by place in its hits; an answer that settles
 * nothing is left out. Empty when the checker is not installed or there is no time for it.
 */
async function checkedHits(queries: readonly string[], hits: readonly ShotHit[][], visual: ReadonlyArray<{ id: string; src: string; kind: string }>, deps: ReelsDeps, ms: number): Promise<Array<Map<number, ClipCheckAnswer>>> {
  const out = queries.map(() => new Map<number, ClipCheckAnswer>());
  if (!deps.api.checkClips || ms < CHECK_LEAST_MS) return out;
  const asks = queries.flatMap((phrase, i) => (hits[i] ?? []).slice(0, ACTION_CLIPS).flatMap((hit, k): Array<{ i: number; k: number; ask: ClipCheckAsk }> => {
    const clip = visual.find((a) => a.id === hit.assetId);
    if (!clip) return [];
    const scan = isMomentary(phrase) && clip.kind === 'video';
    if (scan ? hit.match < ACTION_LEAST : k > 0 || showsOf(hit.match) !== 'maybe') return [];
    return [{ i, k, ask: { src: clip.src, phrase, atSec: hit.atSec, ...(scan ? { scan } : {}) } }];
  })).sort((a, b) => a.k - b.k).slice(0, MAX_ASKS);
  if (!asks.length) return out;
  const gone = new AbortController();
  const timer = setTimeout(() => gone.abort(), ms);
  const answers = await deps.api.checkClips(asks.map((a) => a.ask), ms, gone.signal).catch(() => null);
  clearTimeout(timer);
  if (Array.isArray(answers)) answers.forEach((a, n) => { if (!('error' in a) && (a.yes || !a.partly)) out[asks[n]!.i]!.set(asks[n]!.k, a); });
  return out;
}

export async function findShots(args: Record<string, unknown>, ctx: AgentContext, deps: ReelsDeps): Promise<unknown> {
  const raw = Array.isArray(args.queries) ? args.queries : typeof args.query === 'string' ? [args.query] : [];
  const queries = raw.filter((q): q is string => typeof q === 'string').map((q) => q.trim()).filter(Boolean).slice(0, MAX_QUERIES);
  if (!queries.length) return { error: 'queries is required: one to eight short phrases describing what a shot should show, e.g. ["climbing a rock face", "friends laughing at camp"]' };
  const until = Date.now() + (typeof args.withinMs === 'number' ? args.withinMs : Infinity);
  const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.max(1, Math.min(8, Math.round(args.limit))) : 4;
  const visual = directorVisuals(ctx);
  if (!visual.length) return { error: 'No clips are imported yet.' };
  // RS-1285: phrases naming a sound ("friends laughing") are also answered from the clips' own sound (stage 1's analysis;
  // stage 1 itself passes the clips it has just read, as `heardClips`)
  const heardClips = Array.isArray(args.heardClips) ? args.heardClips as HeardClip[] : sessionHeardClips(ctx, visual.map((a) => a.id));
  const byEar = (query: string) => { const heard = heardShots(query, heardClips, limit); return heard.length ? { heard } : {}; };
  // an action over in a moment: a still shows the place, and a splash is a swim as often as a jump (the Goa pool clip #18
  // has five splashes and no jump)
  const unconfirmed = (query: string, seen: boolean, heard: boolean) => (isMomentary(query) && (seen || heard)
    ? { unseen: `the ${seen ? 'place matches' : 'sound matches'}, the action is not confirmed (${seen ? 'stills only' : 'by ear only'}${seen && heard ? '; the sound does not prove it either' : ''}): unless a sheet cell shows it happening, do not build the signature or a line on it` } : {});
  const earOnly = (why: string) => (anySoundQuery(queries) && queries.some((q) => heardShots(q, heardClips, 1).length)
    ? { results: queries.map((query) => { const ear = byEar(query); return { query, shots: [], ...ear, ...unconfirmed(query, false, !!ear.heard) }; }), note: `${why} Only what is heard is answered: "heard" refs start just before the sound.` }
    : { error: `${why} Pick from the shot log and the contact sheets.` });
  if (!deps.semantic) return earOnly('The visual model is not available here.');
  const found = await deps.semantic(projectId(ctx), visual, queries.map((q) => q.slice(0, MAX_QUERY_CHARS))).catch(() => null);
  if (!found || !found.frames.length) return earOnly('The visual model is not installed or has not read these clips yet (Settings, model packs).');
  const number = new Map(visual.map((a, i) => [a.id, i + 1]));
  const allowed = new Set(visual.map((a) => a.id));
  const frames: FrameVector[] = found.frames;
  const covered = new Set(frames.filter((f) => allowed.has(f.assetId)).map((f) => f.assetId)).size;
  // RS-1272 (1): a search over part of the clips cannot say a thing is not in the footage (run A said "no clear sea
  // footage" while the unread sea clip #12 was in the list)
  const partial = covered < visual.length;
  const unread = partial ? visual.flatMap((a, i) => (frames.some((f) => f.assetId === a.id) ? [] : [`#${i + 1}`])) : [];
  const allHits = queries.map((_, i) => { const vector = found.queries[i]; return vector ? searchMoments(frames, vector, { limit, allowed }) : []; });
  const checked = await checkedHits(queries, allHits, visual, deps, Math.min(CHECK_MS, until - Date.now()));
  return {
    ...(partial && covered < visual.length * 0.6 ? { searchUnavailable: `shot search unavailable: the visual model read only ${covered} of ${visual.length} clips. Do not conclude a thing is missing from it; cast from the shot log and the contact sheets.` } : {}),
    results: queries.map((query, i) => {
      const hits = allHits[i]!;
      const ear = byEar(query);
      const looks = checked[i]!, action = isMomentary(query);
      const clipOf = (h: ShotHit) => `#${number.get(h.assetId)}`;
      const seenAt = [...looks.keys()].find((k) => looks.get(k)!.yes);
      // the best match was looked at and settled, or another clip shows it
      const settled = seenAt ?? (looks.has(0) ? 0 : undefined);
      const shots = hits.map((h, k) => {
        const shows = showsOf(h.match), look = looks.get(k);
        return { ref: `${clipOf(h)}@${action && look?.yes ? look.fromSec ?? h.atSec : h.atSec}`, shows: look ? (look.yes ? 'sure' : 'weak') : shows === 'sure' && action ? 'maybe' : shows, match: h.match };
      });
      return {
        query,
        // what was seen happening comes first
        shots: seenAt ? [shots[seenAt]!, ...shots.filter((_, k) => k !== seenAt)] : shots,
        ...(settled !== undefined ? { looked: lookedText(looks.get(settled)!, clipOf(hits[settled]!), action) } : unconfirmed(query, !!hits.length && showsOf(hits[0]!.match) !== 'weak', !!ear.heard)),
        ...ear,
        ...(hits.length && showsOf(hits[0]!.match) === 'weak' && !ear.heard && seenAt === undefined
          ? partial
            ? { unsure: `none of the ${covered} clips read shows this; ${unread.length} were not read (${unread.slice(0, 10).join(', ')}${unread.length > 10 ? ', …' : ''}): look for it on their contact sheet cells before leaving it out` }
            : { none: 'nothing in the footage shows this: leave it out, show it with a graphic, or ask the user which clip does' }
          : {}),
      };
    }),
    clipsRead: `${covered} of ${visual.length}`,
    note: 'shows: sure = the frame clearly shows it; maybe = close, check the contact sheet cell before using it; weak = it does not. Use "ref" as it is in a section\'s clips. One result per clip, so the results are different shots. "looked" is a second look at the best match by a model that sees the frames in order: trust it over the match. "heard" refs are where the clip\'s own sound has it (start just before it): with naturalSound it is heard too.',
  };
}

function lookedText(a: ClipCheckAnswer, clip: string, action: boolean): string {
  const said = a.said.replace(/^(?:yes|no)\b[\s.,:]*/i, '').slice(0, 140);
  if (!a.yes) return `a second look at ${clip} says it does not show this${said ? ` ("${said}")` : ''}: do not build the signature or a line on it`;
  return action && a.toSec !== undefined ? `seen in ${clip} between ${a.fromSec} and ${a.toSec} s (it can start a little earlier): check those frames for the exact start` : `a second look at ${clip} confirms it`;
}

/** The numbered clips' analysis from the project's last stage 1 (the sounds in them), in the listed order. */
function sessionHeardClips(ctx: AgentContext, ids: readonly string[]): HeardClip[] {
  const byId = new Map((directorSession(projectId(ctx))?.clips ?? []).flatMap((c) => (c.features?.assetId ? [[c.features.assetId, c.features] as const] : [])));
  return ids.map((id, i) => ({ n: i + 1, features: byId.get(id) ?? null }));
}
