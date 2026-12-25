import assert from 'node:assert/strict';
import { codeChecks, directedReel, repeatShots, type EvalCase } from './checks.ts';

const fps = 30;
const run = { v: 1, build: { spans: [{ from: 0, to: 5 }, { from: 5, to: 10 }] } };
const project = (opts: { w?: number; h?: number; frames?: number; audio?: { asset: string; inFrame?: number }[]; lines?: string[] }) => ({
  assets: [{ id: 'song1', kind: 'audio', name: 'Phir Se Ud Chala.mp3' }, { id: 'v1', kind: 'video', name: 'IMG_1.MOV' }],
  timelines: [{
    fps, width: opts.w ?? 1080, height: opts.h ?? 1920,
    items: [
      { kind: 'solid', startFrame: 0, durationInFrames: opts.frames ?? 300, props: { rsDirector: run } },
      // 1.5 s shots from different moments of the clip
      ...Array.from({ length: Math.ceil((opts.frames ?? 300) / 45) }, (_, k) => ({ kind: 'video', startFrame: k * 45, durationInFrames: Math.min(45, (opts.frames ?? 300) - k * 45), sourceAssetId: 'v1', srcInFrame: k * 100 })),
      ...(opts.lines ?? []).map((t, i) => ({ kind: 'text', startFrame: i * 30, durationInFrames: 30, props: { text: t, rsLineText: t, rsRun: 'director@1.0.0' } })),
      ...(opts.audio ?? []).map((a) => ({ kind: 'audio', startFrame: 0, durationInFrames: 300, sourceAssetId: a.asset, srcInFrame: a.inFrame ?? 0, name: a.asset })),
    ],
  }],
});
const c = (over: Partial<EvalCase> & { checks?: EvalCase['checks'] }): EvalCase => ({ id: 'x', tags: ['real'], ratio: '9:16', song: true, story: 'Goa trip with the boys: the red Thar road trip, beach cafes and the sea', checks: {}, ...over });

// the oracle: everything the case asks for holds
let r = codeChecks(project({ audio: [{ asset: 'song1', inFrame: 65 * fps }], lines: ['4 BOYS. 1 THAR.'] }), c({ checks: { seconds: [8, 12], songStart: 65 } }));
assert.deepEqual(Object.values(r).map((v) => v.pass), [true, true, true, true, true, true, true, true]);

// the null: nothing applied fails every check
r = codeChecks({ assets: [], timelines: [{ fps, width: 1080, height: 1920, items: [] }] }, c({}));
assert.ok(Object.values(r).every((v) => v.pass === false));

// length out of range, wrong ratio, library song, copied line
r = codeChecks(project({ w: 1920, h: 1080, frames: 600, audio: [{ asset: 'aud_drive' }], lines: ['THE RED THAR ROAD TRIP'] }), c({ checks: { seconds: [8, 12] } }));
assert.equal(r.length.pass, false);
assert.equal(r.ratio.pass, false);
assert.equal(r.sound.pass, false);
assert.match(r.sound.evidence, /library song/);
assert.equal(r.ownLines.pass, false);

// checks that do not apply are null, not a pass
r = codeChecks(project({ audio: [{ asset: 'song1' }] }), c({}));
assert.equal(r.length.pass, null);
assert.equal(r.ownLines.pass, null);

// no-song case: a song on the timeline fails, none passes
assert.equal(codeChecks(project({ audio: [{ asset: 'song1' }] }), c({ song: false })).sound.pass, false);
assert.equal(codeChecks(project({}), c({ song: false })).sound.pass, true);
// song start off by more than a second
assert.equal(codeChecks(project({ audio: [{ asset: 'song1', inFrame: 60 * fps }] }), c({ checks: { songStart: 65 } })).sound.pass, false);

