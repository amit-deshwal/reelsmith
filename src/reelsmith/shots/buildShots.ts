// RS-1320: a shot plan built end to end: the clips analysed and the beat found as for any reel, the shots laid on the
// song, the things the joins need found and followed, then the timeline drawn as one undo step.
import type { ObjectTrack, ObjectTrackRequest } from '../../../shared/reelsmith/objectTrack';
import { BLACK, SHOT_LOOK, type ShotPlan } from '../../../shared/reelsmith/shotPlan';
import { RATIO_SIZES, type RatioId } from '../../../shared/reelsmith/ratios';
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { AtomicAction, BatchAction } from '../../editor/reducerActions';
import type { MediaAsset } from '../../editor/types';
import { stableId } from '../assembler/rng';
import { beatClock, directorRecipe } from '../director/directorClock';
import { sfxActions } from '../director/sfx';
import { voiceClips } from '../agent/voiceClips';
import { songDuck } from '../director/naturalSound';
import { songStart } from '../director/songWindow';
import { withRecipeLook } from '../recipeLook';
import { prepareAssembly, withBeatGrid, withCropFocus, type AnalyzeApi } from '../runRecipe';
import { withScriptFonts } from '../scriptFonts';
import { defaultValues } from '../setupForm';
import { compileShots, withShotCutouts } from './compileShots';
import type { PeopleFinder } from '../director/aimMarkers';
import type { ShotLooker } from '../captionPlace';
import { textOffFaces, wordsInSafeArea } from './textOffFaces';
import { readingNotes } from './wordNotes';
import { keepBehind, resizeShotPlan } from './reshapeShots';
import { stageClock, type StageTimes } from './stageTimes';
import { layoutShots, type Tracks } from './layoutShots';
import { smoothShots, slowShots, steadyShots } from './finishShots';
import { keepOpeningFace } from './opening';
import { evenShotColour } from './shotColour';
import { smoothSlowClips } from '../agent/smoothSlowClips';
import { once } from '../director/lookMemo';
import { burstShots, endingNotes, withBurstHits, type GroupsSeen } from './shotEnding';
import { dropLift, dropStart, shapeNotes, wholeDrop } from './shotShape';
import { shotSound } from './shotSound';

export type TrackObjects = (requests: ObjectTrackRequest[]) => Promise<Array<ObjectTrack | { error: string }>>;
export interface ShotBuild {
  action: BatchAction;
  messages: string[];
  report: { totalFrames: number; seconds: number; musicStartSec: number; /** where the drop lands, and whether the song gets louder there */ drop?: { reelSec: number; songSec: number; rises: boolean }; /** the closing burst's shots */ burst: number[]; joins: Array<{ shot: number; type: string; asked: string }>; shots: Array<{ shot: number; clip: string; from: number; to: number; black?: boolean }>; /** words and layers, for looking at them */ over: Array<{ what: string; from: number; to: number }>; /** ms each stage took, for whoever works on the build's speed; the agent is not shown it */ ms: StageTimes };
}

