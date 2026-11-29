import assert from 'node:assert/strict';
import { songWindows, songWindowText, type SongWindowSong } from './songWindow';
import { songSuggestion } from '../agent/directorOptions';
import { assembleDirector, directorRecipe } from './assembleDirector';
import { reviewDirectorPlan } from './review';
import type { AssemblyClip, AssemblyMusic } from '../assembler/types';
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';

// Synthetic songs with known parts: 120 bpm (a beat 0.5 s, a bar 2 s), each part a chord progression (one chord a
// bar, as 12 pitch-class values), a loudness (optionally ramping) and a name. The chorus progression returns; verses
// and bridges use their own chords.
const CHORDS: Record<string, number[]> = {
  C: [1, 0, 0, 0, 0.8, 0, 0, 0.9, 0, 0, 0, 0], G: [0, 0, 0.8, 0, 0, 0, 0, 1, 0, 0, 0, 0.9], Am: [0.8, 0, 0, 0, 0.9, 0, 0, 0, 0, 1, 0, 0], F: [0.9, 0, 0, 0, 0, 1, 0, 0, 0, 0.8, 0, 0],
  Dm: [0, 0, 1, 0, 0, 0.8, 0, 0, 0, 0.9, 0, 0], Em: [0, 0, 0, 0, 1, 0, 0, 0.8, 0, 0, 0, 0.9], Bb: [0, 0, 0.8, 0, 0, 0.9, 0, 0, 0, 0, 1, 0], Eb: [0, 0, 0, 1, 0, 0, 0, 0.9, 0, 0, 0.8, 0],
};
const PROG = { chorus: ['F', 'G', 'C', 'Am'], verse: ['Am', 'Em', 'Dm', 'Em'], verse2: ['G', 'Em', 'G', 'Dm'], bridge: ['Bb', 'Eb', 'Bb', 'F'], intro: ['Am', 'Am', 'Dm', 'Dm'], drop: ['C', 'C', 'G', 'G'], build: ['Am', 'Am', 'Am', 'Am'] };
type Part = { name: keyof typeof PROG; bars: number; energy: number; to?: number };

function song(parts: Part[]): { g: SongWindowSong; at: Record<string, number[]> } {
  const beatTimesSec: number[] = [], energyPerBeat: number[] = [], frames: number[][] = [];
  const at: Record<string, number[]> = {};
  let bar = 0;
  let wobble = 1;
  for (const p of parts) {
    (at[p.name] ??= []).push(bar * 2);
    for (let b = 0; b < p.bars; b += 1, bar += 1) {
      const chord = CHORDS[PROG[p.name][b % 4]!]!;
      const e = p.to === undefined ? p.energy : p.energy + ((p.to - p.energy) * b) / Math.max(1, p.bars - 1);
      for (let k = 0; k < 4; k += 1) {
        wobble = (wobble * 9301 + 49297) % 233280;
        beatTimesSec.push(bar * 2 + k * 0.5);
        energyPerBeat.push(e * (k === 0 ? 1.1 : 0.95) * (0.97 + 0.06 * (wobble / 233280)));
      }
      // 8 chroma frames a bar (0.25 s hop), with a little noise in every class
      for (let f = 0; f < 8; f += 1) frames.push(chord.map((v, i) => Math.round((v + 0.1 * (((i * 7 + bar * 3 + f) % 5) / 5)) * 100) / 100));
    }
  }
  return { g: { beatTimesSec, downbeatIndex: 0, beatsPerBar: 4, durationSec: bar * 2, energyPerBeat, chroma: { hopSec: 0.25, frames } }, at };
}

/** Does [from, to) hold at least `need` seconds of one of the spans [s, s + len)? */
const holds = (w: { startSec: number; endSec: number }, starts: number[] | undefined, len: number, need: number) =>
  (starts ?? []).some((s) => Math.min(w.endSec, s + len) - Math.max(w.startSec, s) >= need - 1e-6);
/** Does the window contain the moment t, with at least a bar of lead-in? */
const contains = (w: { startSec: number; endSec: number }, starts: number[] | undefined) => (starts ?? []).some((t) => t >= w.startSec + 1.9 && t < w.endSec - 2);

