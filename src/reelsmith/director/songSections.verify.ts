import assert from 'node:assert/strict';
import { heroSection, modelSections, namedSections, reelSections, reelSectionsText, songSections, songSectionsText, type SectionName } from './songSections';
import { songModelLine } from '../../../shared/reelsmith/songStructure';
import { ballad, edm, hook, loudVerse, pop, song } from './songFixtures';
import { songSuggestion } from '../agent/directorOptions';
import { checkTreatment, payoffOffSong, type Treatment } from './treatment';
import { reviewDirectorPlan } from './review';
import type { ReelPlan } from '../../../shared/reelsmith/directorPlan';

// RS-1279 check: on the 5 synthetic songs (known parts, songFixtures.ts) the section starts land within one bar of the
// marks in at least 80% of cases, and the chorus (the EDM drop) is named where it is.
const truth: Array<[string, typeof pop, Array<[number, SectionName | null]>]> = [
  ['pop', pop, [[0, 'intro'], [8, 'verse'], [24, 'chorus'], [40, 'verse'], [56, 'chorus'], [72, 'bridge'], [88, 'chorus'], [104, 'outro']]],
  ['edm', edm, [[0, 'intro'], [16, 'build'], [32, 'chorus'], [48, null], [64, 'build'], [80, 'chorus'], [96, 'outro']]],
  ['hook', hook, [[0, 'chorus'], [16, 'verse'], [32, 'chorus'], [48, null], [64, 'chorus'], [80, 'outro']]],
  ['ballad', ballad, [[0, 'intro'], [32, 'verse'], [64, 'chorus'], [80, 'verse'], [96, 'chorus'], [112, 'outro']]],
  ['loud verse', loudVerse, [[0, 'intro'], [8, 'verse'], [24, 'chorus'], [40, null], [56, 'chorus'], [72, 'verse'], [88, 'outro']]],
];
let marks = 0, found = 0, choruses = 0, named = 0;
for (const [name, s, marked] of truth) {
  const secs = songSections(s.g);
  assert.ok(secs, `${name}: sections`);
  console.log(`  ${name}: ${songSectionsText(secs)}`);
  for (const [at, want] of marked) {
    marks += 1;
    // a bar is 2 s in the fixtures
    const hit = secs.find((x) => Math.abs(x.startSec - at) <= 2);
    if (hit) found += 1;
    if (want === 'chorus') { choruses += 1; if (hit?.name === 'chorus') named += 1; }
  }
  // sections tile the song from its first downbeat, in order
  secs.forEach((x, k) => { if (k) assert.equal(x.startSec, secs[k - 1]!.endSec, `${name}: section ${k} follows on`); });
}
assert.ok(found / marks >= 0.8, `section starts within a bar: ${found} of ${marks}`);
assert.equal(named, choruses, `choruses named: ${named} of ${choruses}`);
console.log(`  starts within a bar: ${found}/${marks}; choruses named ${named}/${choruses}`);

// the EDM drop and a pop chorus after a quiet verse are drops; the parts that come back share a letter
const e = songSections(edm.g)!;
assert.ok(e.filter((x) => x.name === 'chorus').every((x) => x.drop), 'EDM drops marked');
const p = songSections(pop.g)!;
const pc = p.filter((x) => x.name === 'chorus');
assert.equal(new Set(pc.map((x) => x.part)).size, 1, 'the choruses are one part');
assert.equal(p.find((x) => x.name === 'bridge')?.startSec, 72);
// loud verses: no drop into a verse, the chorus still found by its repeat
assert.ok(songSections(loudVerse.g)!.every((x) => x.name === 'chorus' || !x.drop));
// a flat song (one part throughout), no chroma or too few bars: no sections
assert.equal(songSections(song([{ name: 'verse', bars: 48, energy: 0.6 }]).g), null);
assert.equal(songSections({ ...pop.g, chroma: undefined }), null);
assert.equal(songSections({ ...pop.g, beatTimesSec: pop.g.beatTimesSec.slice(0, 30) }), null);

// the reel's sections from its start: a reel from the pop song's 0:16 (verse) reaches the chorus on beat 16
const inReel = reelSections(p, pop.g.beatTimesSec, 16, 40);
assert.deepEqual(inReel.map((x) => [x.beat, x.name]), [[0, 'verse'], [16, 'chorus']]);
assert.equal(heroSection(inReel)?.beat, 16);
assert.match(reelSectionsText(inReel), /^beat 0 verse \(0:08\), beat 16 chorus \(drop\) \(0:24\)$/);
// a reel that starts on the chorus has its payoff at the next one (none in 18 s): no hero
assert.equal(heroSection(reelSections(p, pop.g.beatTimesSec, 24, 36)), undefined);

// stage 1: the song's sections, the reel's, and payoffAtBeat in the suggestion
const g = { ...pop.g, beatTimesSec: [...pop.g.beatTimesSec], energyPerBeat: [...pop.g.energyPerBeat!] };
const sug = songSuggestion(g, 120, g.durationSec, 16, [], { seconds: 18 });
assert.match(sug.sections ?? '', /^0:00 intro, 0:08 verse, 0:24 chorus \(drop\)/);
assert.equal(sug.payoffAtBeat, 16);
assert.match(sug.note, /chorus|drop/);
assert.equal(songSuggestion({ ...g, chroma: undefined }, 120, g.durationSec, 16).sections, undefined, 'no chroma: no sections');

