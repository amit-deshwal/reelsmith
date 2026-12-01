// RS-1285: grouping the sound classifier's windows into moments, the shot log's words and the sound words of a search.
import assert from 'node:assert/strict';
import { ALL_SOUND_LABELS, soundCover, soundCueAt, soundLogText, soundMoments, soundTagsOf, type SoundWindow } from './clipSounds';
import { anySoundQuery, heardShots } from '../../src/reelsmith/director/heardSearch';

// windows 0.5 s apart; `at` gives the scores from a second on
const track = (seconds: number, at: (t: number) => Record<string, number>): SoundWindow[] =>
  Array.from({ length: seconds * 2 }, (_, i) => ({ t: i / 2, c: at(i / 2) }));

// a laugh from 3 to 5 s (one dip inside it does not split it), a splash at 8 s, music through; plain water at 0.47 is no splash
{
  const m = soundMoments(track(12, (t) => ({
    music: 0.7, ...(t === 0 ? { water: 0.47 } : {}),
    ...(t >= 3 && t < 5 && t !== 4 ? { giggling: 0.4, laughter: t === 3.5 ? 0.82 : 0.5 } : {}),
    ...(t === 8 ? { liquid_splashing: 0.56 } : {}),
  })));
  const laugh = m.filter((x) => x.tag === 'laughter');
  assert.deepEqual(laugh, [{ tag: 'laughter', from: 3, to: 5.5, peak: 0.82 }]);
  assert.deepEqual(m.filter((x) => x.tag === 'splash').map((x) => [x.from, x.to]), [[8, 9]]);
  assert.deepEqual(m.filter((x) => x.tag === 'music').map((x) => [x.from, x.to]), [[0, 12.5]]);
  assert.equal(soundCover(m, 'laughter', 4, 10), 1.5);
  assert.equal(soundCueAt(laugh[0]!), 2.7);
  // the log: the lively ones in time order, and a clip whose own sound is music says so
  assert.equal(soundLogText(m, 12), 'heard laughter 3-6s, splashing 8-9s · own sound is music');
}

// a run that never reaches its tag's keep score is not a moment; weak laughter in talk is left out. RS-1293: the talk is
// a talking moment (for the voice split), which the shot log does not name
{
  const m = soundMoments(track(6, (t) => ({ speech: 0.8, ...(t >= 1 && t < 3 ? { laughter: 0.38 } : {}) })));
  assert.deepEqual(m, [{ tag: 'talking', from: 0, to: 6.5, peak: 0.8 }]);
  assert.equal(soundLogText(m, 6), '');
}

// RS-1293: singing along reads as speech to the classifier; it is talking only where speech outscores singing
{
  const m = soundMoments(track(6, (t) => (t < 3 ? { speech: 0.7, singing: 0.75, music: 0.8 } : { speech: 0.66, singing: 0.1, music: 0.8 })));
  assert.deepEqual(m.filter((x) => x.tag === 'talking').map((x) => [x.from, x.to]), [[3, 6.5]]);
  assert.ok(ALL_SOUND_LABELS.includes('singing') && ALL_SOUND_LABELS.includes('speech'));
}

// wind on the beach is wind, never cheering; with nothing livelier the log names it
{
  const m = soundMoments(track(10, (t) => ({ wind_noise_microphone: t > 2 && t < 7 ? 0.6 : 0.2, wind: 0.35, crowd: 0.2 })));
  assert.deepEqual([...new Set(m.map((x) => x.tag))], ['wind']);
  assert.match(soundLogText(m, 10), /^heard wind 0-10s$/);
  assert.equal(soundTagsOf('wind in the hair').length, 0, 'wind is not something to search for by ear');
}

// a crowd that shouts is cheering; a crowd talking is not
{
  const m = soundMoments(track(6, (t) => (t < 3 ? { crowd: 0.7, battle_cry: 0.8, cheering: 0.3 } : { crowd: 0.6, speech: 0.7 })));
  assert.deepEqual(m.filter((x) => x.tag === 'cheering').map((x) => [x.from, x.to, x.peak]), [[0, 3.5, 0.7]], 'the last loud window starts at 2.5 s and lasts a second');
}

// search phrases that name a sound
assert.deepEqual(soundTagsOf('friends laughing in the car'), ['laughter']);
assert.deepEqual(soundTagsOf('jumping into the pool'), ['splash']);
assert.deepEqual(soundTagsOf('the crowd cheering at the drop'), ['cheering', 'shouting']);
assert.deepEqual(soundTagsOf('a calm lake at sunset'), []);
assert.ok(anySoundQuery(['the view', 'a big splash']));

// heard refs: one per clip, the surest first, starting just before the sound
{
  const clips = [
    { n: 1, features: { sounds: [{ tag: 'laughter' as const, from: 10, to: 12, peak: 0.5 }, { tag: 'laughter' as const, from: 30, to: 31, peak: 0.9 }] } },
    { n: 2, features: null },
    { n: 3, features: { sounds: [{ tag: 'laughter' as const, from: 2, to: 3.5, peak: 0.7 }, { tag: 'splash' as const, from: 5, to: 6, peak: 0.45 }] } },
  ];
  assert.deepEqual(heardShots('everyone laughing', clips), [
    { ref: '#1@29.7', heard: 'laughter 30-31s', peak: 0.9 },
    { ref: '#3@1.7', heard: 'laughter 2-3.5s', peak: 0.7 },
  ]);
  assert.deepEqual(heardShots('splash', clips, 1).map((h) => h.ref), ['#3@4.7']);
  assert.deepEqual(heardShots('the view from the top', clips), []);
  // the named sound before the ones that come with it
  const crowd = [{ n: 4, features: { sounds: [{ tag: 'shouting' as const, from: 1, to: 2, peak: 0.9 }] } }, { n: 5, features: { sounds: [{ tag: 'cheering' as const, from: 3, to: 4, peak: 0.5 }] } }];
  assert.deepEqual(heardShots('the crowd cheering', crowd).map((h) => h.ref), ['#5@2.7', '#4@0.7']);
  assert.deepEqual(heardShots('laughing', [{ n: 1, features: { sounds: 'junk' as never } }]), [], 'bad input is no answer, not a crash');
}

console.log('clipSounds.verify: ok');