// 1. pop: intro, verse, chorus x3 with a bridge; the chorus (16 s each) must be in an 18 s pick
const pop = song([{ name: 'intro', bars: 4, energy: 0.2 }, { name: 'verse', bars: 8, energy: 0.5 }, { name: 'chorus', bars: 8, energy: 0.95 }, { name: 'verse', bars: 8, energy: 0.5 }, { name: 'chorus', bars: 8, energy: 0.95 }, { name: 'bridge', bars: 8, energy: 0.4 }, { name: 'chorus', bars: 8, energy: 1 }, { name: 'intro', bars: 4, energy: 0.15 }]);
// 2. EDM: build (ramping) into a drop, twice
const edm = song([{ name: 'intro', bars: 8, energy: 0.25 }, { name: 'build', bars: 8, energy: 0.3, to: 0.6 }, { name: 'drop', bars: 8, energy: 1 }, { name: 'bridge', bars: 8, energy: 0.3 }, { name: 'build', bars: 8, energy: 0.3, to: 0.6 }, { name: 'drop', bars: 8, energy: 1 }, { name: 'intro', bars: 8, energy: 0.2 }]);
// 3. a hook song that opens on its chorus
const hook = song([{ name: 'chorus', bars: 8, energy: 0.9 }, { name: 'verse', bars: 8, energy: 0.5 }, { name: 'chorus', bars: 8, energy: 0.9 }, { name: 'verse2', bars: 8, energy: 0.5 }, { name: 'chorus', bars: 8, energy: 0.95 }, { name: 'intro', bars: 4, energy: 0.2 }]);
// 4. a ballad with a long quiet intro and a late chorus
const ballad = song([{ name: 'intro', bars: 16, energy: 0.1 }, { name: 'verse', bars: 16, energy: 0.35 }, { name: 'chorus', bars: 8, energy: 0.8 }, { name: 'verse2', bars: 8, energy: 0.35 }, { name: 'chorus', bars: 8, energy: 0.85 }, { name: 'intro', bars: 8, energy: 0.1 }]);
// 5. loud verses almost as loud as the chorus: only the repeat tells them apart
const loudVerse = song([{ name: 'intro', bars: 4, energy: 0.3 }, { name: 'verse', bars: 8, energy: 0.85 }, { name: 'chorus', bars: 8, energy: 0.9 }, { name: 'bridge', bars: 8, energy: 0.86 }, { name: 'chorus', bars: 8, energy: 0.9 }, { name: 'verse2', bars: 8, energy: 0.86 }, { name: 'intro', bars: 4, energy: 0.3 }]);

const cases: Array<[string, typeof pop, (w: { startSec: number; endSec: number }) => boolean]> = [
  ['pop', pop, (w) => holds(w, pop.at.chorus, 16, 8)],
  ['edm', edm, (w) => contains(w, edm.at.drop)],
  ['hook', hook, (w) => holds(w, hook.at.chorus, 16, 8)],
  ['ballad', ballad, (w) => holds(w, ballad.at.chorus, 16, 8)],
  ['loud verse', loudVerse, (w) => holds(w, loudVerse.at.chorus, 16, 8)],
];
for (const seconds of [15, 18, 22, 30]) {
  let hits = 0;
  for (const [name, s, ok] of cases) {
    const ws = songWindows(s.g, { seconds });
    assert.ok(ws.length >= 2, `${name}: windows`);
    assert.ok(ws.every((w) => w.endSec <= s.g.durationSec + 0.05), `${name}: inside the song`);
    assert.ok(ws.every((w, i) => ws.slice(0, i).every((v) => Math.abs(v.startSec - w.startSec) >= seconds / 2 - 2.01)), `${name}: picks spread`);
    assert.ok(ws.every((w) => Number.isInteger(w.startSec / 2)), `${name}: starts on bar lines`);
    if (ok(ws[0]!)) hits += 1;
    else console.log(`  ${seconds} s ${name}: first pick ${songWindowText(ws[0]!)}`);
  }
  // the roadmap check: the first pick holds the chorus or the drop in at least 4 of 5 songs (all 5 here)
  assert.equal(hits, 5, `${seconds} s: the first pick holds the chorus or drop in ${hits} of 5`);
}

// the reasons name the part and when it comes back
const popBest = songWindows(pop.g, { seconds: 18 })[0]!;
assert.match(songWindowText(popBest), /chorus at \d:\d\d \(it comes back at \d:\d\d\)/);
// an EDM pick rises into its drop: the drop comes 1-2 bars in, not at the very start
const edmBest = songWindows(edm.g, { seconds: 18 })[0]!;
const dropIn = edm.at.drop!.map((t) => t - edmBest.startSec).find((d) => d >= 0 && d < 18)!;
assert.ok(dropIn >= 2 && dropIn <= 4, `the drop comes ${dropIn} s in`);
assert.match(edmBest.why.join(' '), /builds into a drop/);

// the loop: a reel made to replay gets a window whose next bar sounds like its first (it flows back into the start):
// an 8 s loop is the chorus's first phrase, which the chorus then plays again
const loopBest = songWindows(pop.g, { seconds: 8, loop: true })[0]!;
assert.ok(loopBest.parts.loop >= 0.8, `loop ${loopBest.parts.loop}`);
assert.ok(holds(loopBest, pop.at.chorus, 16, 8), 'still the chorus');
assert.match(loopBest.why.join(' '), /loops/);
const plainBest = songWindows(pop.g, { seconds: 8 })[0]!;
assert.ok(loopBest.parts.loop >= plainBest.parts.loop);

