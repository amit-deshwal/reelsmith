// RS-1281: shot order and cut points that flow.
import assert from 'node:assert/strict';
import { parsePlan, type ReelPlan } from '../../../shared/reelsmith/directorPlan';
import { assemble, type AssemblyClip, type AssemblyMusic } from '../assembler';
import { directorRecipe } from './assembleDirector';
import { cutCost, flips, flowEnd, flowOrder, PAN_MIN, type FlowInput } from './shotFlow';
import { reviewDirectorPlan } from './review';

const fps = 30, W = 1080, H = 1920;
type Win = NonNullable<AssemblyClip['sourceAnalysis']>['windows'][number];
const left = { x: 0.02, y: 0.4, w: 0.2, h: 0.2 }, right = { x: 0.78, y: 0.4, w: 0.2, h: 0.2 }, mid = { x: 0.4, y: 0.4, w: 0.2, h: 0.2 };
/** a 6 s clip; `pan` = the picture's sideways movement in frame widths a second (4 samples a second) */
const clip = (id: string, o: { focus?: Win['focusRect']; pan?: number; motion?: number; luma?: number; sec?: number; win?: (i: number) => Partial<Win> } = {}, more: Partial<AssemblyClip> = {}): AssemblyClip => {
  const sec = o.sec ?? 6, n = sec * 4;
  return {
    assetId: id, name: id, src: `/media/uploads/${id}.mp4`, kind: 'video', width: 1080, height: 1920, durationInFrames: sec * fps, score: 0.5,
    sourceAnalysis: {
      minShotFrames: 15, shotBoundariesFrame: [],
      windows: Array.from({ length: sec / 2 }, (_, i) => ({ startFrame: i * 60, endFrame: (i + 1) * 60, score: 0.5, ...(o.focus ? { focusRect: o.focus } : {}), ...(o.luma !== undefined ? { color: { r: o.luma, g: o.luma, b: o.luma, luma: o.luma } } : {}), ...(o.win?.(i) ?? {}) })),
      motionCurve: { hz: 4, values: new Array<number>(n).fill(o.motion ?? 0.1) },
      ...(o.pan !== undefined ? { panCurve: { hz: 4, dx: new Array<number>(n).fill(o.pan / 4), dy: new Array<number>(n).fill(0) } } : {}),
    },
    ...more,
  };
};
const input = (clips: AssemblyClip[], extra: Partial<FlowInput> = {}): FlowInput => ({ clips, moments: clips.map(() => 30), slots: clips.map(() => 15), rate: 1, used: new Map(), fps, W, H, ...extra });

// the ends of a shot: where the subject sits on the canvas, the pan in canvas widths a second, the brightness
{
  const e = flowEnd(clip('a', { focus: left, pan: 0.3, luma: 0.4 }), 30, 15, { fps, W, H });
  assert.ok(e.pos && e.pos.x < 0.2, JSON.stringify(e));
  assert.equal(e.pan, 0.3);
  assert.equal(e.luma, 0.4);
  // a landscape clip filling a tall frame is enlarged: its pan crosses the canvas 3.16x as fast
  const wide = flowEnd(clip('w', { pan: 0.1 }, { width: 1920, height: 1080 }), 30, 15, { fps, W, H });
  assert.ok(Math.abs(wide.pan! - 0.316) < 0.01, String(wide.pan));
  assert.equal(flowEnd(clip('n'), 30, 15, { fps, W, H }).pos, undefined, 'no focus rect, no subject');
}
// cut costs: a jump across the frame, the movement turning round, a jump in brightness, a jump cut of one clip
{
  const o = { fps, W, H };
  const at = (c: AssemblyClip) => flowEnd(c, 30, 15, o);
  assert.ok(cutCost(at(clip('a', { focus: left })), at(clip('b', { focus: left })), 0.5) < cutCost(at(clip('a', { focus: left })), at(clip('b', { focus: right })), 0.5));
  assert.ok(flips(at(clip('a', { pan: 0.3 })), at(clip('b', { pan: -0.3 }))));
  assert.ok(!flips(at(clip('a', { pan: 0.3 })), at(clip('b', { pan: 0.25 }))));
  assert.ok(!flips(at(clip('a', { pan: 0.3 })), at(clip('b', { pan: -PAN_MIN / 2 }))), 'handheld drift is not a direction');
  assert.ok(cutCost(at(clip('a', { luma: 0.1 })), at(clip('b', { luma: 0.9 })), 0.5) > cutCost(at(clip('a', { luma: 0.4 })), at(clip('b', { luma: 0.5 })), 0.5));
  assert.ok(cutCost(at(clip('a')), at(clip('a')), 0.5) > cutCost(at(clip('a')), at(clip('b')), 0.5), 'two cuts of one clip side by side');
  // the eye matters most on fast cuts
  const jump = [at(clip('a', { focus: left })), at(clip('b', { focus: right }))] as const;
  assert.ok(cutCost(jump[0], jump[1], 0.5) > cutCost(jump[0], jump[1], 2));
}

