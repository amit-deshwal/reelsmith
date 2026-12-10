// Director mode tools (RS-1201): the agent reads the moves catalogue with the project's media in one call, then builds
// the reel from its own plan (sections of moves, clips, lines) in one more, as one undo step. Stage 1 (watching the
// footage) is in directorOptions.ts and re-exported here.
import { parsePlan, type ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { AgentContext } from '../../agent/context';
import type { AtomicAction } from '../../editor/reducerActions';
import type { MediaAsset } from '../../editor/types';
import { framesAllowed } from '../framePrivacy';
import { runRecipe } from '../runRecipe';
import { defaultValues } from '../setupForm';
import { directorRecipe, resolvePlanSections } from '../director/assembleDirector';
import { adoptCustomGraphics } from '../director/customGraphics';
import { commit, projectId, type ReelsDeps } from './reelsTools';
import { reviewDirectorPlan } from '../director/review';
import { peopleFindings } from '../director/people';
import { pickFindings } from '../director/pickAudit';
import { finishDirectorActions, sectionSpans, stampDirector } from '../director/finishBuild';
import { lintReel } from '../reelLint';
import { execFramesTool } from '../../agent/tools/frames-tool';
import type { ClipFeatures } from '../assembler/scoring';
import { directorSession, restoreDirectorSession, savedDirector, updateDirectorSession } from '../director/directorSession';
import { PLAN_BRIEF, checkTreatment, parseTreatment, treatmentCard, treatmentIds } from '../director/treatment';
import { catalogKind, catalogSlice } from '../director/catalogText';
import { soundCheck } from '../director/soundCheck';
import { motionRuleText } from '../director/motionRules';
import { missingThings } from '../director/storyThings';
import type { Defect } from '../director/critique';
import { songMap } from '../director/songMap';
import { heroSection, namedSections, reelSections } from '../director/songSections';
import { songReportLine } from '../exportMusic';
import { brandAction, brandWords } from '../../../shared/reelsmith/brandKit';
import { resolveVoiceover } from './directorVoiceover';
import { resolveLyrics } from './directorLyrics';
import { songVocalStarts } from './directorVocals';
import { directorVisuals, libraryMusic, songGrid, tempo, within } from './directorOptions';
import { HISTORY_MAX } from '../director/moveVariety';
import { parseBrief, validatePlan, violationText, type PlanBrief, type PlanViolation } from '../director/validatePlan';
import { unusedClips, unusedClipsNote } from '../director/unusedClips';
import { behindTextCount, behindTextNote } from '../director/behindCount';
import { showsGroup, showsPeople } from './clipPeople';
import { behindViolation, openingMoment } from '../director/seenFromBehind';
import { isEmptyView, showsSomeone } from '../director/endsCheck';
export { directorOptions, directorVisuals, footageRateFor, sheetSamples, songSuggestion, warmShotTagsFor, type FindShots } from './directorOptions';
const VISUAL = new Set(['video', 'image']);
const secs = (frames: number, fps: number) => Math.round((frames / fps) * 10) / 10;

/** The build's first step: the rate stage 1 chose, while nothing is placed yet (the editor locks it after that). */
function applyTimelineFps(ctx: AgentContext, want: number | undefined): void {
  if (!want || ctx.getState().fps === want || ctx.getState().items.length) return;
  ctx.commands.setProjectFps(want);
}

/** "#7" / "#7@4.5" → that clip's assetId (keeping the @start); anything else unchanged. */
export function resolveClipRef(ref: string, visual: readonly Pick<MediaAsset, 'id'>[]): string | null {
  const m = /^#(\d+)(@[\d.]+)?$/.exec(ref.trim());
  if (!m) return ref;
  const a = visual[Number(m[1]) - 1];
  return a ? `${a.id}${m[2] ?? ''}` : null;
}

/**
 * RS-1272 (2): the build answers inside the tool call's 180 s. Three Goa builds in a row and a fix came back `cancelled`
 * ("timed out before a terminal result was received") with no reason, and the agent guessed the 3D moves were to blame.
 * What a build waits on longest is the clip analysis (the browser's face finding, the visual model's reading); both are
 * cached by promise, so the build waits for them this long, then answers `building` with what it is waiting for, and
 * the next call with the same plan picks them up where they are. After two such answers it builds with what there is.
 */
// 60 s: a build itself takes up to ~105 s on 26 clips (run A, 2026-12-08), and the tool call ends at 180 s
export const BUILD_WAIT = { analysisMs: 60_000, maxWaits: 2 };
const buildWaits = new Map<string, number>();

/** How long a late build waits for one clip's faces before it builds on the clip's measurements alone. */
export const LATE_CLIP_MS = 4_000;

/** The analysis client for a build whose waits are spent: a clip whose faces are still being found is read without them. */
export function boundedAnalysis<T extends { clipFeatures: (a: MediaAsset, fps: number) => Promise<ClipFeatures | null>; clipMeasure?: (a: MediaAsset, fps: number) => Promise<ClipFeatures | null> }>(api: T, ms = LATE_CLIP_MS): T {
  if (!api.clipMeasure) return api;
  const measure = api.clipMeasure;
  return {
    ...api,
    clipFeatures: (a: MediaAsset, fps: number) => {
      const full = api.clipFeatures(a, fps);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), ms); });
      return Promise.race([full, late]).then((r) => (r === 'late' ? measure(a, fps) : r)).finally(() => clearTimeout(timer));
    },
  };
}