assert.equal(directedReel(project({ frames: 450 }))!.seconds, 15);
// a motion-graphic line (the text engine) is a line too, and copying the brief there fails
const mg = project({ audio: [{ asset: 'song1' }] });
(mg.timelines[0]!.items as any[]).push({ kind: 'motion-graphic', startFrame: 0, durationInFrames: 30, props: { text: 'BEACH CAFES\nAND THE SEA' } });
assert.deepEqual(directedReel(mg)!.lines, ['BEACH CAFES AND THE SEA']);
assert.equal(codeChecks(mg, c({})).ownLines.pass, false);

// the hook: no line until 1 s, and a 4 s opening shot
const slow = project({ audio: [{ asset: 'song1' }], lines: ['x'] });
const items = slow.timelines[0]!.items as any[];
items.find((i) => i.kind === 'text').startFrame = 30;
items.find((i) => i.kind === 'video' && i.startFrame === 0).durationInFrames = 120;
r = codeChecks(slow, c({}));
assert.equal(r.lineAtStart.pass, false);
assert.equal(r.quickFirstCut.pass, false);
assert.equal(codeChecks(slow, c({ checks: { calm: true } })).quickFirstCut.pass, null);
assert.equal(codeChecks(project({ audio: [{ asset: 'song1' }] }), c({})).lineAtStart.pass, false);

// the same moment twice with shots between fails; straight after itself (a stutter) or layered does not
const rep = (second: { startFrame: number; srcInFrame: number }) => repeatShots({ fps, width: 1080, height: 1920, items: [
  { kind: 'video', startFrame: 0, durationInFrames: 45, sourceAssetId: 'a', srcInFrame: 100 },
  { kind: 'video', startFrame: 45, durationInFrames: 45, sourceAssetId: 'b', srcInFrame: 0 },
  { kind: 'video', durationInFrames: 45, sourceAssetId: 'a', ...second },
] });
assert.equal(rep({ startFrame: 90, srcInFrame: 110 }).pass, false);
assert.equal(rep({ startFrame: 90, srcInFrame: 400 }).pass, true);
assert.equal(rep({ startFrame: 0 + 45, srcInFrame: 100 }).pass, true); // layered over b, next to the first
// the hook's tease flashes a moment the reel comes back to
assert.equal(repeatShots({ fps, width: 1080, height: 1920, items: [
  { kind: 'video', startFrame: 0, durationInFrames: 15, sourceAssetId: 'a', srcInFrame: 100 },
  { kind: 'video', startFrame: 15, durationInFrames: 60, sourceAssetId: 'b', srcInFrame: 0 },
  { kind: 'video', startFrame: 75, durationInFrames: 45, sourceAssetId: 'a', srcInFrame: 90 },
] }, 1.5).pass, true);
// a reel built from a shot plan (RS-1320): sections, lines and the first cut come from its plan
const shots = [{ clip: 'v1@1', beats: 3, part: 'intro' }, { clip: 'v1@4', beats: 4 }, { clip: 'v1@8', beats: 5 }, { clip: 'black', beats: 4, part: 'title' }, { clip: 'v1@12', beats: 2, part: 'burst' }, { clip: 'v1@14', beats: 2 }];
const planned = project({ audio: [{ asset: 'song1' }] });
(planned.timelines[0]!.items as any[])[0].props = { rsShotPlan: { version: 2, ratio: '9:16', shots, words: [{ text: 'GO|A', beat: 5, beats: 2 }, { text: 'NO|NO PLAN', parts: 'swap', beat: 0, beats: 2, sub: { text: 'bilkul' } }] } };
const pr = directedReel(planned)!;
assert.deepEqual(pr.spans, [{ from: 0, to: 3.5 }, { from: 3.5, to: 6 }, { from: 6, to: 8 }, { from: 8, to: 10 }]);
assert.deepEqual(pr.lines, ['NO PLAN', 'bilkul', 'GOA']);
r = codeChecks(planned, c({}));
assert.equal(r.applied.pass, true);
assert.match(r.quickFirstCut.evidence, /1\.5 s/);
console.log('directorEval checks: ok');
