// RS-1320: a shot plan built end to end: the clips analysed and the beat found as for any reel, the shots laid on the
// song, the things the joins need found and followed, then the timeline drawn as one undo step.
import type { ObjectTrack, ObjectTrackRequest } from '../../../shared/reelsmith/objectTrack';
import { BLACK, SHOT_LOOK, type ShotPlan } from '../../../shared/reelsmith/shotPlan';
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { AtomicAction, BatchAction } from '../../editor/reducerActions';
import type { MediaAsset } from '../../editor/types';
import { stableId } from '../assembler/rng';
import { beatClock, directorRecipe } from '../director/directorClock';
import { sfxActions } from '../director/sfx';
import { voiceClips } from '../agent/voiceClips';
import { songDuck } from '../director/naturalSound';
import { songStart } from '../director/songWindow';
import { MATCH_EFFECT_ID } from '../shotMatch';
import { withRecipeLook } from '../recipeLook';
import { prepareAssembly, withBeatGrid, withCropFocus, type AnalyzeApi } from '../runRecipe';
import { withScriptFonts } from '../scriptFonts';
import { defaultValues } from '../setupForm';
import { compileShots, withShotCutouts } from './compileShots';
import type { PeopleFinder } from '../director/aimMarkers';
import { textOffFaces } from './textOffFaces';
import { layoutShots, type Tracks } from './layoutShots';
import { endingNotes, withBurstHits, type GroupsSeen } from './shotEnding';
import { dropStart, shapeNotes } from './shotShape';
import { shotSound } from './shotSound';

export type TrackObjects = (requests: ObjectTrackRequest[]) => Promise<Array<ObjectTrack | { error: string }>>;
export interface ShotBuild {
  action: BatchAction;
  messages: string[];
  report: { totalFrames: number; seconds: number; musicStartSec: number; joins: Array<{ shot: number; type: string; asked: string }>; shots: Array<{ shot: number; clip: string; from: number; to: number }>; /** words and layers, for looking at them */ over: Array<{ what: string; from: number; to: number }> };
}

/**
 * Hard joins put two scenes side by side on purpose, so shots are only nudged towards each other: matched as fully as a
 * montage is, a car interior was lifted 22% and its windows and roof burned out (Goa, 2026-12-25).
 */
const MATCH_ROOM = 0.05;
function gentleMatch(actions: AtomicAction[]): AtomicAction[] {
  return actions.map((a) => (a.type !== 'add' || !a.item.effects?.some((e) => e.id === MATCH_EFFECT_ID) ? a : { ...a, item: { ...a.item, effects: a.item.effects.map((e) => {
    const gain = e.id === MATCH_EFFECT_ID ? e.overrides?.gainColor as unknown : undefined;
    return Array.isArray(gain) ? { ...e, overrides: { ...e.overrides, gainColor: gain.map((g: number) => Math.min(0.5 + MATCH_ROOM, Math.max(0.5 - MATCH_ROOM, g))) } } : e;
  }) } } as AtomicAction));
}

export async function buildShots(api: AnalyzeApi, trackObjects: TrackObjects, o: { plan: ShotPlan; assets: MediaAsset[]; fps: number; seed?: number; replaceTimeline?: boolean; onProgress?: (text: string) => void; findPeople?: PeopleFinder; /** RS-1328: how many friends each clip shows, and where the most are together */ groups?: GroupsSeen }): Promise<ShotBuild> {
  const { plan, fps } = o;
  const seed = o.seed ?? 1;
  const base = directorRecipe({ ...plan, look: plan.look ?? SHOT_LOOK });
  const values = defaultValues(base);
  // only the clips the plan names are analysed: a join edit of eight shots should not wait for fifty clips
  const named = new Set([...plan.shots, ...(plan.layers ?? [])].map((s) => s.clip.split('@')[0]!).filter((x) => x !== BLACK));
  values.media.clips = o.assets.filter((a) => named.has(a.id) && (a.kind === 'video' || a.kind === 'image')).map((a) => ({ assetId: a.id, kind: a.kind as 'video' | 'image' }));
  if (plan.music) values.media.music = [{ assetId: plan.music, kind: 'audio' }];
  const { input, messages } = await prepareAssembly(api, { recipe: base, values, assets: o.assets, fps, replaceTimeline: true, seed, onProgress: o.onProgress });
  const canvas = input.recipe.canvas, frame = { W: canvas.width, H: canvas.height };
  const beats = plan.shots.reduce((n, s) => n + s.beats, 0);
  // RS-1325: the song is started so its lift falls on the drop
  const lift = input.music ? dropStart(plan, input.music) : null;
  const startSec = lift ?? (input.music ? songStart({ version: 1, ratio: plan.ratio, musicStart: plan.musicStart === 'drop' ? undefined : plan.musicStart, sections: [{ move: 'cut', beats }] } as ReelPlan, input.music) : 0);
  const laid = layoutShots(withBurstHits(plan), input.clips, beatClock(input.music, startSec), fps);
  if (!laid.shots.some((s) => !s.black)) throw new Error(`The plan has no shots that can be built: ${laid.warnings.join('; ')}`);
  const tracks: Tracks = new Map();
  if (laid.needs.length) {
    o.onProgress?.(`Finding ${[...new Set(laid.needs.map((n) => n.phrase))].join(', ')}`);
    const found = await trackObjects(laid.needs.map((n) => ({ src: n.src, phrase: n.phrase, fromSec: n.fromSec, toSec: n.toSec, rate: fps, ...(n.box ? { box: n.box, atSec: n.atSec } : {}) })));
    found.forEach((t, i) => { if ('error' in t) messages.push(`${laid.needs[i]!.phrase}: ${t.error}`); else tracks.set(laid.needs[i]!.key, t); });
  }
  const { actions, sfx, warnings, joins, lines } = compileShots(laid, tracks, frame, fps, seed);
  messages.push(...laid.warnings, ...warnings, ...endingNotes(plan, laid, o.groups, fps), ...shapeNotes(plan));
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
  const drawn = withShotCutouts(withRecipeLook(gentleMatch(withCropFocus(withBeatGrid(withScriptFonts(all), input.music), input.clips, canvas, 'fill', messages, fps)), input.recipe));
  messages.push(...await voiceClips(drawn, api, o.onProgress));
  if (o.findPeople) messages.push(...await textOffFaces(drawn, lines, o.assets, canvas, fps, o.findPeople));
  return {
    // the matching pass reports what it measured, not the gentle nudge that is kept
    messages: messages.filter((m) => !m.startsWith('Colour matched')),
    action: { type: 'batch', label: 'Director: build reel', actions: [...(o.replaceTimeline === false ? [] : [{ type: 'clear' } as AtomicAction]), { type: 'setCanvas', width: frame.W, height: frame.H, fit: 'contain' } as AtomicAction, ...drawn] },
    report: { totalFrames: laid.total, seconds: laid.total / fps, musicStartSec: startSec, joins, shots: laid.shots.map((s) => ({ shot: s.index, clip: s.clip.assetId, from: s.start / fps, to: s.end / fps })), over: [...laid.words.map((w) => ({ what: `words ${w.index} "${w.pieces.join('').slice(0, 24)}"`, from: w.start / fps, to: w.end / fps })), ...laid.layers.map((l) => ({ what: `layer ${l.index} ${l.layer.as}`, from: l.start / fps, to: l.end / fps }))] },
  };
}
