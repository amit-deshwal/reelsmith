// RS-1293: a heard clip with talking over its own music is marked by the compile and swapped for its voice-only copy
// before the commit; a clip with music and nobody talking, a solo section and a clip with no music keep their sound.
import assert from 'node:assert/strict';
import { parsePlan, type ReelPlan } from '../../../shared/reelsmith/directorPlan';
import type { AtomicAction } from '../../editor/reducerActions';
import { assemble, type AssemblyClip, type AssemblyMusic } from '../assembler';
import { directorRecipe } from '../director/assembleDirector';
import { musicUnderVoice, VOICE_ONLY_PROP } from '../director/naturalSound';
import { droppedDb, voiceClips, voiceFrom, wantsVoice } from './voiceClips';

const fps = 30;
type Add = Extract<AtomicAction, { type: 'add' }>;

// the rule: speech and a music bed in the stretch played (source frames; sounds in source seconds)
const talkOverMusic = { windows: [{ startFrame: 0, endFrame: 60, speech: true }, { startFrame: 60, endFrame: 120 }], sounds: [{ tag: 'music', from: 0, to: 4 }] };
assert.equal(musicUnderVoice(talkOverMusic, 0, 90, fps), true);
assert.equal(musicUnderVoice(talkOverMusic, 60, 120, fps), false, 'nobody talks in the part played');
assert.equal(musicUnderVoice({ ...talkOverMusic, sounds: [{ tag: 'laughter', from: 0, to: 4 }] }, 0, 90, fps), false, 'no music');
assert.equal(musicUnderVoice({ ...talkOverMusic, sounds: [{ tag: 'music', from: 3, to: 4 }] }, 0, 60, fps), false, 'the music is after the stretch');
assert.equal(musicUnderVoice(undefined, 0, 90, fps), false);
// a laugh in the car over its stereo counts as people (the split keeps it); a splash does not (Demucs files it with the music)
assert.equal(musicUnderVoice({ windows: [], sounds: [{ tag: 'music', from: 0, to: 4 }, { tag: 'laughter', from: 1, to: 2 }] }, 0, 90, fps), true);
assert.equal(musicUnderVoice({ windows: [], sounds: [{ tag: 'music', from: 0, to: 4 }, { tag: 'splash', from: 1, to: 2 }] }, 0, 90, fps), false);
assert.equal(musicUnderVoice({ windows: [], sounds: [{ tag: 'music', from: 0, to: 4 }, { tag: 'laughter', from: 2.8, to: 3.5 }] }, 0, 90, fps), false, 'under half a second of it in the stretch');

// the compile: the talker heard under the song is marked, as is its J-cut lead-in; the same clip solo is not
type Win = NonNullable<AssemblyClip['sourceAnalysis']>['windows'][number];
const windows = (sec: number, extra: Partial<Win>): Win[] => Array.from({ length: Math.ceil(sec / 2) }, (_, i) => ({ startFrame: i * 60, endFrame: Math.min(sec * fps, (i + 1) * 60), score: 0.5, ...extra }));
const clip = (id: string, sec: number, extra: Partial<Win> = {}, music = false): AssemblyClip => ({
  assetId: id, name: id, src: `/media/uploads/${id}.mp4`, kind: 'video', width: 1080, height: 1920, durationInFrames: sec * fps, score: 0.5,
  sourceAnalysis: { minShotFrames: 15, windows: windows(sec, extra), shotBoundariesFrame: [], ...(music ? { sounds: [{ tag: 'music' as const, from: 0, to: sec, peak: 0.7 }] } : {}) },
});
const clips = [clip('cafe', 10, { speech: true }, true), clip('quiet', 10, { speech: true }), clip('club', 10, {}, true), clip('view', 8), clip('a', 6), clip('b', 6)];
const song: AssemblyMusic = { assetId: 'song', name: 'song', src: '/song.mp3', durationSec: 90, beatTimesSec: Array.from({ length: 180 }, (_, i) => 0.2 + i * 0.5), beatsPerBar: 4, downbeatIndex: 0 };
const build = (raw: unknown) => {
  const p = parsePlan(raw);
  assert.ok(p.ok, p.ok ? '' : p.errors.join('; '));
  const plan = (p as { plan: ReelPlan }).plan;
  const res = assemble({ recipe: directorRecipe(plan), clips, music: song, texts: {}, params: {}, seed: 3, plan });
  assert.ok(res.action, res.report.warnings.join('; '));
  return res.action!.actions as AtomicAction[];
};
const marked = (actions: AtomicAction[]) => actions.filter((a): a is Add => a.type === 'add' && a.item.props?.[VOICE_ONLY_PROP] === true).map((a) => `${a.item.kind}:${a.item.src}`);
const under = build({ music: 'song', sections: [
  { move: 'hold', beats: 4, clips: ['a'] },
  { move: 'hold', beats: 4, clips: ['cafe@3'], naturalSound: 'under' },
  { move: 'hold', beats: 4, clips: ['quiet'], naturalSound: 'under' },
  { move: 'hold', beats: 4, clips: ['club'], naturalSound: 'under' },
  { move: 'hold', beats: 8, clips: ['view'] },
] });
assert.deepEqual(marked(under).sort(), ['audio:/media/uploads/cafe.mp4', 'video:/media/uploads/cafe.mp4'], JSON.stringify(marked(under)));
const solo = build({ music: 'song', sections: [{ move: 'hold', beats: 4, clips: ['a'] }, { move: 'hold', beats: 4, clips: ['cafe'], naturalSound: 'solo' }, { move: 'hold', beats: 8, clips: ['view'] }] });
assert.deepEqual(marked(solo), [], 'with the song stopped, the clip keeps its own music');