// the treatment: a drop part off the song's payoff is flagged; on it, not
const parts = (beats: number[]) => beats.map((b, i) => ({ role: i === 0 ? 'hook' : i === 1 ? 'build' : i === 2 ? 'drop' : 'ending', beats: b, move: i === 2 ? 'zoom-punch' : 'cut', clips: [`#${i + 1}`] }));
const song16 = { bpm: 120, beatsFor18s: 36, payoffAtBeat: 16, reelSections: 'beat 0 verse (0:08), beat 16 chorus (drop) (0:24)' };
assert.match(payoffOffSong({ parts: parts([4, 8, 12, 12]) }, song16)?.issue ?? '', /the drop \(part 2\) starts on beat 12, but the song's chorus or drop comes in on beat 16/);
assert.equal(payoffOffSong({ parts: parts([4, 12, 8, 12]) }, song16), undefined, 'on the chorus');
assert.equal(payoffOffSong({ parts: parts([4, 11, 9, 12]) }, song16), undefined, 'a beat off is fine');
assert.equal(payoffOffSong({ parts: parts([4, 8, 12, 12]) }, { ...song16, dropAtBeat: 16 }), undefined, 'the drop check says it');
assert.equal(payoffOffSong({ parts: parts([4, 4, 4, 4]) }, song16), undefined, 'the reel ends before it');
const t: Treatment = {
  story: 'Goa with the boys', concepts: [{ name: 'a', idea: 'b' }], chosen: 0, tone: 'hype', heroes: [], parts: parts([4, 8, 12, 12]),
  signature: 'zoom-punch on the drop', textStyles: [], transitions: [], effects: [], graphics: [],
} as unknown as Treatment;
assert.ok(checkTreatment(t, { clips: [], fps: 30, song: song16 }).some((f) => /misses it/.test(f.issue)), 'checkTreatment names it');

// the review: a built reel whose peak section misses the chorus coming in is flagged
const plan = { ratio: '9:16', music: 'song', sections: [{ move: 'cut', beats: 4 }, { move: 'cut', beats: 8 }, { move: 'zoom-punch', beats: 12 }, { move: 'hold', beats: 12 }] } as ReelPlan;
const spans = [{ from: 0, to: 2 }, { from: 2, to: 6 }, { from: 6, to: 12 }, { from: 12, to: 18 }];
const missed = reviewDirectorPlan({ plan, spans, musicStartSec: 16, song: { seconds: 112, bpm: 120 }, payoff: { at: 8, name: 'chorus' } });
assert.ok(missed.some((f) => /the song's chorus comes in at 8\.0 s.*misses it/.test(f.issue)), 'review flags it');
const onIt = reviewDirectorPlan({ plan, spans: [{ from: 0, to: 2 }, { from: 2, to: 8 }, { from: 8, to: 12 }, { from: 12, to: 18 }], musicStartSec: 16, song: { seconds: 112, bpm: 120 }, payoff: { at: 8, name: 'chorus' } });
assert.ok(!onIt.some((f) => /misses it/.test(f.issue)), 'not when the peak starts on it');
// the old drop check already covers the song's one detected drop at the same moment
const same = reviewDirectorPlan({ plan, spans, musicStartSec: 16, song: { seconds: 112, bpm: 120, dropSec: 24 }, payoff: { at: 8, name: 'drop' } });
assert.ok(!same.some((f) => /misses it/.test(f.issue)));

// RS-1294: the song model's sections on our grid. The model's labels on the pop song (times a little off the bar lines,
// as a model gives them): the chorus jumps in (drop), inst/solo read as instrumental, unknown labels join the one before
const model = { model: 'test', segments: [
  { start: 0.1, end: 7.9, label: 'intro' }, { start: 7.9, end: 24.2, label: 'verse' }, { start: 24.2, end: 40.1, label: 'chorus' }, { start: 40.1, end: 56, label: 'verse' },
  { start: 56, end: 72, label: 'chorus' }, { start: 72, end: 80, label: 'solo' }, { start: 80, end: 88, label: 'humming' }, { start: 88, end: 104, label: 'chorus' }, { start: 104, end: 111.9, label: 'outro' },
] };
const ms = modelSections(model, pop.g)!;
assert.deepEqual(ms.map((x) => [x.startSec, x.name]), [[0, 'intro'], [8, 'verse'], [24, 'chorus'], [40, 'verse'], [56, 'chorus'], [72, 'instrumental'], [88, 'chorus'], [104, 'outro']]);
assert.ok(ms.filter((x) => x.name === 'chorus').every((x) => x.drop), 'choruses after quieter parts are drops');
assert.ok(ms[2]!.level > ms[1]!.level, 'the chorus is louder than the verse');
assert.equal(new Set(ms.filter((x) => x.name === 'chorus').map((x) => x.part)).size, 1);
// the model wins over the rule; without it, the rule; without either, nothing
const withModel = { ...pop.g, structure: model };
assert.equal(namedSections(withModel)?.source, 'model');
assert.equal(namedSections(pop.g)?.source, 'rule');
assert.equal(namedSections({ ...pop.g, chroma: undefined }), null);
// a song the rule cannot read (no chroma) still gets the model's sections in stage 1, and says where they come from
const sugModel = songSuggestion({ ...g, chroma: undefined, structure: model }, 120, g.durationSec, 16, [], { seconds: 18 });
assert.match(sugModel.sections ?? '', /^0:00 intro, 0:08 verse, 0:24 chorus \(drop\)/);
assert.equal(sugModel.sectionsBy, 'song model');
assert.equal(sugModel.payoffAtBeat, 16);
assert.match(sug.sectionsBy ?? '', /repetition rule/);
// the Director box line
assert.match(songModelLine({ state: 'absent' }), /off/);
assert.match(songModelLine({ state: 'installed', songs: 3, running: 1 }), /on · 3 songs analysed · 1 analysing/);
assert.match(songModelLine({ state: 'error', note: 'uv is needed' }), /failed: uv is needed/);

console.log('songSections.verify: ok');
