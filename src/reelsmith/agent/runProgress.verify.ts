// RS-1276 check: a director run shows each stage as it happens and a total; a run held at a tool for 2 minutes shows
// the warning. Driven through the store as the external bridge and the run events feed it.
// Run: node --import tsx src/reelsmith/agent/runProgress.verify.ts
import assert from 'node:assert/strict';
import {
  IDLE_WARN_MS, bareToolName, beginRunProgress, duration, projectProgress, recordModelTurn, recordRunOutput, runOutput, runProgressView, runTurns, tokens,
  toolEnded, toolNote, toolStarted, totalsLine, withProgressNotes,
} from './runProgress';

assert.equal(bareToolName('mcp__openchatcut__reels_director_build'), 'reels_director_build');
assert.equal(bareToolName('reels_director_build'), 'reels_director_build');
assert.equal(tokens(950), '950');
assert.equal(tokens(12_345), '12k');
assert.equal(tokens(4_100), '4.1k');
assert.equal(duration(42), '42 s');
assert.equal(duration(112), '1:52');

const P = 'proj';
const T0 = 1_000_000;
const view = (now: number, ended?: number) => runProgressView(projectProgress(P), runTurns('run1'), now, ended);
beginRunProgress(P, T0);
assert.equal(view(T0).director, false, 'nothing called yet');

// stage 1, with its progress notes
const opts = toolStarted(P, 'reels_director_options', { find: ['the summit'] }, T0 + 5_000);
toolNote(P, opts, 'Watching the clips (4/20)', T0 + 9_000);
let v = view(T0 + 10_000);
assert.equal(v.director, true);
assert.deepEqual([v.stage?.id, v.stage?.label, v.stage?.done], ['options', 'Watching the footage', []]);
assert.deepEqual(v.tool, { name: 'reels_director_options', note: 'Watching the clips (4/20)', seconds: 5 });
toolEnded(P, opts, true, { clips: [] }, T0 + 30_000);
recordModelTurn('run1', { messageId: 'm1', ms: 4_000, inputTokens: 10, outputTokens: 300, cacheReadTokens: 20_000, cacheCreationTokens: 2_000 }, T0 + 5_000);
recordModelTurn('run1', { messageId: 'm2', ms: 9_000, inputTokens: 5, outputTokens: 1_200, cacheReadTokens: 30_000, cacheCreationTokens: 0 }, T0 + 40_000);

// the treatment: its parts listed, none built
const parts = [{ role: 'hook', move: 'zoom-punch' }, { role: 'build', move: 'cut' }, { role: 'ending', move: 'hold' }];
const tr = toolStarted(P, 'reels_director_treatment', { parts }, T0 + 41_000);
toolEnded(P, tr, true, { ok: true }, T0 + 41_200);
v = view(T0 + 42_000);
assert.deepEqual([v.stage?.id, v.stage?.done], ['treatment', ['options', 'treatment']]);
assert.deepEqual(v.parts.map((p) => [p.role, p.move, p.built]), [['hook', 'zoom-punch', false], ['build', 'cut', false], ['ending', 'hold', false]]);
assert.equal(v.tool, undefined, 'no tool running');

// a refused build (it returns its violations, it does not throw) ticks nothing (live run of 2026-11-29)
const refused = toolStarted(P, 'reels_director_build', { plan: {} }, T0 + 50_000);
toolEnded(P, refused, true, { error: 'The plan breaks 2 rules' }, T0 + 51_000);
v = view(T0 + 52_000);
assert.ok(v.parts.every((p) => !p.built));
assert.deepEqual([v.stage?.id, v.stage?.done], ['build', ['options', 'treatment']]);

// the build: running, then landed with its critique -> the critique stage, parts ticked
const build = toolStarted(P, 'mcp__openchatcut__reels_director_build', { plan: {} }, T0 + 60_000);
assert.equal(view(T0 + 61_000).stage?.id, 'build');
toolEnded(P, build, true, { ok: true, critique: { checklist: '...' } }, T0 + 75_000);
v = view(T0 + 76_000);
assert.deepEqual([v.stage?.id, v.stage?.label], ['critique', 'Critique']);
assert.ok(v.parts.every((p) => p.built));

// fix rounds are numbered; a fix marks its sections
const fix1 = toolStarted(P, 'reels_director_fix', { sections: { 2: { move: 'hold' } } }, T0 + 90_000);
assert.deepEqual([view(T0 + 91_000).stage?.id, view(T0 + 91_000).stage?.round], ['fix', 1]);
toolEnded(P, fix1, true, { ok: true }, T0 + 95_000);
const fix2 = toolStarted(P, 'reels_director_fix', { sections: { 0: {} } }, T0 + 100_000);
assert.equal(view(T0 + 101_000).stage?.round, 2);
toolEnded(P, fix2, false, undefined, T0 + 101_500);
v = view(T0 + 102_000);
assert.deepEqual(v.parts.map((p) => p.fixed), [false, false, true], 'a failed fix marks nothing');
assert.deepEqual(v.stage?.done, ['options', 'treatment', 'build', 'critique', 'fix'], 'the critique is done once a fix starts');

