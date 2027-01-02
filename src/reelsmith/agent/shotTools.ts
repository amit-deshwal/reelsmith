// RS-1320: the rewritten director's two tools. reels_find_objects looks for the things a join could hang on;
// reels_shots_build turns a shot plan into the reel and shows the agent what each join looks like.
import type { AgentContext } from '../../agent/context';
import type { AtomicAction } from '../../editor/reducerActions';
import type { MediaAsset } from '../../editor/types';
import { BLACK, parseShotPlan, type ShotPlan } from '../../../shared/reelsmith/shotPlan';
import { RATIO_SIZES, type RatioId } from '../../../shared/reelsmith/ratios';
import { directorSession, updateDirectorSession, plannedGridApi } from '../director/directorSession';
import { guessedShotPlaces } from '../director/guessedPlace';
import { songReportLine } from '../exportMusic';
import { findPeople, lookAtShot } from '../director/pageLooks';
import { lintReel } from '../reelLint';
import { buildShots, type ShotBuild } from '../shots/buildShots';
import { framePicks } from '../shots/framePicks';
import { copyNotes } from '../shots/wordNotes';
import { libraryMusic } from './directorOptions';
import { frameSheets } from './directorRepairTools';
import { applyTimelineFps, directorVisuals, resolveClipRef } from './directorTools';
import { commit, projectId, type ReelsDeps } from './reelsTools';
import { savedShotPlan } from './shotReel';

const MAX_LOOKS = 24;
/** The tool call ends at 180 s; past this the build goes on and the next call with the same plan picks it up. */
export const SHOTS_WAIT_MS = 140_000;
const NO_MODEL = 'The object model is not installed, so joins on things cannot be made: ask the user to install it (Director box, Object effects), or use cut, card and whip joins and no things.';

const words = (b: readonly number[]) => ({ box: b.map((v) => Math.round(v * 100) / 100), size: `${Math.round(b[2]! * b[3]! * 100)}% of the picture` });

export async function findObjectsTool(args: Record<string, unknown>, ctx: AgentContext, deps: ReelsDeps): Promise<unknown> {
  const visual = directorVisuals(ctx);
  const raw = (Array.isArray(args.looks) ? args.looks : []) as Array<{ ref?: unknown; things?: unknown }>;
  const looks: Array<{ ref: string; src: string; atSec: number; phrases: string[] }> = [];
  for (const l of raw.slice(0, MAX_LOOKS)) {
    const ref = String(l?.ref ?? ''), id = resolveClipRef(ref, visual);
    const phrases = (Array.isArray(l?.things) ? l.things : []).filter((t): t is string => typeof t === 'string' && !!t.trim()).slice(0, 4);
    const asset = id ? visual.find((a) => a.id === id.split('@')[0]) : undefined;
    if (!asset || !phrases.length) return { error: `looks: "${ref}" needs a clip from the list (#1-#${visual.length}, with a second) and one to four things` };
    looks.push({ ref, src: asset.src, atSec: Number(id!.split('@')[1] ?? 0) || 0, phrases });
  }
  if (!looks.length) return { error: 'looks is required: [{ "ref": "#5@0.5", "things": ["round sign"] }]' };
  if (!deps.api.lookFor) return { error: NO_MODEL };
  const seen = await deps.api.lookFor(looks.map(({ src, atSec, phrases }) => ({ src, atSec, phrases })));
  if ('error' in seen) return { error: /not installed/.test(seen.error) ? NO_MODEL : seen.error };
  return {
    looks: looks.map((l, i) => ({ ref: l.ref, things: l.phrases.map((p) => {
      const best = seen[i]!.filter((s) => s.phrase === p);
      return best[0] && best[0].score >= 0.3 ? { thing: p, sure: Math.round(best[0].score * 100) / 100, ...words(best[0].box), ...(best[1] && best[1].score >= 0.3 ? { another: words(best[1].box) } : {}) } : { thing: p, notFound: true };
    }) })),
    note: 'A match zoom wants two things of like shape, both clear of the edges, each about 10% of the picture or more (smaller ones go soft when the zoom fills the frame with them). A shot inside a thing wants a flat face (sign, screen, mirror, window) over 1%. A pop-in wants one whole thing, 10-70%. Pass a box when `another` could be meant.',
  };
}

