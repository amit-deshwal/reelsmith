// The agent's own applied edit moves the project's revision; its next call must not find the MCP binding stale.
// Run of 2026-11-30: review_edit_session applied, then reels_remember came back "MCP session binding ... is stale" and the
// user's preference was lost. A revision change while a draft is open (another writer) still goes stale.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { nextEditorCall, registerEditor, resetExternalAgentBrokerForTest, settleEditorCall } from '../external-agent/broker.ts';
import { handleMcpRequest, resetMcpSessionsForTest } from '../external-agent/mcp.ts';
import { callOutcome, closeClient, connectClient, type ConnectedClient } from '../external-agent/mcp-session-verifier.ts';

await resetMcpSessionsForTest();
resetExternalAgentBrokerForTest();
const project = 'rebind-project';
const editor = 'rebind-editor';
const withSession = { type: 'object' as const, properties: { editSessionId: { type: 'string' } }, required: ['editSessionId'] };
const tools = [
  { name: 'begin_edit_session', input_schema: { type: 'object' as const, properties: {} } },
  { name: 'review_edit_session', input_schema: { type: 'object' as const, properties: { editSessionId: { type: 'string' }, summary: { type: 'string' } }, required: ['editSessionId'] } },
  { name: 'rebind_edit_check', input_schema: withSession },
];
await registerEditor(project, editor, 'v1-rebind', tools);
const server = createServer((req, res) => { void handleMcpRequest(req, res, 'http://127.0.0.1').catch(() => res.end()); });
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert(address && typeof address !== 'string');
const url = new URL(`http://127.0.0.1:${address.port}/mcp`);
const clients: ConnectedClient[] = [];

/** One editor call: wait for it at `revision` and settle it with `result`. */
async function answer<T>(pending: Promise<T>, revision: string, name: string, result: unknown): Promise<T> {
  const call = await nextEditorCall(project, editor, revision, AbortSignal.timeout(2_000));
  assert.equal(call?.name, name);
  settleEditorCall(call!.id, 'applied', result);
  return pending;
}

try {
  const agent = await connectClient(url, 'rebind-agent');
  clients.push(agent);
  await agent.client.callTool({ name: 'target_project', arguments: { projectId: project } });
  await answer(agent.client.callTool({ name: 'begin_edit_session', arguments: {} }), 'v1-rebind', 'begin_edit_session', { editSessionId: 'draft-1', status: 'drafting' });
  await answer(agent.client.callTool({ name: 'review_edit_session', arguments: { editSessionId: 'draft-1' } }), 'v1-rebind', 'review_edit_session', { editSessionId: 'draft-1', status: 'applied' });
  // the apply lands: the editor publishes the new revision
  await registerEditor(project, editor, 'v2-rebind', tools);
  // the next call still names the applied session (reels_remember did): that session is done, but the binding is not
  // stale, so the agent opens a new session without target_project and recovery
  const done = await agent.client.callTool({ name: 'rebind_edit_check', arguments: { editSessionId: 'draft-1' } });
  assert.equal(callOutcome(done), 'rejected', 'an applied session cannot take more edits');
  const reopened = await answer(agent.client.callTool({ name: 'begin_edit_session', arguments: {} }), 'v2-rebind', 'begin_edit_session', { editSessionId: 'draft-2', status: 'drafting' });
  assert.notEqual(reopened.isError, true, 'the binding survived its own apply');
  // another writer changes the project under an open draft: a call carrying it is still stale
  await registerEditor(project, editor, 'v3-rebind', tools);
  const guarded = await agent.client.callTool({ name: 'rebind_edit_check', arguments: { editSessionId: 'draft-2' } });
  assert.equal(guarded.isError, true);
  assert.equal(callOutcome(guarded), 'stale', 'a revision the agent did not make keeps its guard');
} finally {
  await Promise.all(clients.map(closeClient));
  await resetMcpSessionsForTest();
  resetExternalAgentBrokerForTest();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
console.log('mcpApplyRebind.verify: ok');