// the swap: one split per file (the clip and its lead-in share it), same times, the old source remembered
const asked: string[] = [];
const notes = await voiceClips(under, {
  voiceSplit: async (src, part) => { asked.push(`${src}:${part}`); return { src: '/media/uploads/cafe.voice.mp4', voiceDb: -24, restDb: -22, cached: false }; },
});
assert.deepEqual(asked, ['/media/uploads/cafe.mp4:voice']);
const swapped = under.filter((a): a is Add => a.type === 'add' && !!voiceFrom(a.item as never));
assert.equal(swapped.length, 2);
for (const a of swapped) {
  assert.equal(a.item.src, '/media/uploads/cafe.voice.mp4');
  assert.equal(voiceFrom(a.item as never)?.src, '/media/uploads/cafe.mp4');
  assert.equal(wantsVoice(a.item as never), false, 'not split again on a rebuild');
}
const video = swapped.find((a) => a.item.kind === 'video')!;
const before = build({ music: 'song', sections: [{ move: 'hold', beats: 4, clips: ['a'] }, { move: 'hold', beats: 4, clips: ['cafe@3'], naturalSound: 'under' }, { move: 'hold', beats: 4, clips: ['quiet'], naturalSound: 'under' }, { move: 'hold', beats: 4, clips: ['club'], naturalSound: 'under' }, { move: 'hold', beats: 8, clips: ['view'] }] })
  .find((a): a is Add => a.type === 'add' && a.item.id === video.item.id)!;
assert.equal(video.item.srcInFrame, before.item.srcInFrame);
assert.equal(video.item.durationInFrames, before.item.durationInFrames);
assert.equal(video.item.volume, before.item.volume);
assert.deepEqual(notes, ['Took the music out from under the talking in a heard clip, so only the voice plays over the song: cafe (its sound 4.1 dB lighter).']);
assert.equal(droppedDb(-24, -22), 4.1);
assert.equal(droppedDb(-20, -60), 0);

// no song model: the clips keep their music and the report says how to get the split
const again = build({ music: 'song', sections: [{ move: 'hold', beats: 4, clips: ['a'] }, { move: 'hold', beats: 4, clips: ['cafe@3'], naturalSound: 'under' }, { move: 'hold', beats: 8, clips: ['view'] }] });
const none = await voiceClips(again, { voiceSplit: async () => null });
assert.equal(marked(again).length, 2);
assert.ok(again.every((a) => a.type !== 'add' || !voiceFrom(a.item as never)));
assert.match(none.join(' '), /song model/);
// a failed split: the clip keeps its sound, the reason is reported once (not again for its lead-in)
const failed = await voiceClips(again, { voiceSplit: async () => ({ error: 'this clip has no sound to split' }) });
assert.deepEqual(failed, ['cafe keeps its music: this clip has no sound to split']);
assert.deepEqual(await voiceClips(again, {}), []);

console.log('voiceClips ok');
