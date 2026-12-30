// Turns what the Recipes panel has (pool assets + setup values) into an AssembleInput, runs the assembler,
// and returns one batch action ready for `commands.batch`. Analysis calls are injected so this stays testable.
import type { ClipCheckAsk, ClipCheckResult } from '../../shared/reelsmith/clipCheck';
import type { ObjectBox, ObjectModelStatus, ObjectTrack, ObjectTrackRequest } from '../../shared/reelsmith/objectTrack';
import type { NormBox, PointTrack } from '../../shared/reelsmith/pointTrack';
import type { ReelPlan } from '../../shared/reelsmith/directorPlan';
import { recipeForRatio, type Recipe } from '../../shared/reelsmith/recipe';
import type { RatioId } from '../../shared/reelsmith/ratios';
import type { AtomicAction, BatchAction } from '../editor/reducerActions';
import type { MediaAsset } from '../editor/types';
import { assemble, type AssembleInput, type AssembleResult, type AssemblyClip, type AssemblyMusic, type RecipeRunRecord } from './assembler';
import type { AssemblyVoiceover } from './assembler/types';
import { toAssemblyClips, type ClipFeatures } from './assembler/scoring';
import type { ClipShotTags } from './shotTags';
import type { PeopleOf } from './director/people';
import { validateSetup, type SetupValues } from './setupForm';
import { fillTransformForContent, fillTransformForFocus } from './cropFocus';
import { isShaky } from '../../shared/reelsmith/footageFlaws';
import type { Keyframe, TimelineItem } from '../editor/types';
import { withFrontCutouts } from './director/frontCutout';
import { UPSCALE_SOFT } from './qualityLint';
import { focusForRange, withTitleClear } from './titleClear';
import { MATCH_EFFECT_ID, matchEffect } from './shotMatch';
import { colorMatchNote, planColorMatch, type MatchShot } from './colorMatch';
import { lumaOf, mixColors, type ShotColor } from '../../shared/reelsmith/shotColor';
import { withRecipeLook } from './recipeLook';
import type { BrandKit } from '../../shared/reelsmith/brandKit';
import type { TasteRequest, TasteResponse } from '../../shared/reelsmith/taste';
import type { SongModelStatus } from '../../shared/reelsmith/songStructure';
import type { VoiceModelStatus } from '../../shared/reelsmith/voiceScript';
import { graphicById } from './director/graphics';
import type { PlacesSummary } from '../../shared/reelsmith/geoMap';

