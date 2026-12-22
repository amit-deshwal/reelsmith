// reels_find_shots (RS-1256): "which clips show this?" answered by the visual model instead of by squinting at sheets.
// Each line of the story (or each part of the treatment) becomes a vector; the nearest frames of the numbered clips come
// back as ready-to-use "#n@seconds" references. Read-only: it changes nothing on the timeline.
import type { AgentContext } from '../../agent/context';
import { isMomentary, searchMoments, showsOf, type FrameVector } from '../director/shotSearch';
import { anySoundQuery, heardShots, type HeardClip } from '../director/heardSearch';
import { directorSession } from '../director/directorSession';
import { directorVisuals } from './directorTools';
import { projectId, type ReelsDeps } from './reelsTools';

const MAX_QUERIES = 8;
const MAX_QUERY_CHARS = 120;

export async function findShots(args: Record<string, unknown>, ctx: AgentContext, deps: ReelsDeps): Promise<unknown> {
  const raw = Array.isArray(args.queries) ? args.queries : typeof args.query === 'string' ? [args.query] : [];
  const queries = raw.filter((q): q is string => typeof q === 'string').map((q) => q.trim()).filter(Boolean).slice(0, MAX_QUERIES);
  if (!queries.length) return { error: 'queries is required: one to eight short phrases describing what a shot should show, e.g. ["climbing a rock face", "friends laughing at camp"]' };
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
  return {
    ...(partial && covered < visual.length * 0.6 ? { searchUnavailable: `shot search unavailable: the visual model read only ${covered} of ${visual.length} clips. Do not conclude a thing is missing from it; cast from the shot log and the contact sheets.` } : {}),
    results: queries.map((query, i) => {
      const vector = found.queries[i];
      const hits = vector ? searchMoments(frames, vector, { limit, allowed }) : [];
      const ear = byEar(query);
      return {
        query,
        shots: hits.map((h) => { const shows = showsOf(h.match); return { ref: `#${number.get(h.assetId)}@${h.atSec}`, shows: shows === 'sure' && isMomentary(query) ? 'maybe' : shows, match: h.match }; }),
        ...unconfirmed(query, !!hits.length && showsOf(hits[0]!.match) !== 'weak', !!ear.heard),
        ...ear,
        ...(hits.length && showsOf(hits[0]!.match) === 'weak' && !ear.heard
          ? partial
            ? { unsure: `none of the ${covered} clips read shows this; ${unread.length} were not read (${unread.slice(0, 10).join(', ')}${unread.length > 10 ? ', …' : ''}): look for it on their contact sheet cells before leaving it out` }
            : { none: 'nothing in the footage shows this: leave it out, show it with a graphic, or ask the user which clip does' }
          : {}),
      };
    }),
    clipsRead: `${covered} of ${visual.length}`,
    note: 'shows: sure = the frame clearly shows it; maybe = close, check the contact sheet cell before using it; weak = it does not. Use "ref" as it is in a section\'s clips. One result per clip, so the results are different shots. "heard" refs are where the clip\'s own sound has it (start just before it): with naturalSound it is heard too.',
  };
}

/** The numbered clips' analysis from the project's last stage 1 (the sounds in them), in the listed order. */
function sessionHeardClips(ctx: AgentContext, ids: readonly string[]): HeardClip[] {
  const byId = new Map((directorSession(projectId(ctx))?.clips ?? []).flatMap((c) => (c.features?.assetId ? [[c.features.assetId, c.features] as const] : [])));
  return ids.map((id, i) => ({ n: i + 1, features: byId.get(id) ?? null }));
}
