import type { SoundMoment } from '../../../shared/reelsmith/clipSounds';
import type { FootageFlaws } from '../../../shared/reelsmith/footageFlaws';
import type { ShotColor } from '../../../shared/reelsmith/shotColor';
import type { SongStructure } from '../../../shared/reelsmith/songStructure';
import type { Recipe } from '../../../shared/reelsmith/recipe';
import type { BatchAction } from '../../editor/reducerActions';
import type { ShotTag } from '../shotTags';
import type { FocusRect } from '../cropFocus';
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';

/** A media item the assembler may place. All frame values are at the recipe's fps. */
export interface AssemblyClip {
  assetId: string;
  /** set on an extra moment of a long video: the real asset it comes from (assetId is then "<asset>#<n>") */
  baseAssetId?: string;
  name: string;
  src: string;
  kind: 'video' | 'image';
  width?: number;
  height?: number;
  /** source length in frames (images: ignored, any length works) */
  durationInFrames: number;
  /** higher = better; produced by the scorer (RS-105), 0..1 */
  score: number;
  /** sharpness of the best window, 0..1 (absent without analysis) */
  sharpness?: number;
  /** near-duplicate group id; at most one clip per group is used */
  groupId?: string;
  /** mean display colour (0..1) from analysis; drives shot matching */
  color?: { r: number; g: number; b: number };
  /** capture time (epoch ms) for chronological ordering */
  captureTimeMs?: number;
  /** RS-1287: the camera that filmed it (make and model): shots from different phones are matched to each other */
  camera?: string;
  /** best window inside the source, frames (default: from 0) */
  bestStartFrame?: number;
  /** RS-1201: the director chose where this clip starts (frames); every use starts here */
  pinnedStartFrame?: number;
  /** RS-1282: the people in this clip (P1..), most seen first, and the stretches each shows (source seconds) */
  people?: string[];
  peopleAt?: Record<string, Array<[number, number]>>;
  /** set by the director's casting: the person this use of the clip was cast for (it starts where they show) */
  castFor?: string;
  /** Scored source windows and hard cuts, retained for duration-aware placement. */
  sourceAnalysis?: {
    minShotFrames: number;
    windows: Array<{ startFrame: number; endFrame: number; score: number; focusRect?: FocusRect; exposure?: number; speech?: boolean; level?: number; text?: boolean; color?: ShotColor }>;
    shotBoundariesFrame: number[];
    /** M12: the clip's motion at each sample, so a shot holds a whole action */
    motionCurve?: { hz: number; values: number[] };
    /** RS-1281: where the picture moves at each sample (0..1 of the frame each way, + = right and down) */
    panCurve?: { hz: number; dx: number[]; dy: number[] };
    /** RS-1313: the picture's brightness (0..1) at each sample, so a shot keeps out of a strobe's black */
    lightCurve?: { hz: number; values: number[] };
    /** RS-1319: the source seconds filmed with the phone turned (everybody lies on their side) */
    sideways?: Array<[number, number]>;
    /** RS-1285: what is heard in it, source seconds */
    sounds?: SoundMoment[];
    /** RS-1286: text burned in (avoided), bars (cropped off), shake (steadied when not from an iPhone) */
    flaws?: FootageFlaws;
  };
  /** RS-109: what the clip shows, from the local visual model (absent when the model is not installed) */
  shot?: { top: ShotTag; confidence: number; scores: Record<ShotTag, number> };
  /** optional place name for labels */
  place?: string;
  /** word-timed transcript in source ms (talking clips) */
  transcript?: Array<{ text: string; start: number; end: number }>;
}

/** RS-1251: the user's narration for a director reel: played whole, its words become the captions. */
export interface AssemblyVoiceover {
  assetId: string;
  name: string;
  src: string;
  /** audio or video (a video's sound only; its picture is not placed by this) */
  kind: 'audio' | 'video';
  durationSec: number;
  /** word-timed transcript in source ms; none = no captions */
  transcript?: Array<{ text: string; start: number; end: number }>;
}