export interface AnalyzeApi {
  clipFeatures(asset: MediaAsset, fps: number): Promise<ClipFeatures | null>;
  /** RS-1270: the same without the browser's face and person finding (seconds a clip, not tens): for ranking many clips */
  clipMeasure?(asset: MediaAsset, fps: number): Promise<ClipFeatures | null>;
  /** RS-109: what each clip shows, when the visual model has indexed them (empty otherwise) */
  shotTags?(assets: MediaAsset[], onProgress?: (text: string) => void): Promise<Map<string, ClipShotTags>>;
  /** RS-1282: the people across these clips and where each shows (null when faces cannot be read here) */
  people?(assets: MediaAsset[]): Promise<PeopleOf | null>;
  /**
   * RS-1284: the props of a map graphic (map-intro, trip-route, trek-route) built on the server from these clips' GPS
   * places (or a GPX file the user named), for a width x height frame; its error when it cannot be made
   */
  geoGraphic?(req: { graphic: string; clips: MediaAsset[]; width: number; height: number; tiles?: string; gpx?: string; follow?: string; at?: number }): Promise<{ props: Record<string, unknown>; notes: string[] } | { error: string }>;
  /** RS-1284: where the clips were filmed, in short (null when none has GPS) */
  places?(assets: MediaAsset[]): Promise<PlacesSummary | null>;
  /** 2x enhanced copy of a small photo (null when enhancement is not installed or fails); the original is left alone */
  upscale?(asset: MediaAsset): Promise<{ src: string; width: number; height: number } | null>;
  musicGrid(asset: MediaAsset): Promise<Omit<AssemblyMusic, 'assetId' | 'name' | 'src'> | null>;
  /** A still image of one moment of a video, saved as a new upload (freeze frames); null when it cannot be read */
  stillFrame?(asset: Pick<MediaAsset, 'src'>, atSec: number): Promise<{ src: string; width: number; height: number } | null>;
  /** RS-1223: a reversed copy of `frames` frames of the source from `startSec` (its error message on failure) */
  /** RS-1290: follow a thing (box in 0..1 of the source frame at atSec) through fromSec..toSec of a video's source */
  trackPoint?(src: string, atSec: number, fromSec: number, toSec: number, box: NormBox): Promise<PointTrack | { error: string }>;
  reverseClip?(src: string, startSec: number, frames: number, fps: number): Promise<{ src: string; width: number; height: number; frames: number } | { error: string }>;
  /**
   * RS-1259: a smooth copy (in-between frames, already slowed, at `fps`) of the `frames` reel frames a clip shows from
   * `startSec` at speed `rate`; `skipped` when it is not needed or not possible here (`unavailable`), its error on failure
   */
  /** RS-1286: a steadied copy of `seconds` of a shaky clip from `startSec` (vidstab), with its shake before and after (% of the width) */
  /** RS-1293: the clip with only its voice (or only the rest of its sound), split locally with Demucs; null when the model is not installed */
  /** RS-1300: a copy of the song with fromSec..toSec muffled (a closing low-pass that opens at toSec) */
  songMuffle?(src: string, fromSec: number, toSec: number): Promise<{ src: string } | { error: string }>;
  voiceSplit?(src: string, part: 'voice' | 'rest'): Promise<{ src: string; voiceDb: number; restDb: number; cached: boolean } | { error: string } | null>;
  stabilize?(src: string, startSec: number, seconds: number): Promise<{ src: string; width: number; height: number; frames: number; fps: number; /** where the copy starts in the source (s); it can cover more than asked */ startSec?: number; before?: number; after?: number } | { skipped: string } | { error: string }>;
  smoothSlow?(src: string, startSec: number, rate: number, frames: number, fps: number): Promise<{ src: string; width: number; height: number; frames: number } | { skipped: string; unavailable?: boolean } | { error: string }>;
  /** RS-1259 follow-up: a copy of a sped-up clip's span (`rate` over 1) with motion blur of `strength` (1-100) along the motion, played at 1x */
  motionBlur?(src: string, startSec: number, rate: number, frames: number, fps: number, strength: number): Promise<{ src: string; width: number; height: number; frames: number } | { skipped: string; unavailable?: boolean } | { error: string }>;
  /** RS-1259 follow-up: `frames` silent frames at `fps` morphing from the source moment `fromSec` to `toSec` (a smooth cut over a jump) */
  smoothCut?(src: string, fromSec: number, toSec: number, frames: number, fps: number): Promise<{ src: string; width: number; height: number; frames: number } | { skipped: string; unavailable?: boolean } | { error: string }>;
  /** One numbered contact sheet per 20 candidates (agent shot selection); null when the server cannot build it */
  /** RS-1217: a reference reel's cuts and whole-reel colour (more sensitive than clipFeatures' in-clip cuts) */
  referenceCuts?(asset: MediaAsset, fps: number): Promise<{ cutsFrame: number[]; color?: { r: number; g: number; b: number } } | null>;
  /** RS-1239: the brand kit of one public page the user named (promo reels) */
  brandKit?(url: string): Promise<BrandKit | { error: string }>;
  /** RS-1275: the user's taste rules in the profile (list, remember, edit, delete) */
  taste?(body: TasteRequest): Promise<TasteResponse | { error: string }>;
  /** RS-1320: the object model's state, or its install */
  objectModel?(op: 'status' | 'install'): Promise<{ status: ObjectModelStatus } | { error: string }>;
  /** RS-1332: the shot checker, and its yes or no for each clip and phrase */
  clipCheckModel?(op: 'status' | 'install'): Promise<{ status: ObjectModelStatus } | { error: string }>;
  checkClips?(items: ClipCheckAsk[], withinMs: number, signal?: AbortSignal): Promise<ClipCheckResult[] | { error: string }>;
  /** RS-1320: which named things a moment of a clip shows, and where */
  lookFor?(looks: Array<{ src: string; atSec: number; phrases: string[] }>): Promise<Array<Array<{ phrase: string; score: number; box: ObjectBox }>> | { error: string }>;
  /** RS-1320: named things followed with masks through a span of a clip, for the joins between shots */
  trackObjects?(requests: ObjectTrackRequest[]): Promise<Array<ObjectTrack | { error: string }>>;
  /** RS-1294: the local song model (install it, or read its state) */
  songModel?(body: { op: 'status' | 'install' }): Promise<{ status: SongModelStatus } | { error: string }>;
  /** RS-1295: the local voice model: its state, its install, or a script spoken (line spans in s, words in ms) */
  voiceModel?(body: { op: 'status' | 'install' } | { op: 'speak'; lines: Array<{ text: string; voice: string }>; style?: string; gap?: number }): Promise<VoiceModelReply | { error: string }>;
  /** RS-1250: each source's frame rate, in order (null when unreadable) */
  mediaFps?(srcs: string[]): Promise<Array<number | null>>;
  /** RS-1251: share of an audio file's seconds that are speech (0..1), to tell a narration from a song; null when unreadable */
  speechShare?(asset: MediaAsset): Promise<number | null>;
  /** RS-1251: word-timed transcript (source ms) of a narration; null when no speech model is available */
  transcribe?(asset: MediaAsset, onProgress?: (text: string) => void, opts?: { language?: string }): Promise<Array<{ text: string; start: number; end: number }> | null>;
  selectionSheet?(items: Array<{ asset: MediaAsset; atSec: number; label: string }>): Promise<{ sheets: Array<{ base64: string; labels: string[] }>; skipped: string[] } | null>;
}