// the order: subjects alternating left and right are grouped, so the eye jumps once instead of every cut
{
  const lr = [clip('l1', { focus: left }), clip('r1', { focus: right }), clip('l2', { focus: left }), clip('r2', { focus: right })];
  const r = flowOrder(input(lr));
  assert.equal(r.before.eye, 0.76);
  assert.ok(r.after.eye! < 0.1, JSON.stringify(r));
  assert.ok(r.cost < r.was);
  const names = r.order.map((c) => lr[c]!.assetId[0]).join('');
  assert.ok(names === 'llrr' || names === 'rrll', names);
  // the shot before the section counts: after a subject on the right, the right ones come first
  const after = flowOrder(input(lr, { before: { base: 'x', pos: { x: 0.88, y: 0.5 } } }));
  assert.equal(after.order.map((c) => lr[c]!.assetId[0]).join(''), 'rrll');
  // kept first and last shots stay where the plan put them
  const kept = flowOrder(input(lr, { keepFirst: true, keepLast: true }));
  assert.equal(kept.order[0], 0);
  assert.equal(kept.order[3], 3);
  assert.deepEqual(kept.order.map((c) => lr[c]!.assetId).join(), 'l1,l2,r1,r2');
}
// the movement keeps one way: pans right, left, right, left become right, right, left, left
{
  const pans = [clip('p1', { focus: mid, pan: 0.3 }), clip('p2', { focus: mid, pan: -0.3 }), clip('p3', { focus: mid, pan: 0.3 }), clip('p4', { focus: mid, pan: -0.3 })];
  const r = flowOrder(input(pans));
  assert.equal(r.before.flips, 3);
  assert.equal(r.after.flips, 1);
}
// the song: the shot that moves most plays where the song is loudest
{
  const calm = [clip('still', { focus: mid, motion: 0.02 }), clip('busy', { focus: mid, motion: 0.5 }), clip('mild', { focus: mid, motion: 0.1 })];
  const r = flowOrder(input(calm, { slotEnergy: [3, 1, 2] }));
  assert.deepEqual(r.order.map((c) => calm[c]!.assetId), ['busy', 'still', 'mild']);
}
// nothing to gain: the build's order stands
{
  const same = [clip('a', { focus: mid }), clip('b', { focus: mid }), clip('c', { focus: mid })];
  const r = flowOrder(input(same));
  assert.deepEqual(r.order, [0, 1, 2]);
  assert.deepEqual(r.inFrames, [30, 30, 30]);
}
// starts: a start moves up to a second to line the subject up, never across a cut in the clip, into another section's
// stretch, onto burned-in text or onto a much weaker stretch; a pinned start never moves
{
  // the subject sits left from 2 s, right before it: the second shot moves to 2 s to follow the first (left)
  const lead = clip('lead', { focus: left });
  const shifty = clip('shifty', { win: (i) => ({ focusRect: i === 0 ? right : left }) });
  const r = flowOrder(input([lead, shifty], { moments: [30, 30] }));
  assert.equal(r.inFrames[1], 60, JSON.stringify(r));
  // the same with a cut in the clip at 1.5 s: no start past it
  const cutAt = { ...shifty, sourceAnalysis: { ...shifty.sourceAnalysis!, shotBoundariesFrame: [45] } };
  assert.ok(flowOrder(input([lead, cutAt], { moments: [30, 15] })).inFrames[1]! <= 45 - 15);
  // another section plays 1.5-3 s of it
  assert.equal(flowOrder(input([lead, shifty], { moments: [30, 30], used: new Map([['shifty', [[45, 90]] as Array<[number, number]>]]) })).inFrames[1], 30);
  // burned-in text from 2 s
  const texty = clip('texty', { win: (i) => ({ focusRect: i === 0 ? right : left, ...(i > 0 ? { text: true } : {}) }) });
  assert.equal(flowOrder(input([lead, texty], { moments: [30, 30] })).inFrames[1], 30);
  // a much weaker stretch from 2 s
  const weak = clip('weak', { win: (i) => ({ focusRect: i === 0 ? right : left, score: i === 0 ? 0.8 : 0.3 }) });
  assert.equal(flowOrder(input([lead, weak], { moments: [30, 30] })).inFrames[1], 30);
  const pinned = { ...shifty, pinnedStartFrame: 30 };
  assert.equal(flowOrder(input([lead, pinned], { moments: [30, 30] })).inFrames[1], 30);
}

