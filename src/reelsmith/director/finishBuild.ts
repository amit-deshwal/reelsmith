// The steps after a director plan is compiled that need the media (people, reversed copies), shared by the agent's
// build (reels_director_build/fix).
import type { AtomicAction } from '../../editor/reducerActions';
import type { MediaAsset } from '../../editor/types';
import type { AnalyzeApi } from '../runRecipe';
import { aimMarkers } from './aimMarkers';
import { rewindClips } from '../agent/rewindClips';
import { smoothSlowClips } from '../agent/smoothSlowClips';
import { steadyClips } from '../agent/steadyClips';
import { voiceClips } from '../agent/voiceClips';
import { muffleSong } from './songBuild';
import { clearCaptionsOfPeople } from './clearOfPeople';
import { closeInOnPeople } from './closerWhole';
import { layoutLines } from './lineLayout';
import { findPeople as findPeopleNow, lookAtShot as lookAtShotNow } from '../peopleFinder';
import { once, rememberLooks } from './lookMemo';
import { placeSmartCaptions, withSmartPlacement, type ShotLooker } from '../captionPlace';
import type { CaptionsData } from '../../captions/types';
import type { TimelineItem } from '../../editor/types';
import { DIRECTOR_PROP, type SavedDirector } from './directorSession';
import { depthSrcOf, depthTrackSrcOf, wantsDepthTrack, wantsStillDepth, withDepthMap } from '../depthMaps';

/** Each picture is looked at once a session: a fix round lays its lines out over the shots the build looked at already. */
const findPeople = rememberLooks(findPeopleNow, (people) => people, 400);
/** (these carry the picture's pixels, about 1 MB each) */
const lookAtShot = rememberLooks(lookAtShotNow, (seen) => seen?.people, 48);

/** RS-1238: every clip with a depth effect gets its photo's depth map (so the review frames and the export show the move);
 *  RS-1260: a video with lens blur, haze or relight gets its depth track (after slow motion is smoothed: the track follows
 *  the file and span the clip plays); RS-1261: so does a video with a sky effect (the sky of every frame comes with it). */
export async function attachDepthMaps(actions: AtomicAction[], fps: number, onProgress?: (text: string) => void, fetcher?: Parameters<typeof withDepthMap>[2]): Promise<string[]> {
  const needs = (item: Extract<AtomicAction, { type: 'add' }>['item']) => (wantsStillDepth(item) && !depthSrcOf(item)) || (wantsDepthTrack(item) && !depthTrackSrcOf(item));
  const adds = actions.filter((a): a is Extract<AtomicAction, { type: 'add' }> => a.type === 'add' && needs(a.item));
  if (!adds.length) return [];
  onProgress?.(adds.some((a) => wantsDepthTrack(a.item)) ? 'Reading the depth of the shots' : 'Reading the depth of the photos');
  const missing: string[] = [];
  for (const a of adds) {
    const item = await withDepthMap(a.item, fps, fetcher);
    a.item = item;
    if (needs(item)) missing.push(a.item.name ?? a.item.id);
  }
  return missing.length
    ? [`${missing.length} clip${missing.length === 1 ? '' : 's'} with a depth effect ${missing.length === 1 ? 'has' : 'have'} no depth (photo moves stay a flat push or pan, lens blur, haze and relight leave the shot as it is): the Photo depth model is not installed (Settings → Local models → Photo depth)`]
    : [];
}

/**
 * Markers aimed at the person they name, shaky clips steadied, talking clips stripped of their own music, rewind sections reversed, captions moved off faces, slow motion smoothed and fast parts blurred along their motion (the
 * copies are not pool media, so finding people under a caption reads the clips before it), depth maps attached (last: a
 * depth track follows the file a clip plays).
 * Returns notes.
 */