export async function buildShots(api: AnalyzeApi, trackObjects: TrackObjects, o: { plan: ShotPlan; assets: MediaAsset[]; fps: number; seed?: number; replaceTimeline?: boolean; onProgress?: (text: string) => void; findPeople?: PeopleFinder; /** RS-1328: how many friends each clip shows, and where the most are together */ groups?: GroupsSeen; /** the song second to start at when the drop finds no lift to land on */ songFallback?: number; look?: ShotLooker; /** by assetId, the seconds filmed with the phone turned */ sideways?: Record<string, Array<[number, number]>>; /** what stage 1 says the reel could open on */ openers?: readonly string[]; /** RS-1333: a built plan, laid out in another shape from the same song second; its shots and moments stay */ reshape?: { ratio: RatioId; songAt?: number } }): Promise<ShotBuild> {
  const { fps } = o, times = stageClock();
  let plan = o.plan.music ? wholeDrop(o.plan) : o.plan;
  const first = plan;
  if (o.reshape) plan = resizeShotPlan(plan, o.reshape.ratio);
  const seed = o.seed ?? 1;
  const base = directorRecipe({ ...plan, look: plan.look ?? SHOT_LOOK });
  const values = defaultValues(base);
  // only the clips the plan names are analysed: a join edit of eight shots should not wait for fifty clips
  const clipIds = new Set([...plan.shots, ...(plan.layers ?? [])].map((s) => s.clip.split('@')[0]!).filter((x) => x !== BLACK));
  values.media.clips = o.assets.filter((a) => clipIds.has(a.id) && (a.kind === 'video' || a.kind === 'image')).map((a) => ({ assetId: a.id, kind: a.kind as 'video' | 'image' }));
  if (plan.music) values.media.music = [{ assetId: plan.music, kind: 'audio' }];
  const { input, messages } = await times.run('analysis', () => prepareAssembly(api, { recipe: base, values, assets: o.assets, fps, replaceTimeline: true, seed, onProgress: o.onProgress, ...(o.sideways ? { sideways: o.sideways } : {}) }));
  const canvas = input.recipe.canvas, frame = { W: canvas.width, H: canvas.height };
  const beats = plan.shots.reduce((n, s) => n + s.beats, 0);
  // RS-1325: the song is started so its lift falls on the drop
  const lift = input.music ? dropStart(plan, input.music) : null;
  const named = plan.musicStart === 'drop' ? undefined : plan.musicStart;
  const startSec = o.reshape?.songAt ?? lift ?? (input.music ? songStart({ version: 1, ratio: plan.ratio, musicStart: named ?? o.songFallback, sections: [{ move: 'cut', beats }] } as ReelPlan, input.music) : 0);
  const lands = input.music ? dropLift(plan, input.music, startSec) : null;
  if (lands && !lands.rises && !o.reshape) messages.push(`The drop is at ${lands.reelSec.toFixed(1)} s of the reel (${lands.songSec.toFixed(1)} s of the song), where the song does not get louder${named === undefined ? '' : ': leave musicStart out unless the user named it, and the song is started so its lift falls there'}.`);
  const lay = (p = plan) => layoutShots(withBurstHits(p), input.clips, beatClock(input.music, startSec), fps);
  let laid = lay();
  if (o.findPeople && !o.reshape) {
    const opening = await times.run('opening', () => keepOpeningFace(plan, laid, fps, o.findPeople!, o.openers));
    if (opening.moved) { plan = opening.plan; laid = lay(); }
    if (opening.note) messages.unshift(opening.note);
  }
  if (!laid.shots.some((s) => !s.black)) throw new Error(`The plan has no shots that can be built: ${laid.warnings.join('; ')}`);
  const tracks: Tracks = new Map();
  if (laid.needs.length) {
    o.onProgress?.(`Finding ${[...new Set(laid.needs.map((n) => n.phrase))].join(', ')}`);
    const found = await times.run('tracking', () => trackObjects(laid.needs.map((n) => ({ src: n.src, phrase: n.phrase, fromSec: n.fromSec, toSec: n.toSec, rate: fps, ...(n.solid ? { solid: n.solid } : {}), ...(n.box ? { box: n.box, atSec: n.atSec } : {}) }))));
    found.forEach((t, i) => { if ('error' in t) messages.push(`${laid.needs[i]!.phrase}: ${t.error}`); else tracks.set(laid.needs[i]!.key, t); });
  }
  if (o.reshape) {
    const size = RATIO_SIZES[first.ratio], old = lay(first), f = { W: size.width, H: size.height };
    const kept = keepBehind(plan, { laid: old, f, thingAt: compileShots(old, tracks, f, fps, seed).thingAt }, { laid, f: frame, thingAt: compileShots(laid, tracks, frame, fps, seed).thingAt });
    plan = kept.plan; laid = lay();
    messages.push(...kept.notes);
  }
  const { actions, sfx, warnings, joins, lines } = compileShots(laid, tracks, frame, fps, seed);
  // what the clips and the plan lack was said when the reel was first built
  messages.push(...(o.reshape ? warnings : [...laid.warnings, ...warnings, ...endingNotes(plan, laid, o.groups, fps), ...shapeNotes(plan)]));
  const id = (...p: Array<string | number>) => stableId('rs-shots', seed, ...p);
  // RS-1330: laughs and splashes heard, the song down for them
  const sound = shotSound(plan, laid, sfx, fps, id);
  messages.push(...sound.notes);
  const all: AtomicAction[] = [
    { type: 'add', startFrame: 0, item: { id: id('bg'), track: 'V1', kind: 'solid', name: 'Black canvas', durationInFrames: Math.max(1, laid.total), width: frame.W, height: frame.H, props: { color: '#000000', rsSection: 'canvas', rsShotPlan: plan } } as never },
    ...actions,
    ...sound.actions,
    ...sfxActions(plan.sfx === 'off' ? [] : sound.sfx, { fps, total: laid.total, level: plan.sfx ?? 'auto', id }),
  ];
  if (input.music) {
    const fade = Math.min(Math.round(0.5 * fps), Math.max(0, laid.total - 1));
    const duck = songDuck(sound.windows, 1, laid.total, fps);
    all.push({ type: 'add', startFrame: 0, item: { id: id('music'), track: 'A1', kind: 'audio', name: input.music.name, src: input.music.src, durationInFrames: Math.max(1, laid.total), srcInFrame: Math.round(startSec * fps), sourceAssetId: input.music.assetId, volume: 1, ...(fade > 0 ? { fadeOutFrames: fade } : {}), ...(duck.length ? { keyframes: { volume: duck } } : {}) } as never });
    if (laid.total / fps > input.music.durationSec - startSec) messages.push('The song ends before the reel does; start it earlier or shorten the reel.');
  }
  const drawn = withShotCutouts(withRecipeLook(evenShotColour(withCropFocus(withBeatGrid(withScriptFonts(all), input.music), input.clips, canvas, 'fill', messages, fps)), input.recipe));
  // steadied first, so slow motion is made from the steady picture
  messages.push(...await times.run('steadying', () => steadyShots(drawn, api, fps, o.onProgress)));
  messages.push(...await voiceClips(drawn, api, o.onProgress));
  // the slow copies are made on the server while this page looks for faces under the words; the swap below picks them up
  const copies = api.smoothSlow ? { smoothSlow: once(api.smoothSlow) } : {};
  void smoothSlowClips(slowShots(drawn).map((a) => ({ ...a })), copies, fps).catch(() => []);
  wordsInSafeArea(drawn, lines, canvas);
  if (o.findPeople) messages.push(...await textOffFaces(drawn, lines, o.assets, canvas, fps, o.findPeople, o.look, times.run));
  messages.push(...await times.run('slowMotion', () => smoothShots(drawn, copies, fps, o.onProgress)));
  messages.push(...readingNotes(laid.words, fps));
  return {
    // the matching pass reports what it measured, not the gentle nudge that is kept
    messages: messages.filter((m) => !m.startsWith('Colour matched')),
    action: { type: 'batch', label: 'Director: build reel', actions: [...(o.replaceTimeline === false ? [] : [{ type: 'clear' } as AtomicAction]), { type: 'setCanvas', width: frame.W, height: frame.H, fit: 'contain' } as AtomicAction, ...drawn] },
    report: { ms: times.done(), totalFrames: laid.total, seconds: laid.total / fps, musicStartSec: startSec, ...(lands ? { drop: lands } : {}), burst: burstShots(plan), joins, shots: laid.shots.map((s) => ({ shot: s.index, clip: s.clip.assetId, from: s.start / fps, to: s.end / fps, ...(s.black ? { black: true } : {}) })), over: [...laid.words.map((w) => ({ what: `words ${w.index} "${w.pieces.join('').slice(0, 24)}"`, from: w.start / fps, to: w.end / fps })), ...laid.layers.map((l) => ({ what: `layer ${l.index} ${l.layer.as}`, from: l.start / fps, to: l.end / fps }))] },
  };
}