export type VoiceModelReply =
  | { status: VoiceModelStatus }
  | { src: string; seconds: number; lines: Array<{ text: string; voice: string; start: number; end: number }>; words: Array<{ text: string; start: number; end: number }>; cached: boolean; ms: number };

export interface RunOptions {
  recipe: Recipe;
  /** RS-901: output shape; defaults to the recipe's own canvas */
  ratio?: RatioId;
  values: SetupValues;
  assets: MediaAsset[];
  /** timeline fps; the recipe's frame math follows the timeline */
  fps: number;
  /** clear existing items first */
  replaceTimeline: boolean;
  seed?: number;
  /** RS-1201: the agent's plan for a director@1 run */
  plan?: ReelPlan;
  /** RS-1251: the plan's voiceover, resolved to its file and transcript */
  voiceover?: AssemblyVoiceover;
  /** RS-1253: the song's words for a lyric reel (ms in the song file) */
  lyrics?: AssemblyMusic['lyrics'];
  /** M12: song seconds where each sung phrase starts, so the director's lines come in with the singer */
  vocalStarts?: number[];
  /** RS-1319: by assetId, the source seconds filmed with the phone turned (stage 1's face reading): shots keep off them */
  sideways?: Record<string, Array<[number, number]>>;
  onProgress?: (text: string) => void;
}

export interface RunOutcome {
  result: AssembleResult;
  /** batch to dispatch, with canvas set and (optionally) the timeline cleared */
  action: BatchAction | null;
  messages: string[];
  /** what to save with the project (RS-108) */
  run: RecipeRunRecord;
  /** director@1: the plan that was built */
  plan?: ReelPlan;
}

export interface Prepared {
  input: AssembleInput;
  messages: string[];
}

/** Clips analysed at once (each is an ffmpeg decode on the server). */
const ANALYSIS_CONCURRENCY = 3;
const timelineKind = (a: MediaAsset): 'video' | 'image' | null => (a.kind === 'video' ? 'video' : a.kind === 'image' ? 'image' : null);

/** Analyse the chosen media and build the assembler input (no timeline changes). */
/** Recipe param (boolean): enhance photos that would be enlarged a lot (2x, slower). */
export const ENHANCE_PHOTOS_PARAM = 'enhanceSmallPhotos';
/** A photo whose cover crop would be enlarged more than this is worth enhancing (below it plain resizing is fine). */
export const ENHANCE_ABOVE = 1.4;
export const coverEnlargement = (w: number, h: number, canvas: { width: number; height: number }) => (w > 0 && h > 0 ? Math.max(canvas.width / w, canvas.height / h) : 0);

