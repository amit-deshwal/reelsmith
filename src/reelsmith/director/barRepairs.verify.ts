// Run: node --import tsx src/reelsmith/director/barRepairs.verify.ts
import assert from 'node:assert/strict';
import { validatePlan, type ValidateInput } from './validatePlan';
import { resolvePlanSections } from './planSections';

// 120 bpm, phrases on reel beats 0, 16, 32: a bar line every 4 beats
const songGrid = { beatTimesSec: Array.from({ length: 200 }, (_, i) => i / 2), downbeatIndex: 0, beatsPerBar: 4 };
const clips = Array.from({ length: 12 }, (_, i) => ({ n: i + 1, seconds: 20, kind: 'video' as const, shape: 'portrait' as const }));
const run = (sections: any[], extra: Partial<ValidateInput> = {}, plan: object = {}) => {
  const p: any = { version: 1, ratio: '9:16', music: 'song', musicStart: 0, sections, ...plan }, repaired: string[] = [];
  const rules = validatePlan({ plan: p, bpm: 120, songGrid, clips, clipNumber: (r) => Number(/^#(\d+)/.exec(r)?.[1]) || undefined, fps: 30, repaired, ...extra }).map((v) => v.rule);
  return { beats: p.sections.map((s: any) => s.beats), moves: p.sections.map((s: any) => s.move), sections: p.sections, rules, repaired };
};
const s = (move: string, beats: number, refs: string[], text?: string, o: object = {}) => ({ move, beats, clips: refs, ...(text ? { text } : {}), ...o });

// the eval's goa-club plan: 40 beats as written, refused for [phrase] and [bar] because break-in (6 at least) was stretched
{
  const plan = () => [s('zoom-punch', 4, ['#1', '#2'], 'he said chill?'), s('break-in', 4, ['#3', '#4', '#5']), s('zoom-punch', 12, ['#6', '#7', '#8', '#9'], 'cafes, all very calm', { params: { every: 2 } }), s('hold', 8, ['#10'], 'an early night'), s('velocity', 8, ['#11']), s('hold', 4, ['#12'], 'nobody left')];
  const r = run(plan());
  assert.deepEqual(r.beats, [4, 8, 8, 8, 8, 4]);
  assert.deepEqual(r.rules.filter((x) => x === 'phrase' || x === 'bar'), []);
  assert.match(r.repaired.join('\n'), /break-in needs 6 beats, so it has 8, not 4; section 2 gives them/);
  // a plan nobody may change keeps its numbers
  assert.deepEqual(run(plan(), {}, { shotList: true }).beats, [4, 4, 12, 8, 8, 4]);
}
// none to spare beside it: the move changes, the beats do not
{
  const r = run([s('hold', 4, ['#1'], 'wait for it, bro'), s('break-in', 4, ['#3', '#4']), s('hold', 4, ['#5'], 'four words right here'), s('velocity', 8, ['#6']), s('hold', 4, ['#7'])]);
  assert.deepEqual([r.moves[1], r.beats], ['zoom-punch', [4, 4, 4, 8, 4]]);
}
// a line two beats off its bar: the sections either side trade them and the reel keeps its length
{
  const r = run([s('hold', 6, ['#1']), s('photo-drift', 10, ['#2', '#3'], 'then this'), s('velocity', 8, ['#4']), s('hold', 8, ['#5'])]);
  assert.deepEqual(r.beats, [8, 8, 8, 8]);
  assert.ok(!r.rules.includes('phrase'));
  // a section a fix round kept is not touched
  assert.deepEqual(run([s('hold', 6, ['#1']), s('photo-drift', 10, ['#2', '#3'], 'then this'), s('velocity', 8, ['#4']), s('hold', 8, ['#5'])], {}, { keep: [{ clips: ['#1'], moments: [0] }, null, null, null] }).beats, [6, 10, 8, 8]);
}
// four cuts of 0.48 s (a beat each at 125 bpm): a flash run by name
{
  const grid = { beatTimesSec: Array.from({ length: 200 }, (_, i) => i * 0.48), downbeatIndex: 0, beatsPerBar: 4 };
  const fast = (o: object = {}) => run([s('cut', 4, ['#1', '#2', '#3', '#4'], undefined, { params: { every: 1 } }), s('hold', 8, ['#5']), s('velocity', 8, ['#6'])], { bpm: 125, songGrid: grid, ...o });
  const r = fast();
  assert.deepEqual([r.moves[0], r.beats[0], r.sections[0].clips.length, r.rules.includes('short-shot')], ['zoom-punch', 4, 4, false], JSON.stringify(r.repaired));
  const dry = fast({ repaired: undefined });
  assert.deepEqual([dry.moves[0], dry.rules.includes('short-shot')], ['cut', true], 'a check that repairs nothing');
}
// a line too long for its style takes one with room; the words stay
{
  const plan: any = { sections: [s('hold', 8, ['#1'], "3:28 AM. NOBODY'S GOING HOME.", { textStyle: 'neon' }), s('hold', 8, ['#2'], 'ok', { textStyle: 'pop-words' })] };
  const warnings: string[] = [], errors: string[] = [];
  resolvePlanSections(plan, warnings, errors);
  assert.deepEqual([errors, plan.sections[0].textStyle, plan.sections[0].text], [[], 'pop-words', "3:28 AM. NOBODY'S GOING HOME."]);
  assert.match(warnings.join(' '), /too long for neon/);
}
console.log('barRepairs: ok');