// in the build
const music: AssemblyMusic = { assetId: 'song', name: 'song', src: '/song.mp3', durationSec: 90, beatTimesSec: Array.from({ length: 180 }, (_, i) => 0.2 + i * 0.5), beatsPerBar: 4, downbeatIndex: 0 };
const pool = [clip('l1', { focus: left }), clip('r1', { focus: right }), clip('l2', { focus: left }), clip('r2', { focus: right }), clip('view', { focus: mid }), clip('l3', { focus: left }), clip('r3', { focus: right })];
const build = (sections: unknown[]) => {
  const p = parsePlan({ music: 'song', sections });
  assert.ok(p.ok, p.ok ? '' : p.errors.join('; '));
  const plan = (p as { plan: ReelPlan }).plan;
  return { plan, res: assemble({ recipe: directorRecipe(plan), clips: pool, music, texts: {}, params: {}, seed: 3, plan }) };
};
const eyeOf = (r: ReturnType<typeof build>['res'], section: number) => {
  const js = (r.report.eyeJumps ?? []).filter((j) => j.section === section).map((j) => j.jump).sort((a, b) => a - b);
  return js[Math.floor(js.length / 2)]!;
};
{
  // flash cuts the plan lists alternating left and right (half a beat each, a shot per clip): reordered
  const listed = ['l1', 'r1', 'l2', 'r2'];
  const fast = build([{ move: 'hold', beats: 4, clips: ['view'] }, { move: 'flash-cuts', beats: 2, clips: listed }]);
  assert.ok(fast.res.action, fast.res.report.warnings.join('; '));
  const flow = fast.res.report.flowOrders?.[0];
  assert.ok(flow && flow.section === 1 && flow.eyeBefore! > 0.6 && flow.eyeAfter! < flow.eyeBefore!, JSON.stringify(fast.res.report.flowOrders));
  // in from the centred hold, two on the left, then across once to the two on the right
  assert.deepEqual((fast.res.report.eyeJumps ?? []).filter((j) => j.section === 1).map((j) => j.jump > 0.6), [false, false, true, false], JSON.stringify(fast.res.report.eyeJumps));
  assert.notDeepEqual(fast.res.report.sectionClips![1], listed);
  assert.deepEqual([...fast.res.report.sectionClips![1]!].sort(), [...listed].sort(), 'the same clips');
  // the starts recorded are the ones played (a fix replays them)
  const playedStarts = fast.res.report.momentUse!.filter((m) => m.section === 1).map((m) => m.inFrame);
  assert.deepEqual(fast.res.report.sectionMoments![1], playedStarts);
  // order "as-listed" keeps the plan's order, and the review then names the jump with the way out
  const kept = build([{ move: 'hold', beats: 4, clips: ['view'] }, { move: 'flash-cuts', beats: 2, clips: listed, order: 'as-listed' }]);
  assert.deepEqual(kept.res.report.sectionClips![1], listed);
  assert.equal(kept.res.report.flowOrders, undefined);
  assert.ok(eyeOf(kept.res, 1) > 0.6);
  const spans = [{ from: 0, to: 2 }, { from: 2, to: 3 }];
  const found = reviewDirectorPlan({ plan: kept.plan, spans, eyeJumps: kept.res.report.eyeJumps! });
  assert.ok(found.some((f) => /jumps across the frame/.test(f.issue) && /as-listed/.test(f.fix)), JSON.stringify(found));
  // slower cuts the plan lists keep its order (it may tell the story) unless the section asks for flow
  const slow = build([{ move: 'hold', beats: 4, clips: ['view'] }, { move: 'cut', beats: 8, params: { every: 2 }, clips: listed }]);
  assert.deepEqual(slow.res.report.sectionClips![1], listed);
  const asked = build([{ move: 'hold', beats: 4, clips: ['view'] }, { move: 'cut', beats: 8, params: { every: 2 }, clips: listed, order: 'flow' }]);
  assert.notDeepEqual(asked.res.report.sectionClips![1], listed);
  // a cast section (no clips listed) is ordered too
  const cast = build([{ move: 'hold', beats: 4, clips: ['view'] }, { move: 'cut', beats: 8, params: { every: 2 } }]);
  assert.ok(cast.res.report.sectionClips![1]!.length >= 2);
  // the first shot of the reel stays the plan's
  const opener = build([{ move: 'flash-cuts', beats: 2, clips: ['r1', 'l1', 'r2', 'l2'] }, { move: 'hold', beats: 4, clips: ['view'] }]);
  assert.equal(opener.res.report.sectionClips![0]![0], 'r1');
  // a shot list is built as written
  const p = parsePlan({ music: 'song', shotList: true, sections: [{ move: 'flash-cuts', beats: 2, clips: listed }] });
  assert.ok(p.ok, p.ok ? '' : p.errors.join('; '));
  const sl = assemble({ recipe: directorRecipe(p.plan), clips: pool, music, texts: {}, params: {}, seed: 3, plan: p.plan });
  assert.deepEqual(sl.report.sectionClips![0], listed);
  // a kept section (a fix) comes back exactly as it was built
  // (the fix tool sets keep on the parsed plan, as here)
  const keepPlan: ReelPlan = { ...fast.plan, keep: [null, { clips: fast.res.report.sectionClips![1]!, moments: fast.res.report.sectionMoments![1]! }] };
  const again = assemble({ recipe: directorRecipe(keepPlan), clips: pool, music, texts: {}, params: {}, seed: 3, plan: keepPlan });
  assert.deepEqual(again.report.sectionClips![1], fast.res.report.sectionClips![1]);
  assert.deepEqual(again.report.sectionMoments![1], fast.res.report.sectionMoments![1]);
  assert.equal(again.report.flowOrders, undefined);
}
// the plan field
assert.ok(!parsePlan({ sections: [{ move: 'cut', beats: 4, order: 'random' }] }).ok);
// the review names movement that turns round at fast cuts
{
  const plan = (parsePlan({ sections: [{ move: 'hold', beats: 4 }, { move: 'flash-cuts', beats: 2 }] }) as { plan: ReelPlan }).plan;
  const found = reviewDirectorPlan({ plan, spans: [{ from: 0, to: 2 }, { from: 2, to: 3 }], flips: [{ section: 1, at: 2.25 }, { section: 1, at: 2.75 }] });
  assert.ok(found.some((f) => f.section === 1 && /turns round at 2 fast cuts/.test(f.issue)), JSON.stringify(found));
  assert.ok(!reviewDirectorPlan({ plan, spans: [{ from: 0, to: 2 }, { from: 2, to: 3 }], flips: [{ section: 1, at: 2.25 }] }).some((f) => /turns round/.test(f.issue)), 'one flip is not named');
}
console.log('shotFlow.verify: ok');