export async function prepareAssembly(api: AnalyzeApi, o: RunOptions): Promise<Prepared> {
  const shaped = o.ratio ? recipeForRatio(o.recipe, o.ratio) : o.recipe;
  if (!shaped) throw new Error(`${o.recipe.name} is not available in ${o.ratio}`);
  const recipe: Recipe = { ...shaped, canvas: { ...shaped.canvas, fps: { num: o.fps, den: 1 } } };
  const byId = new Map(o.assets.map((a) => [a.id, a]));
  const messages: string[] = [];
  const pick = (inputId: string) => (o.values.media[inputId] ?? []).map((m) => byId.get(m.assetId)).filter((a): a is MediaAsset => !!a);

  const mediaInputs = recipe.inputs.filter((i) => i.kind === 'media');
  const musicInput = recipe.music?.inputId ? mediaInputs.find((i) => i.id === recipe.music!.inputId) : undefined;
  const clipInputs = mediaInputs.filter((i) => i !== musicInput);

  // 1. analyse clips (score, near-duplicates)
  const base: Array<Omit<AssemblyClip, 'score' | 'groupId' | 'bestStartFrame' | 'captureTimeMs'> & { input: string }> = [];
  for (const input of clipInputs) {
    for (const a of pick(input.id)) {
      const kind = timelineKind(a);
      if (kind) base.push({ assetId: a.id, name: a.name, src: a.src, kind, width: a.width, height: a.height, durationInFrames: a.durationInFrames, input: input.id, ...(a.transcript?.length ? { transcript: a.transcript } : {}) });
    }
  }
  // a few clips at a time: each is one ffmpeg decode, and 3 in flight is ~2x faster than 1 on 4K footage
  const results: Array<ClipFeatures | null> = new Array(base.length).fill(null);
  let next = 0;
  let done = 0;
  o.onProgress?.(`Analysing clips 0/${base.length}`);
  await Promise.all(Array.from({ length: Math.min(ANALYSIS_CONCURRENCY, base.length) }, async () => {
    while (next < base.length) {
      const i = next++;
      results[i] = await api.clipFeatures(byId.get(base[i]!.assetId)!, o.fps).catch(() => null);
      o.onProgress?.(`Analysing clips ${++done}/${base.length}`);
    }
  }));
  const features: ClipFeatures[] = [];
  base.forEach((b, i) => {
    const f = results[i];
    if (f) features.push({ ...f, assetId: b.assetId });
    else messages.push(`${b.name}: could not be analysed, using a neutral score`);
  });
  const minShot = Math.max(1, Math.round(o.fps * (clipInputs[0]?.kind === 'media' ? clipInputs[0].constraints?.minClipSec ?? 0.3 : 0.3)));
  const tags = await (api.shotTags?.(base.map((b) => byId.get(b.assetId)!), o.onProgress) ?? Promise.resolve(new Map<string, ClipShotTags>())).catch(() => new Map<string, ClipShotTags>());
  // RS-1282: who is in each clip, only when the plan asks for people (reading faces the first time takes about a minute)
  const people = o.plan?.people && api.people ? await api.people(base.map((b) => byId.get(b.assetId)!)).catch(() => null) : null;
  // RS-1284: the map graphics' pictures and routes, from every clip's GPS (the trip is all the footage, not just the shots used)
  const geo: Record<number, Record<string, unknown>> = {};
  const geoGraphics = (o.plan?.graphics ?? []).map((g, k) => ({ g, k, def: graphicById(g.graphic) })).filter((x) => x.def?.geo);
  if (geoGraphics.length) {
    if (!api.geoGraphic) messages.push('Map graphics need the local server; they are left out.');
    else {
      o.onProgress?.('Drawing the maps');
      const all = base.map((b) => byId.get(b.assetId)!);
      for (const { g, k, def } of geoGraphics) {
        const p = g.params ?? {};
        const clipRef = typeof p.clip === 'string' ? /^#?(\d+)$/.exec(p.clip.trim()) : null;
        const r = await api.geoGraphic({
          graphic: def!.id, clips: all, width: recipe.canvas.width, height: recipe.canvas.height,
          ...(typeof p.tiles === 'string' ? { tiles: p.tiles } : {}), ...(typeof p.gpx === 'string' && p.gpx.trim() ? { gpx: p.gpx.trim() } : {}),
          ...(typeof p.follow === 'string' ? { follow: p.follow } : {}), ...(clipRef ? { at: Number(clipRef[1]) - 1 } : {}),
        }).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
        if ('error' in r) messages.push(`graphics[${k}] (${def!.id}): ${r.error}`);
        else { geo[k] = r.props; for (const n of r.notes) messages.push(`graphics[${k}] (${def!.id}): ${n}`); }
      }
    }
  }
  const scored = toAssemblyClips(base.map(({ input: _i, ...rest }) => rest), features, minShot, undefined, recipe.canvas.width / recipe.canvas.height);
  // optional: enhance photos that would be enlarged a lot, so they stay full-bleed and sharper instead of soft or blurred-fit
  if (o.values.params[ENHANCE_PHOTOS_PARAM] === true && api.upscale) {
    let enhanced = 0;
    for (let i = 0; i < scored.length; i += 1) {
      const c = scored[i]!;
      if (c.kind !== 'image' || coverEnlargement(c.width ?? 0, c.height ?? 0, recipe.canvas) <= ENHANCE_ABOVE) continue;
      o.onProgress?.(`Enhancing small photos ${enhanced + 1}`);
      const up = await api.upscale(byId.get(c.baseAssetId ?? c.assetId)!).catch(() => null);
      if (up) { scored[i] = { ...c, src: up.src, width: up.width, height: up.height }; enhanced += 1; }
    }
    if (enhanced) messages.push(`Enhanced ${enhanced} small photo${enhanced === 1 ? '' : 's'} 2x (copies; your originals are unchanged).`);
  }
  // clips without features keep a neutral score so they are still usable
  const clips = scored.map((c) => {
    const t = tags.get(c.assetId);
    const color = features.find((f) => f.assetId === c.assetId)?.color;
    const inClip = people?.byClip[c.baseAssetId ?? c.assetId] ?? [];
    const peopleAt = Object.fromEntries(inClip.map((p) => [p.id, p.spans]));
    const sideways = (o.sideways ?? people?.sideways)?.[c.baseAssetId ?? c.assetId];
    const withTag = { ...c, ...(sideways && c.sourceAnalysis ? { sourceAnalysis: { ...c.sourceAnalysis, sideways } } : {}), ...(color ? { color } : {}), ...(t ? { shot: { top: t.top, confidence: t.confidence, scores: t.scores } } : {}), ...(inClip.length ? { people: inClip.map((p) => p.id), peopleAt } : {}) };
    return features.some((f) => f.assetId === c.assetId) ? withTag : { ...withTag, score: 0.5 };
  });
  const primary = clips.filter((c) => base.find((b) => b.assetId === c.assetId)?.input === clipInputs[0]?.id);
  const secondary = clips.filter((c) => base.find((b) => b.assetId === c.assetId)?.input !== clipInputs[0]?.id);

  // 2. music grid
  let music: AssemblyMusic | undefined;
  const musicAsset = musicInput ? pick(musicInput.id)[0] : undefined;
  if (musicAsset) {
    o.onProgress?.('Finding the beat');
    const grid = await api.musicGrid(musicAsset).catch(() => null);
    if (grid) music = { assetId: musicAsset.id, name: musicAsset.name, src: musicAsset.src, ...grid, ...(o.lyrics?.length ? { lyrics: o.lyrics } : {}), ...(o.vocalStarts?.length ? { vocalStarts: o.vocalStarts } : {}) };
    else messages.push('Could not find a steady beat in the song');
  }

  return {
    messages,
    input: {
      recipe, clips: primary, broll: secondary, music,
      texts: o.values.texts, params: o.values.params, seed: o.seed ?? 1,
      ...(o.plan ? { plan: o.plan } : {}),
      ...(people ? { people } : {}),
      ...(Object.keys(geo).length ? { geo } : {}),
      ...(o.voiceover ? { voiceover: o.voiceover } : {}),
    },
  };
}