/** Wait for the analysis the build reads (all of it cached); undefined when ready, else what is still running. */
async function analysisReady(id: string, visual: readonly MediaAsset[], deps: ReelsDeps, fps: number, budgetMs: number): Promise<string | undefined> {
  if (!deps.api?.clipFeatures) return undefined;
  const videos = visual.filter((a) => a.kind === 'video');
  let next = 0;
  let done = 0;
  const clips = Promise.all(Array.from({ length: Math.min(3, videos.length) }, async () => {
    while (next < videos.length) { await deps.api.clipFeatures(videos[next++]!, fps).catch(() => null); done += 1; }
  }));
  const load = deps.shotTags?.(id);
  let tagsDone = !load;
  const tags = load ? load([...visual]).catch(() => null).finally(() => { tagsDone = true; }) : Promise.resolve(null);
  if (await within(Promise.all([clips, tags]), budgetMs)) return undefined;
  return [done < videos.length ? `the people in ${videos.length - done} of ${videos.length} clips` : '', tagsDone ? '' : 'what the shots show (the visual model reading the clips)'].filter(Boolean).join(' and ') || undefined;
}

/** What one build left behind, for the build, the critique and the fix to report from. */
export interface BuildOutcome {
  plan: ReelPlan;
  spans: Array<{ from: number; to: number }>;
  seconds: number;
  clipsUsed: number;
  /** RS-1273 (1): the clips left out, with a reason each (the first 24) */
  unusedClips: { count: number; clips?: string[] };
  notes: string[];
  added?: MediaAsset;
  findings: ReturnType<typeof reviewDirectorPlan>;
  lint: ReturnType<typeof lintReel>;
  builds: number;
}

/**
 * Validate, build and commit a plan as one undo step; record the build in the director session and save the run on
 * the reel (RS-1222). Shared by reels_director_build and reels_director_fix, which only report differently.
 */