const running = new Map<string, Promise<ShotBuild | { error: string }>>();

/** A build, or the one already running for the same key: a second call picks up what the first did not wait for. */
async function buildOnce(key: string, start: () => Promise<ShotBuild>): Promise<ShotBuild | { error: string } | 'late'> {
  const job = running.get(key) ?? start().catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
  running.set(key, job);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const built = await Promise.race([job, new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), SHOTS_WAIT_MS); })]).finally(() => clearTimeout(timer));
  if (built !== 'late') running.delete(key);
  return built;
}

/** Whether a join, word, accent or layer of the plan hangs on a thing, so the object model is needed. */
const wantsThings = (plan: ShotPlan): boolean => plan.shots.some((s) => s.stay || s.text?.behind || (s.join && !['cut', 'card', 'whip', 'torn', 'brush'].includes(s.join.type)) || s.accents?.some((a) => a.on || a.around)) || !!plan.words?.some((w) => w.behind) || !!plan.layers?.some((l) => l.thing);

/** RS-1333: the shot-plan reel on this timeline in another shape, as a new timeline next to it (reels_director_reshape). */
export async function reshapeShotReel(ratio: RatioId, ctx: AgentContext, deps: ReelsDeps): Promise<unknown> {
  const state = ctx.getState(), doc = ctx.getDoc(), id = projectId(ctx), fps = state.fps;
  const plan = savedShotPlan(state.items);
  if (!plan) return { error: 'There is no shot-plan reel on this timeline.' };
  if (plan.ratio === ratio) return { error: `This reel is already ${ratio}.` };
  if (!ctx.commands.createTimeline) return { error: 'New timelines cannot be made here.' };
  const assets = doc.assets ?? [], gone = [...new Set([...plan.shots, ...(plan.layers ?? [])].map((s) => s.clip.split('@')[0]!).filter((c) => c !== BLACK && !assets.some((a) => a.id === c)))];
  if (gone.length) return { error: `${gone.length} clip${gone.length === 1 ? '' : 's'} of this reel ${gone.length === 1 ? 'is' : 'are'} no longer in the project, so it cannot be laid out again. Nothing was made.` };
  if (wantsThings(plan) && !deps.api.trackObjects) return { error: NO_MODEL };
  // from the same song second, whatever this chat knows of the song
  const song = plan.music ? state.items.find((i) => i.kind === 'audio' && i.sourceAssetId === plan.music && i.startFrame === 0) : undefined;
  ctx.onToolProgress?.(`Making the ${ratio} version`);
  const songAt = song ? (song.srcInFrame ?? 0) / fps : undefined;
  const built = await buildOnce(JSON.stringify([id, fps, plan, ratio, songAt]), () => buildShots(deps.api, deps.api.trackObjects ?? (async (r) => r.map(() => ({ error: NO_MODEL }))), { plan, assets, fps, onProgress: ctx.onToolProgress, findPeople, look: lookAtShot, reshape: { ratio, ...(songAt !== undefined ? { songAt } : {}) } }));
  if (built === 'late') return { building: 'still laying the shots out; nothing changed yet', next: 'Call this tool again at once with the same ratio.' };
  if ('error' in built) return built;
  // made only now: a build that fails or is still going leaves no empty timeline behind
  const from = doc.timelines.find((t) => t.id === doc.activeTimelineId)?.name ?? 'Reel', name = `${from} ${ratio}`;
  ctx.commands.createTimeline({ name, ...RATIO_SIZES[ratio], activate: true });
  commit(ctx, built.action.actions, built.action.label ?? 'Director: build reel');
  const looked = await frameSheets(framePicks({ fps, ...built.report }), fps, ctx), lint = lintReel(ctx.getState());
  return {
    ...(looked.images.length ? { __images: looked.images } : {}),
    ok: true, ratio, timeline: `${name} (new, now open; the ${plan.ratio} reel is unchanged)`, seconds: Math.round(built.report.seconds * 10) / 10, shots: built.report.shots.length,
    notes: built.messages.slice(0, 12), frames: looked.sheets, ...(looked.error ? { framesError: looked.error } : {}),
    lint: { errors: lint.errors, issues: lint.issues.slice(0, 6).map((x) => x.message) },
    next: 'Judge these frames for this shape: can each line be read, is a face covered or cut off, does a card or cut-out leave the frame? The shots, joins and lines are right already. Fix a place or size with reels_shots_build on this timeline (no plan: it returns this version\'s plan; send the whole plan back). Edits made by hand on the first reel are not in this one: say so if there were any. Then finish: review_edit_session if you opened an edit session, and one line to the user.' + songReportLine(ctx.getState()),
  };
}