/** The saved run: the assembler's record plus which assets went into which input. */
export function runRecord(result: AssembleResult, values: SetupValues): RecipeRunRecord {
  const media = Object.fromEntries(Object.entries(values.media).map(([k, v]) => [k, v.map((m) => m.assetId)]));
  return { ...result.run, media };
}

/** Put the song's beat grid on the music clip so snapping (RS-403) works without re-analysis. */
export function withBeatGrid(actions: AtomicAction[], music: AssemblyMusic | undefined): AtomicAction[] {
  if (!music) return actions;
  const rsBeats = { beatTimesSec: music.beatTimesSec, beatsPerBar: music.beatsPerBar, downbeatIndex: music.downbeatIndex };
  return actions.map((a) => (a.type === 'add' && a.item.kind === 'audio' && a.item.sourceAssetId === music.assetId
    ? { ...a, item: { ...a.item, props: { ...(a.item.props ?? {}), rsBeats } } }
    : a));
}

/** Fill the canvas with each selected shot, panned to its face/subject in the source range it plays. */
export const MISMATCH_FIT_PARAM = 'mismatchFit';
/** RS-903: how clips whose shape differs from the canvas are framed: cropped to fill, or fitted whole over a blurred copy. */
export type MismatchFit = 'fill' | 'blur' | 'auto';
/** 'auto' (the default) crops to fill but fits the whole picture over a blurred copy when filling would enlarge it past the soft limit. */
export const mismatchFitOf = (params: Record<string, unknown>): MismatchFit => params[MISMATCH_FIT_PARAM] === 'blur' ? 'blur' : params[MISMATCH_FIT_PARAM] === 'fill' ? 'fill' : 'auto';