export async function finishDirectorActions(actions: AtomicAction[], assets: readonly MediaAsset[], api: Pick<AnalyzeApi, 'reverseClip' | 'smoothSlow' | 'motionBlur' | 'stabilize' | 'voiceSplit' | 'songMuffle'>, fps: number, onProgress?: (text: string) => void): Promise<string[]> {
  const notes: string[] = [];
  if (actions.some((a) => a.type === 'add' && (a.item as { props?: { rsAim?: unknown } }).props?.rsAim)) onProgress?.('Finding who the markers point at');
  notes.push(...await aimMarkers(actions, findPeople, fps));
  // RS-1286: shaky clips from other phones steadied first, so rewinds and slow motion are made from the steady picture
  notes.push(...await steadyClips(actions, api, fps, onProgress));
  // RS-1293: talking over a clip's own music: the voice-only copy (of the steadied file, when it was steadied)
  notes.push(...await voiceClips(actions, api, onProgress));
  // RS-1300: the song muffled before the drop
  notes.push(...await muffleSong(actions, api, onProgress));
  notes.push(...await rewindClips(actions, api, fps, onProgress));
  // the slow-motion and blurred copies are made on the server while this page finds the people under the lines; laying the
  // lines out changes no clip, so the swap below asks for the same copies and picks these up
  const copies = { ...(api.smoothSlow ? { smoothSlow: once(api.smoothSlow) } : {}), ...(api.motionBlur ? { motionBlur: once(api.motionBlur) } : {}) };
  void smoothSlowClips(actions.map((a) => ({ ...a })), copies, fps).catch(() => []);
  const canvas = actions.find((a): a is Extract<AtomicAction, { type: 'setCanvas' }> => a.type === 'setCanvas');
  if (canvas) await closeInOnPeople(actions, assets, canvas, fps, findPeople);
  if (canvas) { onProgress?.('Keeping captions off faces'); const clear = await clearCaptionsOfPeople(actions, assets, canvas, fps, findPeople); notes.push(...clear.stuck, ...clear.notes); }
  // RS-1303: lines off other lines, the chapter bars and bodies; readable over their picture
  if (canvas) { onProgress?.('Laying out the lines'); notes.push(...await layoutLines(actions, assets, canvas, fps, lookAtShot).catch(() => [])); }
  if (canvas) notes.push(...await placeCaptionOverlay(actions, assets, canvas, fps, lookAtShot, onProgress));
  notes.push(...await smoothSlowClips(actions, copies, fps, onProgress));
  notes.push(...await attachDepthMaps(actions, fps, onProgress));
  return notes;
}

/**
 * RS-1288: the spoken captions (voiceover, lyrics) moved off faces and hands, and the scrim measured page by page.
 * Patches the setCaptions action in place. Returns a note only when it moved the block.
 */
export async function placeCaptionOverlay(actions: AtomicAction[], assets: readonly Pick<MediaAsset, 'id' | 'src'>[], canvas: { width: number; height: number }, fps: number, look: ShotLooker, onProgress?: (text: string) => void): Promise<string[]> {
  const set = actions.find((a): a is Extract<AtomicAction, { type: 'setCaptions' }> => a.type === 'setCaptions');
  const captions = set?.captions as CaptionsData | null | undefined;
  if (!set || !captions?.enabled || !captions.rsSmart || captions.rsBehind) return [];
  const srcOf = new Map(assets.map((a) => [a.id, a.src]));
  const items = actions.flatMap((a) => a.type === 'add'
    ? [{ ...a.item, startFrame: a.startFrame ?? 0, src: a.item.src ?? srcOf.get(String(a.item.sourceAssetId ?? '')) } as TimelineItem] : []);
  onProgress?.('Placing captions off faces and hands');
  const placed = await placeSmartCaptions(captions, items, canvas, fps, look).catch(() => null);
  if (!placed) return [];
  (set as { captions: unknown }).captions = withSmartPlacement(captions, placed);
  return placed.moved ? [`captions moved to keep off faces and hands (${placed.looked} shots looked at); scrim on ${placed.scrimAt.length} page${placed.scrimAt.length === 1 ? '' : 's'} over a busy or bright picture`] : [];
}

/** Each section's span in seconds on the timeline, from the items it added. */
export function sectionSpans(actions: readonly AtomicAction[], sections: number, fps: number): Array<{ from: number; to: number }> {
  return Array.from({ length: sections }, (_, i) => {
    const mine = actions.filter((a): a is Extract<AtomicAction, { type: 'add' }> => a.type === 'add' && String((a.item.props as { rsSection?: unknown } | undefined)?.rsSection ?? '').startsWith(`${i + 1}-`));
    const from = mine.length ? Math.min(...mine.map((a) => a.startFrame ?? 0)) : 0;
    const to = mine.length ? Math.max(...mine.map((a) => (a.startFrame ?? 0) + a.item.durationInFrames)) : from;
    return { from: from / fps, to: to / fps };
  });
}

/** RS-1222: the run goes with the reel, on its black canvas. */
export function stampDirector(actions: readonly AtomicAction[], saved: SavedDirector): AtomicAction[] {
  return actions.map((a) => (a.type === 'add' && (a.item.props as { rsSection?: unknown } | undefined)?.rsSection === 'canvas'
    ? { ...a, item: { ...a.item, props: { ...(a.item.props ?? {}), [DIRECTOR_PROP]: saved } } } as AtomicAction : a));
}
