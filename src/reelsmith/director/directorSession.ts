// What one director run has learned so far, by project (RS-1214): the shot log from stage 1, the song's suggestion,
// the treatment from stage 2 and the last build, so later stages check against earlier ones without the agent
// sending them back. RS-1222: the parts a later edit needs (the treatment, the last plan and how it was cast, the
// reference and the open defects) are also saved on the reel's black canvas item, so a reload or a new chat starts
// from the director's intent; the shot log is not saved (stage 1 measures it again).
import type { FitLine } from './footageFit';
import type { OpeningChoices } from './openingChoices';
import type { TasteRule } from '../../../shared/reelsmith/taste';
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { Defect } from './critique';
import type { ReferenceProfile } from './reference';
import type { ShotLogClip } from './shotLog';
import type { PeopleOf } from './people';
import type { GroupsSeen } from '../shots/shotEnding';
import type { SoundFinding } from './soundCheck';
import type { Treatment } from './treatment';
import { withReel } from './moveVariety';
import type { BrandKit } from '../../../shared/reelsmith/brandKit';
import type { AnalyzeApi } from '../runRecipe';

export type SongGrid = NonNullable<Awaited<ReturnType<AnalyzeApi['musicGrid']>>>;

export interface DirectorBuildRecord {
  plan: ReelPlan;
  spans: Array<{ from: number; to: number }>;
  builds: number;
  /** each section's clips as cast and the source frame of each shot (RS-1216) */
  clips?: string[][];
  moments?: number[][];
  /** seconds of each shot on the main lane, for the pace check against the reference */
  shotSec?: number[];
  sound?: SoundFinding[];
  /** fix rounds since the critique, and the defects of the last one */
  fixes?: number;
  defects?: Defect[];
  /**
   * RS-1272 (3): this build's id, saved on the canvas with it. A build that timed out for the agent can still finish on
   * the server and land in the session while the timeline keeps the reel before it; the critique then judged the old
   * reel's frames and passed them. The critique and the fix read the id off the timeline before trusting the session.
   */
  buildId?: string;
}

export interface DirectorSession {
  fps: number;
  /**
   * RS-1250/1258: the rate stage 1 chose for an empty timeline (the footage's 60 fps). Stage 1 only decides it and
   * analyses at it; the build switches the timeline. A stage 1 that changed the draft could not follow the live project
   * while it watched the clips, so any change there (an upload finishing, a transcript saved) made the run go stale.
   */
  timelineFps?: number;
  clips: ShotLogClip[];
  /** musicStart: stage 1's suggested song start; a plan that leaves musicStart out is built from it (2026-12-09) */
  /** phraseBeats: reel beats where a 4-bar phrase starts (stage 1's `phrases.fourBar`), for the treatment's title check */
  /** payoffAtBeat (RS-1279): the reel beat where the song's chorus or drop comes in from musicStart; reelSections names them */
  song?: { assetId: string; musicStart?: number; bpm?: number; beatsFor18s?: number; dropAtBeat?: number; phraseBeats?: number[]; payoffAtBeat?: number; reelSections?: string };
  /**
   * The beat grid stage 1 planned each song on, by asset. The song model can finish between the plan and the build, and
   * its beats are not the fast finder's: the plan's musicStart and drop beat would then sit on other seconds.
   */
  songGrids?: Record<string, { src: string; grid: SongGrid }>;
  /** the user named the song second it starts at (stage 1's songFrom): a shot plan's drop does not move it */
  songFromAsked?: boolean;
  treatment?: Treatment;
  /** RS-1217: the reel to match (left out of the clip list); its measurements once stage 1 has watched it */
  reference?: { assetId: string; profile?: ReferenceProfile };
  lastBuild?: DirectorBuildRecord;
  /** RS-1230: the user asked to see the treatment before the build; `waiting` until they answer it */
  askFirst?: boolean;
  gate?: 'waiting' | 'approved';
  /** RS-1239: the brand kit of a promo reel's page (stage 1, when the user named one) */
  brand?: BrandKit;
  /**
   * RS-1267: the plan rules a build was already refused for. A plan that still breaks only these is built, with the
   * violations in its notes, so a rule the footage cannot meet never loops the agent.
   */
  refusedRules?: string[];
  /** shot plans: the user's words as the agent sent them, and the place names already refused once (guessedPlace.ts) */
  shotStory?: string;
  shotPlacesRefused?: string[];
  /** RS-1316: how many builds of this plan were refused */
  refusals?: number;
  /** RS-1270: with more than 60 clips imported, the assetIds of the numbered list stage 1 chose, in its order */
  pool?: string[];
  /** RS-1271 (1): the project's earlier reels, the last one last: each its moves and transitions (moveVariety.ts reelIds) */
  history?: string[][];
  /** RS-1275: the user's taste rules (the profile's, read at stage 1; never saved with the reel) */
  taste?: TasteRule[];
  /** RS-1282: the people across the clips (stage 1), for the build's review */
  people?: PeopleOf;
  /** RS-1328: where the most friends are together (stage 1), for the shot plan's ending */
  groups?: GroupsSeen;
  /** 2026-12-08: what the footage can carry (stage 1's footageFit), for the treatment's kit findings */
  fit?: FitLine[];
  /** what the reel can open on, looked at in stage 1 (openingChoices.ts), for the treatment's findings and the plan rules */
  opening?: OpeningChoices;
}