/**
 * RS-1316: a section asked to show its shots whole, for the wide ones in it; an upright 3:4 photo beside them fills the
 * frame with three quarters of itself and needs no blurred bands (they ran through a whole trek reel, 2026-12-24).
 */
export function nearlyFills(w: number, h: number, canvas: { width: number; height: number }): boolean {
  if (!(w > 0 && h > 0)) return false;
  const a = w / h, b = canvas.width / canvas.height;
  return Math.min(a, b) / Math.max(a, b) >= 0.7;
}

/** The widest a held photo may travel, frame widths a second: past this faces smear by. */
const PAN_MAX = 0.55;

/**
 * RS-1316: the x keyframes (% of canvas) that carry a wide photo from its left end to its right while it fills the frame,
 * so a group photo closes a reel full screen instead of as a strip between blurred bands. Null when it is not wide, too
 * small to fill the frame sharply, or on screen too short to read.
 */
export function photoPan(w: number, h: number, canvas: { width: number; height: number }, frames: number, fps: number): Keyframe[] | null {
  if (!(w > 0 && h > 0 && frames > 1 && fps > 0)) return null;
  const across = (w / h) / (canvas.width / canvas.height) - 1;
  if (nearlyFills(w, h, canvas) || across <= 0 || canvas.height / h > 2 || across / (frames / fps) > PAN_MAX) return null;
  const x = Math.round(across * 46 * 100) / 100;
  return [{ frame: 0, value: x, easing: 'easeInOut' }, { frame: frames - 1, value: -x }];
}

const withPan = (p: Pick<TimelineItem, 'transform' | 'keyframes'>, x: Keyframe[] | null, own?: TimelineItem['keyframes']): Pick<TimelineItem, 'transform' | 'keyframes'> =>
  x ? { ...p, keyframes: { ...own, ...p.keyframes, x } } : p;

/** Blurred fit for this clip? Always for 'blur', never for 'fill', and for 'auto' when the cover crop would be soft. */
export function usesBlurFit(fit: MismatchFit, sourceWidth: number, sourceHeight: number, canvas: { width: number; height: number }, fillScale: number): boolean {
  if (fit !== 'auto') return fit === 'blur';
  if (!(sourceWidth > 0 && sourceHeight > 0)) return false;
  return Math.min(canvas.width / sourceWidth, canvas.height / sourceHeight) * fillScale > UPSCALE_SOFT;
}

/**
 * RS-1287: the colour of the stretch a timeline item plays (its windows, weighted by overlap) and how good that stretch is;
 * a photo or a clip analysed before window colours has the clip's mean colour only.
 */