export async function runBuild(args: Record<string, unknown>, ctx: AgentContext, deps: ReelsDeps): Promise<BuildOutcome | { error: string } | { building: string }> {
  const startedAt = Date.now();
  const steps: string[] = [];
  let lap = startedAt;
  const step = (name: string) => { const now = Date.now(); steps.push(`${name} ${((now - lap) / 1000).toFixed(1)} s`); lap = now; };
  const parsed = parsePlan(args.plan);
  if (!parsed.ok) return { error: `The plan is not valid: ${parsed.errors.join('; ')}` };
  const plan = parsed.plan;
  const id = projectId(ctx);
  const session = restoreDirectorSession(id, ctx.getState().items as never);
  // RS-1219: the treatment's tone sets how things move unless the plan names its own
  if (!plan.tone && session?.treatment) plan.tone = session.treatment.tone;
  // RS-1249: a shot list is built as written
  if (plan.shotList === undefined && session?.treatment?.shotList) plan.shotList = true;
  if (Array.isArray(args.keep)) plan.keep = args.keep as ReelPlan['keep'];
  // catalogue mistakes come back at once, before the clip analysis the build waits on
  // (a custom graphic already on the timeline from an earlier session is picked up again)
  adoptCustomGraphics(ctx.getState().items as never);
  const problems: string[] = [];
  // RS-1258: what the check repaired (a clamped value, a param left out) is reported with the build, not refused
  const repaired: string[] = [];
  resolvePlanSections(plan, repaired, problems);
  if (problems.length) return { error: `The plan has problems: ${problems.join('; ')}` };
  // RS-1230: with "show me the plan first", nothing is built until the user has answered the treatment card
  if (session?.askFirst && session.gate === 'waiting') {
    const said = typeof args.approvedBy === 'string' ? args.approvedBy.trim() : '';
    if (!said) return { error: 'The user asked to approve the treatment first. Show them the card from reels_director_treatment and wait for their reply; then build with approvedBy set to their words.' };
    updateDirectorSession(id, { gate: 'approved' });
  }
  // RS-1258: the footage rate stage 1 chose takes effect here, inside the build's own draft
  applyTimelineFps(ctx, session?.timelineFps);
  const state = ctx.getState();
  if (state.items.length > 0 && args.replaceTimeline !== true) return { error: 'The timeline already has items and building replaces it. Ask the user, then call again with replaceTimeline true (one undo step restores it).' };
  const assets = [...(ctx.getDoc().assets ?? [])];
  let added: MediaAsset | undefined;
  if (plan.music) {
    const want = plan.music.toLowerCase();
    const hit = [...assets.filter((a) => a.kind === 'audio'), ...libraryMusic(ctx)].find((a) => a.id.toLowerCase() === want || a.name.toLowerCase() === want);
    if (!hit) return { error: `unknown music ${JSON.stringify(plan.music)}; use a song assetId from reels_director_options` };
    if (!assets.some((a) => a.id === hit.id)) { assets.push(hit); added = hit; }
    plan.music = hit.id;
    // 2026-12-09: no musicStart plays from stage 1's suggestion, which its phrase, drop and payoff beats count from
    if (plan.musicStart === undefined && session?.song?.assetId === hit.id && typeof session.song.musicStart === 'number') plan.musicStart = session.song.musicStart;
  }
  // RS-1267: the plan against the brief, before the voiceover, the lyrics and the clip analysis the build waits on
  const violations = await checkPlan(plan, ctx, deps, assets, session?.treatment?.brief);
  // a fix round repairs a reel that was built already: how plain its arc is was settled then
  // RS-1273: a fix the user asked for in their own words is their timing: its rule breaks go in the notes, not a refusal
  // (the session that remembered a refusal is rebuilt from the reel on every fix, so each one paid a refused call)
  const userFix = Array.isArray(args.keep) && args.userRequest === true;
  const fresh = userFix ? [] : violations.filter((v) => !(session?.refusedRules ?? []).includes(v.rule) && !(Array.isArray(args.keep) && v.rule === 'plain'));
  if (fresh.length) {
    updateDirectorSession(id, { refusedRules: [...new Set([...(session?.refusedRules ?? []), ...violations.map((v) => v.rule)])] });
    return { error: `The plan breaks ${violations.length === 1 ? 'a rule' : `${violations.length} rules`}; nothing was built. ${violations.map(violationText).join(' | ')}. Fix them and build again (a rule the footage cannot meet: build again as is and say so in your report).` };
  }
  // RS-1251: the user's narration (an audio file, or a video's sound)
  const voice = await resolveVoiceover(plan, assets, ctx, deps);
  if ('error' in voice) return voice;
  const { voiceover, note: voiceNote } = voice;
  // RS-1253: a lyric reel: the song's sung words (transcribed now if the song has none yet)
  const sung = await resolveLyrics(plan, plan.music ? assets.find((a) => a.id === plan.music) : undefined, ctx, deps);
  // M12: where the singer starts each phrase, from the song's transcript (made on import; a lyric reel's words otherwise)
  const vocalStarts = plan.music ? songVocalStarts(ctx.getDoc().assets?.find((a) => a.id === plan.music) ?? assets.find((a) => a.id === plan.music), sung.words) : [];
  // "#n" references from the numbered clip list
  const visual = directorVisuals(ctx);
  const badRefs: string[] = [];
  for (const sec of plan.sections) if (sec.clips) sec.clips = sec.clips.map((ref) => { const r = resolveClipRef(ref, visual); if (r === null) badRefs.push(ref); return r ?? ref; });
  if (badRefs.length) return { error: `no clip ${badRefs.join(', ')} (the list has #1-#${visual.length})` };
  const named = new Set(plan.sections.flatMap((s) => s.clips ?? []).map((ref) => ref.split('@')[0]!));
  const unknown = [...named].filter((x) => !assets.some((a) => a.id === x && VISUAL.has(a.kind)));
  if (unknown.length) return { error: `unknown clip assetIds: ${unknown.join(', ')} (use assetIds from reels_director_options media)` };
  // RS-1221: a line about something no clip shows is refused (the agent asks, or leaves that part out and says so)
  const missing = session?.treatment ? missingThings(session.treatment.story, session.clips).map((m) => m.word) : [];
  const faked = [...plan.sections.map((x) => x.text), ...(plan.overlays ?? []).map((o) => o.text)]
    .filter((t): t is string => !!t).filter((t) => missing.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(t)));
  if (faked.length) return { error: `no clip shows what ${faked.map((t) => `"${t}"`).join(', ')} names: ask the user which clip shows it, or leave that line out and say so in your report` };
  const referenceId = session?.reference?.assetId;
  if (referenceId && named.has(referenceId)) return { error: 'the reference reel is not footage: cast the user\'s clips only' };
  step('checks, voice and lyrics');
  // RS-1272 (2): the clip analysis, within the tool call's time
  let lateAnalysis = false;
  {
    const waits = buildWaits.get(id) ?? 0;
    const waiting = waits < BUILD_WAIT.maxWaits ? await analysisReady(id, visual.filter((a) => a.id !== session?.reference?.assetId), deps, state.fps, Math.max(0, BUILD_WAIT.analysisMs - (Date.now() - startedAt))) : undefined;
    if (waiting) {
      buildWaits.set(id, waits + 1);
      console.info(`[director build] waiting for ${waiting} (${((Date.now() - startedAt) / 1000).toFixed(0)} s); answered building`);
      return { building: waiting };
    }
    buildWaits.delete(id);
    // 2026-12-08: the waits are spent (or nothing waited) and some clips may still be unread: the build uses what is
    // there, so it never runs past the tool's time on the face finding (run B: two builds cancelled at 3 minutes)
    if (waits >= BUILD_WAIT.maxWaits) lateAnalysis = true;
    step('clip analysis');
  }
  const recipe = directorRecipe(plan);
  const values = defaultValues(recipe);
  values.media.clips = visual.filter((a) => a.id !== referenceId).map((a) => ({ assetId: a.id, kind: a.kind as 'video' | 'image' }));
  if (plan.music) values.media.music = [{ assetId: plan.music, kind: 'audio' }];
  let out;
  try {
    out = await runRecipe({ ...(lateAnalysis ? boundedAnalysis(deps.api) : deps.api), ...(deps.shotTags ? { shotTags: deps.shotTags(id) } : {}) }, {
      recipe, values, assets, fps: state.fps, replaceTimeline: true, plan, ...(voiceover ? { voiceover } : {}), ...(sung.words ? { lyrics: sung.words } : {}),
      ...(vocalStarts.length ? { vocalStarts } : {}),
      ...(typeof args.seed === 'number' && Number.isFinite(args.seed) ? { seed: Math.round(args.seed) } : {}),
      onProgress: ctx.onToolProgress,
    });
  } catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
  if (!out.action) return { error: out.messages.join('; ') || 'could not build the plan' };
  step('assembly');
  // the repairs first, once each (the assembler's own check repeats the section ones)
  out.messages = [...new Set([...repaired, ...out.messages])];
  if (voiceNote) out.messages.push(voiceNote);
  for (const v of violations) out.messages.unshift(`built although it breaks: ${violationText(v)}`);
  if (sung.note) out.messages.push(sung.note);
  const entries = out.result.report.lineEntries ?? [];
  const fits = out.result.report.actionFits ?? [];
  if (fits.length) out.messages.push(`${fits.length === 1 ? 'A start was' : `${fits.length} starts were`} moved so the movement finishes inside the shot: ${fits.map((f) => `section ${f.section} ${f.shiftSec > 0 ? '+' : ''}${f.shiftSec} s`).join(', ')}.`);
  // RS-1281: sections whose shots the build reordered so the cuts flow, with the measure before and after
  const flows = out.result.report.flowOrders ?? [];
  if (flows.length) out.messages.push(`Shots reordered so the cuts flow (subject jump at the cuts, direction flips; before -> after): ${flows.map((f) => `section ${f.section} ${f.eyeBefore !== undefined && f.eyeAfter !== undefined ? `${Math.round(f.eyeBefore * 100)}% -> ${Math.round(f.eyeAfter * 100)}%` : `${f.moved} moved`}${f.flipsBefore || f.flipsAfter ? `, ${f.flipsBefore} -> ${f.flipsAfter} flips` : ''}`).join('; ')}.`);
  if (entries.length) out.messages.push(`${entries.length === 1 ? 'A line comes' : `${entries.length} lines come`} in with the singer, after the cut: ${entries.map((e) => `section ${e.section} +${e.afterSec} s`).join(', ')}.`);
  out.messages.push(...await finishDirectorActions(out.action.actions, assets, deps.api, state.fps, ctx.onToolProgress));
  step('finishing (reversed, slowed and depth copies)');
  const report = out.result.report;
  const fps = state.fps;
  const spans = sectionSpans(out.action.actions, plan.sections.length, fps);
  const songAsset = plan.music ? assets.find((a) => a.id === plan.music) : undefined;
  const song = songAsset ? { seconds: songAsset.durationInFrames / fps, ...(await tempo(songAsset, deps, undefined, { seconds: report.totalFrames / fps, ...(plan.loop ? { loop: true } : {}) })) } : undefined;
  const grid = songAsset ? await deps.api.musicGrid(songAsset).catch(() => null) : null;
  // RS-1224: the song bar by bar from where the reel starts it, for the pace check
  const startIdx = grid ? grid.beatTimesSec.findIndex((t) => t >= report.musicStartSec - 0.05) : -1;
  const map = grid && startIdx >= 0 ? songMap(grid.energyPerBeat, startIdx, grid.beatsPerBar, Math.ceil(report.totalFrames / fps / (60 / (song?.bpm ?? 120)) / grid.beatsPerBar) + 1) : null;
  // RS-1279: where the song's chorus or drop comes in after the reel's start, for the payoff check
  const songParts = grid ? namedSections(grid)?.sections ?? null : null;
  const hero = songParts ? heroSection(reelSections(songParts, grid!.beatTimesSec, report.musicStartSec, grid!.beatTimesSec.length)) : undefined;
  const payoff = hero ? { at: Math.round((hero.songSec - report.musicStartSec) * 100) / 100, name: hero.drop ? 'drop' : 'chorus' } : undefined;
  const findings = reviewDirectorPlan({
    plan, spans, musicStartSec: report.musicStartSec, ...(song ? { song } : {}), ...(map ? { songMap: map } : {}), ...(payoff ? { payoff } : {}),
    ...(report.eyeJumps?.length ? { eyeJumps: report.eyeJumps } : {}), ...(report.flips?.length ? { flips: report.flips } : {}), ...(report.voices?.length ? { voices: report.voices } : {}), ...(report.heard?.length ? { heard: report.heard } : {}), ...(report.musicHeard?.length ? { musicHeard: report.musicHeard } : {}),
  });
  // RS-1255: are the picks the best of the footage? Soft or dark stretches, and strong clips left out
  {
    const features = new Map<string, ClipFeatures>();
    visual.forEach((a, k) => { const f = session?.clips[k]?.features; if (f) features.set(a.id, f); });
    findings.push(...pickFindings({
      used: report.momentUse ?? [], features, fps, usedIds: new Set(report.usedAssetIds), clipCount: visual.length,
      label: (assetId) => `#${visual.findIndex((a) => a.id === assetId) + 1}`, isImage: (assetId) => visual.find((a) => a.id === assetId)?.kind === 'image',
    }));
  }
  // RS-1282: everyone the plan wanted on screen, and the hero seen most
  {
    const of = session?.people ?? (plan.people && deps.api.people ? await deps.api.people(visual).catch(() => null) : null);
    if (of) findings.push(...peopleFindings({ plan: plan.people, of, used: report.momentUse ?? [], fps, label: (assetId) => `#${visual.findIndex((a) => a.id === assetId) + 1}` }));
  }
  // RS-1220: the reel with eyes closed, against the song's beat grid
  const beatFrames = (grid?.beatTimesSec ?? []).map((t) => Math.round((t - report.musicStartSec) * fps)).filter((f) => f >= 0 && f <= report.totalFrames + fps);
  const sound = soundCheck({
    actions: out.action.actions, fps, totalFrames: report.totalFrames, beatFrames,
    ...(grid?.dropSec !== undefined ? { dropFrame: Math.round((grid.dropSec - report.musicStartSec) * fps) } : {}),
  });
  const builds = (session?.lastBuild?.builds ?? 0) + 1;
  const record = {
    plan, spans, builds, buildId: `${Date.now().toString(36)}-${builds}-${Math.random().toString(36).slice(2, 6)}`, clips: report.sectionClips ?? [], moments: report.sectionMoments ?? [], shotSec: report.shotSec ?? [], sound,
    // a fix round is saved with its number and defects (they go with the reel, RS-1222)
    ...(Array.isArray(args.keep) ? { fixes: typeof args.fixRound === 'number' ? args.fixRound : session?.lastBuild?.fixes ?? 0, defects: Array.isArray(args.defects) ? args.defects as Defect[] : session?.lastBuild?.defects ?? [] } : {}),
  };
  const next = updateDirectorSession(id, { fps, lastBuild: record });
  // RS-1222: the run goes with the reel, on its black canvas
  const actions = stampDirector(out.action.actions, savedDirector(next));
  commit(ctx, [...(added ? [{ type: 'addAsset', asset: added } as AtomicAction] : []), ...actions], 'Director: build reel');
  step('review');
  // RS-1272 (2): each step's time, in the server log and, for a slow build, in its notes
  const tookSec = (Date.now() - startedAt) / 1000;
  if (tookSec > 20) console.info(`[director build] ${tookSec.toFixed(1)} s: ${steps.join(', ')}`);
  if (tookSec > 60) out.messages.unshift(`The build took ${Math.round(tookSec)} s: ${steps.join(', ')}.`);
  // RS-1273 (1): the clips left out, each with a reason
  const unused = unusedClips({
    clips: visual.map((a, k) => ({ id: a.id, name: a.name, kind: a.kind === 'image' ? 'image' as const : 'video' as const, seconds: session?.clips[k]?.seconds ?? a.durationInFrames / fps })),
    usedIds: new Set(report.usedAssetIds),
    features: new Map(visual.flatMap((a, k) => { const f = session?.clips[k]?.features; return f ? [[a.id, f] as const] : []; })),
  });
  const unusedNote = unusedClipsNote(unused);
  // RS-1273 (4): lines behind the person, and the sections that could carry one more
  const behindNote = behindTextNote(behindTextCount(plan, (ref) => {
    const m = /^#(\d+)/.exec(ref.trim());
    const k = m ? Number(m[1]) - 1 : visual.findIndex((a) => a.id === ref.split('@')[0]);
    return k >= 0 && showsPeople(session?.clips[k]);
  }));
  return {
    plan, spans, seconds: secs(report.totalFrames, fps), clipsUsed: report.usedAssetIds.length, notes: [...(unusedNote ? [unusedNote] : []), ...(behindNote ? [behindNote] : []), ...out.messages].slice(0, 12),
    unusedClips: { count: unused.count, ...(unused.count ? { clips: unused.clips.slice(0, 24) } : {}) },
    ...(added ? { added } : {}), findings, lint: lintReel(ctx.getState()), builds,
  };
}