const sessions = new Map<string, DirectorSession>();

export const directorSession = (projectId: string): DirectorSession | undefined => sessions.get(projectId);

export function updateDirectorSession(projectId: string, patch: Partial<DirectorSession>): DirectorSession {
  const next = { fps: 30, clips: [], ...sessions.get(projectId), ...patch };
  sessions.set(projectId, next);
  return next;
}

/** The analysis client with every song read on the grid stage 1 planned on; other songs, and a replaced file, are read now. */
export function plannedGridApi<T extends Pick<AnalyzeApi, 'musicGrid'>>(api: T, session: Pick<DirectorSession, 'songGrids'> | undefined): T {
  const kept = session?.songGrids;
  if (!kept) return api;
  return { ...api, musicGrid: async (asset, opts) => { const own = kept[asset.id]; return own && own.src === asset.src ? own.grid : api.musicGrid(asset, opts); } };
}

/** The prop on the canvas item that carries the saved run. */
export const DIRECTOR_PROP = 'rsDirector';

export interface SavedDirector {
  v: 1;
  fps: number;
  song?: DirectorSession['song'];
  treatment?: Treatment;
  reference?: DirectorSession['reference'];
  build?: Omit<DirectorBuildRecord, 'plan' | 'spans'> & { plan: ReelPlan; spans: DirectorBuildRecord['spans'] };
  /** the numbered clip list, when it was chosen from more than 60 clips: "#n" in a later fix means the same clip */
  pool?: string[];
  /** the moves of the project's earlier reels, so the next one is not the same reel again */
  history?: string[][];
}

/** What is saved with the reel: everything but the shot log (which is large and measured again). */
export function savedDirector(s: DirectorSession): SavedDirector {
  let build: SavedDirector['build'];
  if (s.lastBuild) {
    const { keep: _replayed, ...plan } = s.lastBuild.plan;
    build = { ...s.lastBuild, plan };
  }
  return { v: 1, fps: s.fps, ...(s.song ? { song: s.song } : {}), ...(s.treatment ? { treatment: s.treatment } : {}), ...(s.reference ? { reference: s.reference } : {}), ...(build ? { build } : {}), ...(s.pool?.length ? { pool: s.pool } : {}), ...(s.history?.length ? { history: s.history } : {}) };
}

/** The timeline holds the session's last build (its canvas carries the same build id), not an older reel. */
export function builtOnTimeline(session: DirectorSession, items: ReadonlyArray<{ props?: Record<string, unknown> }>): boolean {
  const saved = findSavedDirector(items);
  return !!session.lastBuild && !!saved?.build && saved.build.buildId === session.lastBuild.buildId;
}

/** What the critique and the fix say when the session's build never reached the timeline. */
export const NOT_BUILT = 'not built: the timeline does not hold the last plan (its build timed out or was never applied), so its frames would be another reel\'s';

/** The saved run on the timeline (the canvas item of the last director build), if there is one. */
export function findSavedDirector(items: ReadonlyArray<{ props?: Record<string, unknown> }>): SavedDirector | undefined {
  for (const item of items) {
    const saved = item.props?.[DIRECTOR_PROP] as SavedDirector | undefined;
    if (saved && saved.v === 1 && typeof saved.fps === 'number') return saved;
  }
  return undefined;
}

/**
 * The session for a project: the one in memory, or the run saved on its timeline after a reload or in a new chat. The
 * saved build only counts while its canvas is still on the timeline (a reel built since by hand or a recipe has none).
 */
export function restoreDirectorSession(projectId: string, items: ReadonlyArray<{ props?: Record<string, unknown> }>): DirectorSession | undefined {
  const live = sessions.get(projectId);
  const saved = findSavedDirector(items);
  // RS-1233: a project can hold the reel in several shapes, one timeline each; the open timeline's own run wins
  const otherShape = !!saved?.build && !!live?.lastBuild && saved.build.plan.ratio !== live.lastBuild.plan.ratio;
  if ((live?.lastBuild || live?.treatment) && !otherShape) return live;
  if (!saved) return live;
  return updateDirectorSession(projectId, {
    fps: saved.fps, ...(saved.song ? { song: saved.song } : {}), ...(saved.treatment ? { treatment: saved.treatment } : {}),
    ...(saved.reference ? { reference: saved.reference } : {}), ...(saved.build ? { lastBuild: saved.build } : {}), ...(saved.pool?.length ? { pool: saved.pool } : {}),
    ...(saved.history?.length ? { history: saved.history } : {}),
  });
}

/**
 * The project's reels so far, the one in the session or on the timeline included. Stage 1 clears the session's build, so
 * without the reel on the timeline (cleared for the next one) its moves were forgotten and offered again.
 */
export function reelHistory(session: DirectorSession | undefined, items: ReadonlyArray<{ props?: Record<string, unknown> }>): string[][] {
  const saved = findSavedDirector(items);
  const history = session?.history ?? saved?.history ?? [];
  const build = session?.lastBuild ?? saved?.build;
  return build ? withReel(history, build.plan) : history;
}