// held at a tool: no warning at 60 s, the warning at 2 minutes, naming the tool
const qa = toolStarted(P, 'reels_qa_report', {}, T0 + 110_000);
assert.equal(view(T0 + 170_000).idle, undefined);
assert.ok(IDLE_WARN_MS === 90_000);
v = view(T0 + 230_000);
assert.deepEqual(v.idle, { seconds: 120, tool: 'reels_qa_report' });
assert.equal(v.stage?.id, 'qa');
// a note or a model turn is activity
toolNote(P, qa, 'Scanning the seams', T0 + 229_000);
assert.equal(view(T0 + 230_000).idle, undefined);
recordModelTurn('run1', { messageId: 'm3', ms: 2_000, inputTokens: 1, outputTokens: 50, cacheReadTokens: 40_000, cacheCreationTokens: 0 }, T0 + 400_000);
assert.equal(view(T0 + 410_000).idle, undefined, 'the model answered 10 s ago');
toolEnded(P, qa, true, {}, T0 + 411_000);

// per turn and the total; a repeated message id (a message printed as several lines, or replayed) replaces, not adds
recordModelTurn('run1', { messageId: 'm2', ms: 9_500, inputTokens: 5, outputTokens: 1_300, cacheReadTokens: 30_000, cacheCreationTokens: 0 }, T0 + 500_000);
v = view(T0 + 420_000, T0 + 420_000);
assert.equal(v.turns.length, 3);
assert.deepEqual(v.turns[1], { ms: 9_500, inputTokens: 30_005, cacheReadTokens: 30_000 });
assert.equal(runTurns('run1').find((t) => t.messageId === 'm2')?.at, T0 + 40_000, 'first arrival kept');
assert.deepEqual(v.total, { seconds: 420, modelSeconds: 16, toolSeconds: 25 + 0 + 1 + 15 + 5 + 2 + 301, turns: 3, inputTokens: 92_016, cacheReadTokens: 90_000 });
assert.equal(v.tool, undefined, 'a finished run shows no tool');
assert.equal(totalsLine(v), '7:00 · 3 model turns 16 s · tools 5:49 · 92k in (90k cached)', 'no output count before the CLI reports it');
// output: the CLI's own count per CLI turn (request), a replay replaces
assert.equal(runOutput('run1'), undefined);
recordRunOutput('run1', { requestIndex: 0, outputTokens: 5_200 });
recordRunOutput('run1', { requestIndex: 1, outputTokens: 800 });
recordRunOutput('run1', { requestIndex: 1, outputTokens: 900 });
recordRunOutput('run1', { requestIndex: 2 });
assert.equal(runOutput('run1'), 6_100);
v = runProgressView(projectProgress(P), runTurns('run1'), T0 + 420_000, T0 + 420_000, runOutput('run1'));
assert.equal(totalsLine(v), '7:00 · 3 model turns 16 s · tools 5:49 · 92k in (90k cached) · 6.1k out');

// a new run starts clean
beginRunProgress(P, T0 + 600_000);
assert.equal(view(T0 + 600_000).director, false);

// the bridge's context: notes go to the tool's own handler and to the run status
{
  const seen: string[] = [];
  const entry = toolStarted('p2', 'reels_director_options');
  const ctx = withProgressNotes({ onToolProgress: (n: string) => seen.push(n), other: 1 }, 'p2', entry);
  ctx.onToolProgress('Watching the clips (1/3)');
  assert.deepEqual(seen, ['Watching the clips (1/3)']);
  assert.equal(entry.note, 'Watching the clips (1/3)');
  assert.equal(ctx.other, 1);
  const plain: { x: number; onToolProgress?: (n: string) => void } = { x: 1 };
  assert.equal(withProgressNotes(plain, 'p2', null), plain);
}
console.log('runProgress.verify ok');

// the bridge's wrapper: start, end, result, failure; notes go to the newest running call
{
  const { runningToolEntry, trackToolCall } = await import('./runProgress');
  beginRunProgress('p3', 1);
  let during: unknown;
  const out = await trackToolCall('p3', 'reels_director_build', { plan: {} }, async () => { during = runningToolEntry('p3')?.name; return { ok: true, critique: {} }; });
  assert.deepEqual(out, { ok: true, critique: {} });
  assert.equal(during, 'reels_director_build');
  assert.equal(runningToolEntry('p3'), null);
  await assert.rejects(trackToolCall('p3', 'reels_director_fix', {}, async () => { throw new Error('boom'); }), /boom/);
  const tools = projectProgress('p3')!.tools;
  assert.deepEqual(tools.map((t) => [t.name, t.ok]), [['reels_director_build', true], ['reels_director_fix', false]]);
  assert.equal(runProgressView(projectProgress('p3'), [], Date.now()).stage?.id, 'fix');
  console.log('runProgress.verify bridge ok');
}