/**
 * RS-1267: the plan's violations of the brief and the plan rules (validatePlan), with the song's tempo and the numbered
 * clips of this project. Clip refs may be "#n" or assetIds.
 */
async function checkPlan(plan: ReelPlan, ctx: AgentContext, deps: ReelsDeps, assets: readonly MediaAsset[], brief: PlanBrief | undefined): Promise<PlanViolation[]> {
  const session = directorSession(projectId(ctx));
  const visual = directorVisuals(ctx);
  const fps = ctx.getState().fps;
  const song = plan.music ? assets.find((a) => a.id === plan.music) : undefined;
  const bpm = song ? (session?.song?.assetId === song.id && session.song.bpm) || (await tempo(song, deps)).bpm : undefined;
  // RS-1268: the beat grid for the phrase rule (none when the song has no steady beat)
  const grid = song && bpm ? await songGrid(song, deps).then((r) => r.grid).catch(() => null) : null;
  const songBeats = grid && grid.beatTimesSec.length >= 2 ? { beatTimesSec: grid.beatTimesSec, downbeatIndex: grid.downbeatIndex, ...(grid.beatsPerBar ? { beatsPerBar: grid.beatsPerBar } : {}), ...(grid.dropSec !== undefined ? { dropSec: grid.dropSec } : {}) } : undefined;
  const clips = visual.map((a, k) => {
    const log = session?.clips[k];
    const shape = log?.shape ?? (a.width && a.height ? (a.height > a.width ? 'portrait' as const : a.height < a.width ? 'landscape' as const : 'square' as const) : undefined);
    return { n: k + 1, seconds: log?.seconds ?? a.durationInFrames / fps, features: log?.features ?? null, ...(shape ? { shape } : {}), people: showsPeople(log), ...(log?.tags ? { group: showsGroup(log.tags), kind: log.kind, view: isEmptyView(log), someone: showsSomeone(log) } : {}) };
  });
  const clipNumber = (ref: string) => {
    const r = ref.trim();
    const m = /^#(\d+)/.exec(r);
    if (m) { const n = Number(m[1]); return n >= 1 && n <= visual.length ? n : undefined; }
    const k = visual.findIndex((a) => a.id === r.split('@')[0]);
    return k >= 0 ? k + 1 : undefined;
  };
  const t = session?.treatment;
  const violations = validatePlan({
    plan, ...(brief ? { brief } : {}), ...(bpm ? { bpm } : {}), clips, clipNumber, fps, ...(songBeats ? { songGrid: songBeats } : {}),
    // RS-1271: the copy rule reads the story; a promo's lines are checked by the treatment against its brand kit
    ...(t?.story && !session?.brand ? { story: t.story } : {}), ...(t?.quoteUser ? { quoteUser: true } : {}), ...(t ? { tone: t.tone } : {}),
    ...(session?.history?.length ? { history: session.history } : {}),
    ...(t?.parts.length ? { treatmentParts: t.parts } : {}),
    // RS-1289: the hook's words are scored again on the plan (a promo's brand counts as someone the hook speaks to)
    ...(t ? { hookContext: `${t.story}\n${session?.brand ? `${session.brand.name}\n${brandWords(session.brand)}` : ''}` } : {}),
  });
  // RS-1297: what the reel opens on, looked at: not people's backs (one refusal, so it is not looked at again)
  const opening = openingMoment(plan, { ...(t ? { story: t.story, tone: t.tone } : {}), clipNumber });
  const refusal = opening && !(session?.refusedRules ?? []).includes('hook-behind') ? behindViolation(opening.n, clips) : undefined;
  if (refusal && await deps.seenFromBehind?.(visual[opening!.n - 1]!, opening!.atSec)) violations.push(refusal);
  return violations;
}