export interface AssemblyMusic {
  assetId: string;
  name: string;
  src: string;
  durationSec: number;
  /** beat times in seconds in the source, ascending */
  beatTimesSec: number[];
  beatsPerBar: number;
  /** index in beatTimesSec of the first downbeat */
  downbeatIndex: number;
  /** start of the loudest section, if analysed */
  loudestStartSec?: number;
  /** detected drop time in the source song (RS-203) */
  dropSec?: number;
  /** RS-1253: the song's sung words (ms in the song file), for a lyric reel */
  lyrics?: Array<{ text: string; start: number; end: number }>;
  /** M12: song seconds where each sung phrase starts (from the song's transcript), so lines come in with the singer */
  vocalStarts?: number[];
  /** RS-1224: loudness of each beat (any positive scale), for the director's song map */
  energyPerBeat?: number[];
  /** RS-1278: chroma frames (12 pitch classes) every hopSec of the song, for where its chorus repeats */
  chroma?: { hopSec: number; frames: number[][] };
  /** RS-1294: the song's sections from the local song model, once it has analysed the song */
  structure?: SongStructure;
  /** RS-1280: the song's real hits: song seconds, ascending, and how hard each hits (0-1, the song's strong hits ~1) */
  onsets?: { sec: number[]; strength: number[] };
}

export interface AssembleInput {
  recipe: Recipe;
  clips: AssemblyClip[];
  /** B-roll pool for captioned-story@1 */
  broll?: AssemblyClip[];
  music?: AssemblyMusic;
  /** RS-1251: director@1 only */
  voiceover?: AssemblyVoiceover;
  texts: Record<string, string>;
  params: Record<string, string | number | boolean>;
  seed: number;
  /** RS-1201: the agent's plan, for director@1 */
  plan?: ReelPlan;
  /** RS-1282: the people across the clips (read when the plan has `people`) */
  people?: { people: Array<{ id: string; name?: string }> };
  /** RS-1284: the props of each map graphic (by plan.graphics index), made on the server from the clips' GPS */
  geo?: Record<number, Record<string, unknown>>;
}

export interface PlannedShot {
  section: string;
  startBeat: number;
  lengthBeats: number;
  startFrame: number;
  durationInFrames: number;
  transition?: string;
}

export interface AssembleReport {
  shots: number;
  usedAssetIds: string[];
  musicStartSec: number;
  totalFrames: number;
  warnings: string[];
  /** set when the recipe's policy is askUser and footage is short */
  needsMoreMedia?: { have: number; need: number };
  /** RS-109: how shots were cast by content, when they were */
  castingNote?: string;
  /** director@1 (RS-1216): each section's clips as cast and the source frame of each shot, so a fix can rebuild them unchanged */
  sectionClips?: string[][];
  sectionMoments?: number[][];
  /** RS-1255: every footage shot placed: its clip, where in the clip it starts (source frame) and how long it plays, for the pick audit */
  momentUse?: Array<{ section: number; assetId: string; inFrame: number; frames: number }>;
  /** seconds of each shot (cuts on the base lane), for the pace check against a reference reel */
  shotSec?: number[];
  /** RS-1228: how far the subject jumps across the frame at each fast cut (0..1 of the frame), by section */
  eyeJumps?: Array<{ section: number; at: number; jump: number }>;
  /** RS-1281: fast cuts where the movement turns round across the cut */
  flips?: Array<{ section: number; at: number }>;
  /** RS-1225: shots where someone talks while the clip's sound is off under the song */
  voices?: Array<{ section: number; at: number; seconds: number }>;
  /** RS-1285: a laugh, cheer or splash on screen with its sound off; heard shots whose own sound is music */
  heard?: Array<{ section: number; at: number; sound: string; peak: number }>;
  musicHeard?: Array<{ section: number; at: number }>;
  /** M12: sections whose line waits for the singer, and how long after the cut it comes in (s) */
  lineEntries?: Array<{ section: number; afterSec: number }>;
  /** M12: the agent's pinned starts moved so a clear action completes inside the shot (s; + later, - earlier) */
  actionFits?: Array<{ section: number; assetId: string; shiftSec: number }>;
  /** RS-1281: sections whose shots the build put in a new order (or moved the starts of) so the cuts flow: how many
   * shots moved, the median subject jump across the cuts (0..1 of the frame) and direction flips, before and after */
  flowOrders?: Array<{ section: number; moved: number; eyeBefore?: number; eyeAfter?: number; flipsBefore: number; flipsAfter: number }>;
}

/** Stored with the project (RS-108) so the run can be repeated. */
export interface RecipeRunRecord {
  recipeId: string;
  recipeVersion: string;
  /** RS-901: output shape, so re-cuts from chat rebuild the same canvas (absent = the recipe's own canvas) */
  ratio?: string;
  assembler: string;
  seed: number;
  params: Record<string, string | number | boolean>;
  texts: Record<string, string>;
  assetIds: string[];
  /** RS-108: asset ids per recipe input, so the run can be rebuilt from chat */
  media?: Record<string, string[]>;
}

export interface AssembleResult {
  action: BatchAction | null;
  report: AssembleReport;
  run: RecipeRunRecord;
}