export function shotColorOf(clip: AssemblyClip, start: number, end: number): { color: ShotColor; quality: number } | null {
  const parts = (clip.sourceAnalysis?.windows ?? []).flatMap((w) => {
    const weight = Math.min(end, w.endFrame) - Math.max(start, w.startFrame);
    return weight > 0 && w.color ? [{ color: w.color, weight, score: w.score }] : [];
  });
  const total = parts.reduce((n, p) => n + p.weight, 0);
  const mixed = parts.length ? mixColors(parts) : undefined;
  if (mixed) return { color: mixed, quality: parts.reduce((n, p) => n + p.score * p.weight, 0) / total };
  return clip.color ? { color: { ...clip.color, luma: lumaOf(clip.color) }, quality: clip.score } : null;
}

export function withCropFocus(actions: AtomicAction[], clips: AssemblyClip[], canvas: { width: number; height: number }, fit: MismatchFit = 'fill', notes?: string[], canvasFps = 30): AtomicAction[] {
  const byId = new Map(clips.map((clip) => [clip.assetId, clip]));
  // RS-1287: every shot's colour, balanced and matched within its scene, before the look
  const shots: MatchShot[] = [];
  const names = new Map<string, string>();
  for (const action of actions) {
    if (action.type !== 'add' || (action.item.kind !== 'video' && action.item.kind !== 'image')) continue;
    const clip = action.item.sourceAssetId ? byId.get(action.item.sourceAssetId) : undefined;
    if (!clip) continue;
    const start = action.item.srcInFrame ?? 0;
    const read = shotColorOf(clip, start, start + action.item.durationInFrames * (action.item.playbackRate ?? 1));
    if (!read) continue;
    shots.push({ key: action.item.id, color: read.color, quality: read.quality, ...(clip.captureTimeMs !== undefined ? { captureTimeMs: clip.captureTimeMs } : {}), ...(clip.camera ? { camera: clip.camera } : {}) });
    names.set(action.item.id, clip.name);
  }
  const matches = planColorMatch(shots);
  const note = colorMatchNote(matches, (key) => names.get(key) ?? key);
  if (note) notes?.push(note);
  return actions.map((action) => {
    if (action.type !== 'add' || (action.item.kind !== 'video' && action.item.kind !== 'image')) return action;
    const clip = action.item.sourceAssetId ? byId.get(action.item.sourceAssetId) : undefined;
    if (!clip) return action;
    const start = action.item.srcInFrame ?? 0;
    const end = start + action.item.durationInFrames * (action.item.playbackRate ?? 1);
    const gain = matches.get(action.item.id)?.gain;
    const focus = focusForRange(clip, start, end);
    // RS-1286: bars around the picture are cropped off (the picture inside them covers the canvas), whatever the fit
    const flaws = clip.sourceAnalysis?.flaws;
    const content = flaws?.content ? fillTransformForContent(clip.width ?? 0, clip.height ?? 0, canvas.width, canvas.height, flaws.content) : null;
    const fill = content ?? fillTransformForFocus(clip.width ?? 0, clip.height ?? 0, canvas.width, canvas.height, focus);
    // a director section with fit 'whole' (rsFit 'blur') shows its shots uncropped over a blurred copy, and its hook (rsFit
    // 'fill') crops to fill, whatever the reel's setting
    const rsFit = (action.item.props as { rsFit?: unknown } | undefined)?.rsFit;
    // RS-1316: a wide photo held with no words on it fills the frame and travels across everybody in it
    const pan = fill && !content && rsFit === 'pan' ? photoPan(clip.width ?? 0, clip.height ?? 0, canvas, action.item.durationInFrames, canvasFps) : null;
    const asked = (rsFit === 'blur' || (rsFit === 'pan' && !pan)) && !nearlyFills(clip.width ?? 0, clip.height ?? 0, canvas);
    const blur = !!fill && !content && rsFit !== 'fill' && (asked || (rsFit !== 'blur' && rsFit !== 'pan' && usesBlurFit(fit, clip.width ?? 0, clip.height ?? 0, canvas, fill.scale)));
    // RS-1319: the person cut out over a photo-3d picture has no blurred copy of its own: drawn over the picture, it hid all
    // of it but the people
    const front = !!(action.item.props as { rsFront?: unknown } | undefined)?.rsFront;
    // RS-1286: a shaky clip from another phone is steadied after the compile (steadyClips.ts)
    const shaky = action.item.kind === 'video' && isShaky(flaws);
    return { ...action, item: { ...action.item,
      width: action.item.width ?? clip.width, height: action.item.height ?? clip.height,
      ...(shaky || content ? { props: { ...(action.item.props ?? {}), ...(shaky ? { rsShaky: flaws!.shake } : {}), ...(content ? { rsBars: true } : {}) } } : {}),
      // the correction comes first, so a look or effect on top works on matched shots
      ...(gain && !action.item.effects?.some((e) => e.id === MATCH_EFFECT_ID) ? { effects: [matchEffect(gain), ...(action.item.effects ?? [])] } : {}),
      // Slot-placed clips (collage cells, split-screen halves) already carry their own transform: leave them.
      // the director's base footage is on V2 (over its black canvas on V1): rsFillBase lets the fill draw there
      // (upstream allows it on V1 only, so fit 'whole' was cropped like any shot; Ghoradeshwar runs 2026-12-08)
      ...(fill && !action.item.transform && blur && !front ? { backgroundFill: true, props: { ...(action.item.props ?? {}), ...(shaky ? { rsShaky: flaws!.shake } : {}), ...(content ? { rsBars: true } : {}), rsFillBase: true } } : {}),
      ...(fill && !action.item.transform && !blur ? withPan(fillPlacement(action.item, fill), pan, action.item.keyframes) : {}),
    } };
  });
}