/**
 * RS-1267 reels_validate_plan: the plan checked against the brief (the treatment's, or `brief`) and the plan rules
 * without building anything. The build runs the same check first, so this is for a plan the agent is unsure of.
 */
export async function validatePlanTool(args: Record<string, unknown>, ctx: AgentContext, deps: ReelsDeps): Promise<unknown> {
  const parsed = parsePlan(args.plan);
  if (!parsed.ok) return { ok: false, problems: parsed.errors };
  const plan = parsed.plan;
  const problems: string[] = [];
  const repaired: string[] = [];
  adoptCustomGraphics(ctx.getState().items as never);
  resolvePlanSections(plan, repaired, problems);
  const assets = [...(ctx.getDoc().assets ?? []), ...(plan.music ? libraryMusic(ctx) : [])];
  if (plan.music) {
    const want = plan.music.toLowerCase();
    const hit = assets.find((a) => a.kind === 'audio' && (a.id.toLowerCase() === want || a.name.toLowerCase() === want));
    if (hit) plan.music = hit.id; else problems.push(`unknown music ${JSON.stringify(plan.music)}`);
  }
  const session = restoreDirectorSession(projectId(ctx), ctx.getState().items as never);
  if (plan.musicStart === undefined && plan.music && session?.song?.assetId === plan.music && typeof session.song.musicStart === 'number') plan.musicStart = session.song.musicStart;
  const brief = parseBrief(args.brief) ?? session?.treatment?.brief;
  const violations = await checkPlan(plan, ctx, deps, assets, brief);
  const ok = !violations.length && !problems.length;
  return {
    ok, ...(brief ? { brief } : {}), violations, ...(problems.length ? { problems } : {}), ...(repaired.length ? { repaired: repaired.slice(0, 8) } : {}),
    next: ok ? 'The plan follows the brief and the rules: build it with reels_director_build.' : 'Fix the violations and problems in the plan, then build it (the build checks it again).',
  };
}