// a sung line near the start lifts a window
const sung = songWindows({ ...pop.g, vocalStartsSec: [pop.at.chorus![2]! + 0.3] }, { seconds: 18 })[0]!;
assert.equal(sung.parts.vocal, 1);
assert.match(sung.why.join(' '), /sung line/);

// a flat song (a loop, a drone): small wobbles are no drop
const flat = song([{ name: 'verse', bars: 48, energy: 0.6 }]);
assert.ok(songWindows(flat.g, { seconds: 18 }).every((w) => w.parts.drop === 0), 'no drop in a flat song');
// too short a song, or no grid: none
assert.deepEqual(songWindows({ ...pop.g, durationSec: 10, beatTimesSec: pop.g.beatTimesSec.slice(0, 20) }, { seconds: 18 }), []);
assert.deepEqual(songWindows({ beatTimesSec: [], downbeatIndex: 0, durationSec: 100 }, { seconds: 18 }), []);
// without chroma, loudness alone still finds the loud chorus
const noChroma = songWindows({ ...pop.g, chroma: undefined }, { seconds: 18 })[0]!;
assert.ok(holds(noChroma, pop.at.chorus, 16, 8));
assert.match(noChroma.why.join(' '), /loudest part/);

// stage 1: musicStart is the first best part, with two more and their reasons; the user's start still wins
const g = { ...pop.g, beatTimesSec: [...pop.g.beatTimesSec], energyPerBeat: [...pop.g.energyPerBeat!] };
const sug = songSuggestion(g, 120, g.durationSec, undefined, [], { seconds: 18 });
assert.equal(sug.musicStart, popBest.startSec);
assert.equal(sug.bestParts?.length, 3);
assert.match(sug.bestParts![0]!.why, /chorus/);
assert.equal(songSuggestion(g, 120, g.durationSec, 10, [], { seconds: 18 }).musicStart, 10, 'songFrom wins');
// no chroma (an old analysis): the old rule, no bestParts
assert.equal(songSuggestion({ ...g, chroma: undefined }, 120, g.durationSec).bestParts, undefined);

// the build: a plan without musicStart starts at the best part; 'firstDownbeat' keeps the old start
const clips: AssemblyClip[] = Array.from({ length: 6 }, (_, i) => ({ assetId: `c${i}`, kind: 'video', durationInFrames: 300, fps: 30, width: 1080, height: 1920, src: `/c${i}.mp4`, name: `c${i}`, score: 0.5 }) as AssemblyClip);
const music: AssemblyMusic = { assetId: 'song', name: 'song', src: '/song.mp3', durationSec: g.durationSec, beatTimesSec: g.beatTimesSec, beatsPerBar: 4, downbeatIndex: 0, energyPerBeat: g.energyPerBeat, chroma: pop.g.chroma as AssemblyMusic['chroma'] };
const plan: ReelPlan = { ratio: '9:16', music: 'song', sections: [{ move: 'cut', beats: 16, clips: ['c0', 'c1'] }, { move: 'cut', beats: 20, clips: ['c2', 'c3'] }] } as ReelPlan;
const build = (p: ReelPlan) => assembleDirector({ recipe: directorRecipe(p), clips, music, texts: {}, params: {}, seed: 1, plan: p });
assert.equal(build(plan).report.musicStartSec, popBest.startSec, 'the build uses the best part');
assert.equal(build({ ...plan, musicStart: 'firstDownbeat' }).report.musicStartSec, 0);
assert.equal(build({ ...plan, musicStart: 12 }).report.musicStartSec, 12);
assert.equal(assembleDirector({ recipe: directorRecipe(plan), clips, music: { ...music, chroma: undefined }, texts: {}, params: {}, seed: 1, plan }).report.musicStartSec, 0, 'no chroma: first downbeat');

// the review takes any of the best parts as a choice, and still flags the quiet intro
const song60 = { seconds: g.durationSec, suggest: { musicStart: sug.bestParts![0]!.musicStart, bestParts: sug.bestParts } };
const spans = [{ from: 0, to: 8 }, { from: 8, to: 18 }];
const flagged = (start: number) => reviewDirectorPlan({ plan, spans, musicStartSec: start, song: song60 } as never).some((f) => /before where it lifts/.test(f.issue));
const other = sug.bestParts!.find((p) => p.musicStart < sug.musicStart - 4);
if (other) assert.equal(flagged(other.musicStart), false, 'another best part is not flagged');
assert.equal(flagged(0), sug.musicStart > 4, 'the intro is');

console.log('songWindow.verify: ok');
