// A CLI turn's text is sent as it comes, close deltas share events, nothing is
// lost or sent after the turn closed its stream.
import assert from 'node:assert/strict';
import { resetAgentRuntimeStoreMemory } from '../../src/persist/agentRuntimeStore.ts';
import { resetSharedKvMemory } from '../../src/persist/sharedKv.ts';
import { cancelRun, createRun, flushRunPersistence, resetServerRunStoreForTest, type ServerRun } from '../agent-runs/store.ts';
import { createRunTextStream } from './runTextStream.ts';

resetServerRunStoreForTest();
resetAgentRuntimeStoreMemory();
resetSharedKvMemory();

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const newRun = (projectId: string): ServerRun => createRun({
  projectId, sessionGeneration: 'legacy', provider: 'openai', model: 'test-model',
});
async function pieces(run: ServerRun, type = 'text-delta'): Promise<string[]> {
  await flushRunPersistence(run);
  return run.events.filter((event) => event.type === type).map((event) => (event.data as { text: string }).text);
}
const timers = (): number => process.getActiveResourcesInfo().filter((name) => name === 'Timeout').length;

const run = newRun('run-text-stream');
const idle = timers();
const stream = createRunTextStream(run);
stream.text('First.');
assert.deepEqual(await pieces(run), ['First.'], 'the first delta goes out at once');
stream.text(' a');
stream.thinking('why');
stream.text('b');
assert.deepEqual(await pieces(run), ['First.'], 'deltas close behind wait');
await wait(400);
assert.deepEqual(await pieces(run), ['First.', ' ab'], 'and share one event, without a new delta to push them');
assert.deepEqual(await pieces(run, 'thinking-delta'), ['why']);
stream.text(' before the tool');
stream.flush();
assert.equal((await pieces(run)).at(-1), ' before the tool', 'flush sends what is waiting');
stream.text(' end \u{1F3AC}');
stream.close();
assert.equal(timers(), idle, 'closing clears the timer');
stream.text('late');
stream.close();
await wait(400);
assert.equal((await pieces(run)).join(''), 'First. ab before the tool end \u{1F3AC}', 'late deltas are ignored');

const cancelled = newRun('run-text-stream-cancel');
const cut = createRunTextStream(cancelled);
cut.text('Kept.');
cut.text(' pending');
await cancelRun(cancelled);
const last = cancelled.eventCursor;
await wait(400);
cut.close();
assert.equal(cancelled.eventCursor, last, 'nothing follows the terminal events of a cancelled run');
assert.equal(cancelled.persistenceError, undefined);

console.log('runTextStream.verify: text is sent as it comes, shares events and ends with the turn');