/** The critique of the last build (directorRepairTools), passed in by the dispatcher so the two modules do not import each other. */
export type CritiqueOfLastBuild = (ctx: AgentContext) => Promise<{ error: string } | { images: unknown[]; body: Record<string, unknown> }>;

export async function directorBuild(args: Record<string, unknown>, ctx: AgentContext, deps: ReelsDeps, critique?: CritiqueOfLastBuild): Promise<unknown> {
  const { keep: _internal, ...given } = args;
  const built = await runBuild(given, ctx, deps);
  if ('error' in built) return built;
  if ('building' in built) return { building: `still waiting for ${built.building}; nothing is built yet`, next: 'Call reels_director_build again now with the same plan (the analysis goes on meanwhile and the next call picks it up). Do not change the plan for this, and do not tell the user anything is wrong.' };
  const { plan, spans, findings, lint, builds } = built;
  const fps = ctx.getState().fps;
  const session = directorSession(projectId(ctx));
  // RS-1258: the first build of a directed reel carries the critique itself (stage 4's frames, checks and checklist):
  // the agent always called reels_director_critique next without a thought, a model turn and a second frame render
  if (builds === 1 && session?.treatment && critique) {
    const looked = await critique(ctx);
    if (!('error' in looked)) {
      return {
        ...(looked.images.length ? { __images: looked.images } : {}),
        ok: true, ratio: plan.ratio, seconds: built.seconds, sections: plan.sections.length, clipsUsed: built.clipsUsed, unusedClips: built.unusedClips,
        ...(built.added ? { musicAdded: built.added.name } : {}), notes: built.notes,
        review: { findings, lint: { errors: lint.errors, warnings: lint.warnings, issues: lint.issues.slice(0, 8).map((x) => x.message) } },
        critique: looked.body,
        next: 'Stage 4 is here: these are the critique frames (no separate reels_director_critique call needed). Judge only the rendered frames and the findings, as a picky creative director seeing the reel cold, then name the three largest defects (section, at, evidence, fix) and call reels_director_fix with them and the changed sections only. If nothing is wrong, finish: review_edit_session if you opened an edit session (nothing reaches the timeline until it returns applied), then report in at most three short lines (under 60 words in all; no list of sections, no times per part).'
          + songReportLine(ctx.getState()) + ' Do not call view_timeline_frames or reels_lint separately.',
      };
    }
  }
  // RS-1211: the review comes with the build: one frame per section, the lint, and the plan review
  // a frame 45% into each section (its start is often mid-transition or a flash)
  const frames = spans.map((s) => Math.round((s.from + (s.to - s.from) * 0.45) * fps));
  const sheet = framesAllowed(projectId(ctx)) ? await execFramesTool('view_timeline_frames', { frames }, ctx).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) })) as { __images?: unknown[]; error?: unknown } | null : null;
  return {
    ...(sheet?.__images ? { __images: sheet.__images } : {}),
    ok: true, ratio: plan.ratio, seconds: built.seconds, sections: plan.sections.length, clipsUsed: built.clipsUsed, unusedClips: built.unusedClips,
    ...(built.added ? { musicAdded: built.added.name } : {}), notes: built.notes,
    review: {
      frames: sheet?.__images ? spans.map((s, i) => `image ${i + 1}: section ${i} (${plan.sections[i]!.move}) at ${(s.from + (s.to - s.from) * 0.45).toFixed(1)} s`)
        : typeof sheet?.error === 'string' ? `frames did not render: ${sheet.error.slice(0, 400)}. Fix the section that uses that file; do not call view_timeline_frames.` : 'frames unavailable',
      findings,
      lint: { errors: lint.errors, warnings: lint.warnings, issues: lint.issues.slice(0, 8).map((x) => x.message) },
    },
    // an external agent's build is a draft until review_edit_session applies it; a bare "report" made it skip that
    // RS-1214: a director run's first build goes to the critique stage before any change
    next: (builds === 1 && session?.treatment
      ? 'Stage 4: call reels_director_critique now (it looks closer than these frames). Do not rebuild before it.'
      : session?.treatment
        ? 'Check these frames; for anything still wrong, use reels_director_fix on those sections (the rest stays as it is), otherwise finish.'
      : findings.length || lint.errors
        ? 'Fix the review findings and anything clearly wrong in the frames with ONE rebuild (replaceTimeline true), then finish.'
        : 'Check the frames; if nothing is clearly wrong, finish.')
      + ' To finish: call review_edit_session if you opened an edit session (nothing reaches the timeline until it returns applied), then report in at most three short lines (under 60 words in all; no list of sections, no times per part).'
      + songReportLine(ctx.getState()) + ' Do not call view_timeline_frames or reels_lint separately.',
  };
}