/**
 * The cover placement of a clip. A clip that animates its scale (a push in, a punch, a 3D zoom) gets the cover scale folded
 * into its scale keyframes instead: the editor takes a fixed transform scale over a scale keyframe, so the move would freeze.
 */
function fillPlacement(item: Pick<TimelineItem, 'keyframes'>, fill: { scale: number; x: number; y: number }): Pick<TimelineItem, 'transform' | 'keyframes'> {
  const kfs = item.keyframes?.scale;
  if (!kfs?.length) return { transform: { scale: fill.scale, scaleX: fill.scale, scaleY: fill.scale, x: fill.x, y: fill.y } };
  return { transform: { x: fill.x, y: fill.y }, keyframes: { ...item.keyframes, scale: kfs.map((k) => ({ ...k, value: k.value * fill.scale })) } };
}

export async function runRecipe(api: AnalyzeApi, o: RunOptions): Promise<RunOutcome> {
  const errors = validateSetup(o.recipe, o.values, o.assets);
  if (errors.length) throw new Error(errors.map((e) => `${o.recipe.inputs.find((i) => i.id === e.field)?.label ?? o.recipe.params.find((p) => p.id === e.field)?.label ?? e.field}: ${e.message}`).join('; '));
  const { input, messages } = await prepareAssembly(api, o);
  o.onProgress?.('Assembling');
  const result = assemble(input);
  messages.push(...result.report.warnings);
  const run = runRecord(result, o.values);
  if (!result.action) return { result, action: null, messages, run };

  const prefix: AtomicAction[] = [
    ...(o.replaceTimeline ? [{ type: 'clear' } as AtomicAction] : []),
    // RS-1304: contain, the fit every placement here is computed for (the fill transform, slot covers, title and face
    // bands, the quality lint). It was 'cover', which zoomed every shot not of the canvas's shape twice.
    { type: 'setCanvas', width: input.recipe.canvas.width, height: input.recipe.canvas.height, fit: 'contain' } as AtomicAction,
  ];
  return {
    result, messages, run, ...(input.plan ? { plan: input.plan } : {}),
    action: { type: 'batch', label: result.action.label, actions: [...prefix, ...withFrontCutouts(withRecipeLook(withTitleClear(withCropFocus(withBeatGrid(result.action.actions, input.music), [...input.clips, ...(input.broll ?? [])], input.recipe.canvas, mismatchFitOf(o.values.params), messages, input.recipe.canvas.fps.num / input.recipe.canvas.fps.den), [...input.clips, ...(input.broll ?? [])], input.recipe.canvas), input.recipe))] },
  };
}