export async function shotsBuildTool(args: Record<string, unknown>, ctx: AgentContext, deps: ReelsDeps): Promise<unknown> {
  const state = ctx.getState();
  const saved = savedShotPlan(state.items);
  if (!args.plan) return saved ? { plan: saved, next: 'Change what the user asked for and send the whole plan back.' } : { error: 'plan is required (there is no reel of this kind on the timeline)' };
  const parsed = parseShotPlan(args.plan);
  if (!parsed.ok) return { error: `The plan is not valid: ${parsed.errors.join('; ')}` };
  const plan = structuredClone(parsed.plan);
  if (state.items.length && !saved && args.replaceTimeline !== true) return { error: 'The timeline already has items and building replaces it. Ask the user, then call again with replaceTimeline true (one undo step restores it).' };
  const visual = directorVisuals(ctx), bad: string[] = [];
  [...plan.shots, ...(plan.layers ?? [])].forEach((s) => {
    if (s.clip === BLACK) return;
    const r = resolveClipRef(s.clip, visual) ?? (visual.some((a) => a.id === s.clip.split('@')[0]) ? s.clip : null);
    if (r) s.clip = r; else bad.push(s.clip);
  });
  if (bad.length) return { error: `no clip ${bad.join(', ')} (the list has #1-#${visual.length})` };
  const id = projectId(ctx), session = directorSession(id);
  // a place the user never named is refused once; names already on the reel stay
  const story = typeof args.story === 'string' && args.story.trim() ? args.story : session?.shotStory;
  const refused = session?.shotPlacesRefused ?? [];
  const onReel = saved ? guessedShotPlaces(saved, '') : [];
  const guessed = guessedShotPlaces(plan, story ?? '').filter((n) => !refused.includes(n) && !onReel.includes(n));
  if (story) updateDirectorSession(id, { shotStory: story });
  if (guessed.length) {
    if (!story) return { error: `The plan names a place (${guessed.join(', ')}): send \`story\`, the user's own words copied exactly, with the plan.` };
    updateDirectorSession(id, { shotPlacesRefused: [...refused, ...guessed] });
    return { error: `A place the user never named is on screen: ${guessed.map((n) => `"${n}"`).join(', ')}. Name only places the user named: use theirs, a time or a day instead, and ask them for the name in your report.` };
  }
  // first: the clips' lengths are counted in the timeline's frames (read before a switch to 60 fps, every clip looked half as long)
  applyTimelineFps(ctx, session?.timelineFps);
  const assets = [...(ctx.getDoc().assets ?? [])];
  let added: MediaAsset | undefined, songFallback: number | undefined;
  if (plan.music) {
    const want = plan.music.toLowerCase();
    const song = [...assets.filter((a) => a.kind === 'audio'), ...libraryMusic(ctx)].find((a) => a.id.toLowerCase() === want || a.name.toLowerCase() === want);
    if (!song) return { error: `unknown music ${JSON.stringify(plan.music)}; use a song assetId from reels_director_options` };
    if (!assets.some((a) => a.id === song.id)) { assets.push(song); added = song; }
    plan.music = song.id;
    if ((plan.musicStart === undefined || plan.musicStart === 'drop') && session?.song?.assetId === song.id && typeof session.song.musicStart === 'number') {
      // with a drop the song is started so its lift falls there; stage 1's own suggestion is only for when it finds none
      if (plan.musicStart === undefined && (session.songFromAsked || !plan.shots.some((s) => s.part === 'drop'))) plan.musicStart = session.song.musicStart;
      else songFallback = session.song.musicStart;
    }
  }
  if (wantsThings(plan) && !deps.api.trackObjects) return { error: NO_MODEL };
  const fps = ctx.getState().fps;
  const built = await buildOnce(JSON.stringify([id, fps, plan, songFallback]), () => buildShots(plannedGridApi(deps.api, session), deps.api.trackObjects ?? (async (r) => r.map(() => ({ error: NO_MODEL }))), { plan, assets, fps, onProgress: ctx.onToolProgress, findPeople, look: lookAtShot, ...(songFallback !== undefined ? { songFallback } : {}), ...(session?.groups ? { groups: session.groups } : {}), ...(session?.people?.sideways ? { sideways: session.people.sideways } : {}), ...(session?.opening?.refs.length ? { openers: session.opening.refs.flatMap((ref) => resolveClipRef(ref, visual) ?? []) } : {}) }));
  if (built === 'late') return { building: 'still following the things the joins hang on', next: 'Call reels_shots_build again at once with exactly the same plan.' };
  if ('error' in built) return built;
  // for whoever works on the build's speed
  console.info('reels_shots_build ms', JSON.stringify(built.report.ms));
  commit(ctx, [...(added ? [{ type: 'addAsset', asset: added } as AtomicAction] : []), ...built.action.actions], built.action.label ?? 'Director: build reel');
  // the reel the older tools would fix is gone from the timeline
  if (session?.lastBuild) updateDirectorSession(id, { lastBuild: undefined });
  const { shots, joins, seconds } = built.report;
  const looked = await frameSheets(framePicks({ fps, ...built.report }), fps, ctx);
  const lint = lintReel(ctx.getState()), { drop, musicStartSec } = built.report, notes = [...built.messages.slice(0, 13), ...copyNotes(plan, story)].slice(0, 16);
  return {
    ...(looked.images.length ? { __images: looked.images } : {}),
    ok: true, seconds: Math.round(seconds * 10) / 10, shots: shots.length, joins: joins.map((j) => `shot ${j.shot}: ${j.type}${j.asked ? ` (${j.asked})` : ''}`),
    ...(plan.music ? { song: { startsAtSec: Math.round(musicStartSec * 100) / 100, ...(drop ? { dropAtReelSec: Math.round(drop.reelSec * 10) / 10, dropAtSongSec: Math.round(drop.songSec * 10) / 10, risesAtDrop: drop.rises } : {}) } } : {}),
    notes: notes.map((m) => visual.reduce((t, a, i) => t.replaceAll(a.id, `#${i + 1}`), m)), frames: looked.sheets, ...(looked.error ? { framesError: looked.error } : {}),
    lint: { errors: lint.errors, issues: lint.issues.slice(0, 6).map((x) => x.message) },
    next: 'Look at each join: is the right thing cut out, do the two things meet? At each line and layer: can the words be read, is a face covered? Follow the notes. Fix what fails by sending the whole plan again (two more rounds at most). When nothing is wrong, call review_edit_session if you opened an edit session (nothing reaches the timeline until it returns applied), then report in at most three short lines.' + songReportLine(ctx.getState()),
  };
}