/** Ids the slice may carry: every move of the arc and a capped kit, so the result stays far under the 16k cap. */
const SLICE_CAP = { style: 4, transition: 5, effect: 6, graphic: 5 } as const;

/**
 * RS-1214 stage 2: the agent's treatment, checked against the shot log, the song and its own tone; returns the full
 * catalogue entries (params, clip counts) for the kit it chose and how to write the plan. `lookup` alone returns entries
 * for any ids (a later change that needs a style or move the treatment did not pick).
 */
export function directorTreatment(args: Record<string, unknown>, ctx: AgentContext): unknown {
  const lookup = Array.isArray(args.lookup) ? args.lookup.filter((x): x is string => typeof x === 'string') : [];
  if (lookup.length && !args.parts) {
    const known = lookup.filter((id) => catalogKind(id));
    return { catalog: catalogSlice(known.slice(0, 24)), ...(known.length < lookup.length ? { unknown: lookup.filter((id) => !catalogKind(id)) } : {}) };
  }
  const parsed = parseTreatment(args);
  if (!parsed.ok) return { error: `The treatment is incomplete: ${parsed.errors.join('; ')}` };
  const t = parsed.treatment;
  const id = projectId(ctx);
  const session = restoreDirectorSession(id, ctx.getState().items as never);
  // RS-1271 (1): a new treatment after a built reel starts the next reel: the last one's moves join the project's history
  const history = session?.lastBuild ? [...(session.history ?? []), session.lastBuild.plan.sections.map((s) => s.move)].slice(-HISTORY_MAX) : session?.history;
  const findings = checkTreatment(t, {
    clips: session?.clips ?? [], fps: session?.fps ?? ctx.getState().fps, ...(session?.song ? { song: session.song } : {}),
    ...(session?.reference?.profile ? { reference: session.reference.profile } : {}),
    ...(session?.brand ? { brand: { name: session.brand.name, words: brandWords(session.brand), ...(brandAction(session.brand) ? { action: brandAction(session.brand) } : {}) } } : {}),
    ...(session?.clips.some((c) => c.filmedAt) ? { clock: true } : {}),
    ...(history?.length ? { history } : {}),
    ...(session?.taste?.length ? { taste: session.taste } : {}),
    ...(session?.fit?.length ? { fit: session.fit } : {}),
  });
  const gated = session?.askFirst === true;
  updateDirectorSession(id, { treatment: t, lastBuild: undefined, refusedRules: undefined, ...(history?.length ? { history } : {}), ...(gated ? { gate: 'waiting' as const } : {}) });
  const count: Record<string, number> = {};
  const ids = treatmentIds(t).filter((x) => {
    const kind = catalogKind(x);
    if (!kind) return false;
    count[kind] = (count[kind] ?? 0) + 1;
    return kind === 'move' || kind === 'look' || count[kind]! <= (SLICE_CAP[kind as keyof typeof SLICE_CAP] ?? 4);
  });
  // RS-1221: what only the user can answer stops the run before the plan
  const questions = findings.flatMap((f) => (f.ask ? [f.ask] : []));
  return {
    ok: true,
    concept: t.concepts[t.chosen]?.name,
    tone: t.tone,
    findings,
    ...(questions.length ? { questions } : {}),
    motion: motionRuleText(t.tone),
    catalog: catalogSlice(ids),
    planBrief: PLAN_BRIEF,
    ...(gated ? { card: treatmentCard(t, session?.song?.bpm) } : {}),
    next: gated
      ? `The user approves before anything is built. ${findings.length ? 'First send a revised treatment that fixes the findings (and asks any questions in the same message). Then show' : 'Show'} the user \`card\` exactly as written and ask "Build it, or change something?"; then stop and wait. When they say go, write the plan and call reels_director_build with approvedBy set to their words. When they ask for changes, send a revised treatment and show its card again.`
      : questions.length
      ? 'Ask the user these questions in one short message and wait for the answer; or, if the reel works without that part, leave its line out and say so in your report. The build refuses a line that names it.'
      : findings.length
        ? 'Fix every finding as you write the plan (no need to send the treatment again unless the concept changes), then call reels_director_build.'
        : 'Write the plan from this treatment and call reels_director_build.',
  };
}
