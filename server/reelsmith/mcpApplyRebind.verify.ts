// The agent's own applied edit moves the project's revision; its next call must not find the MCP binding stale.
// Run of 2026-11-30: review_edit_session applied, then reels_remember came back "MCP session binding ... is stale" and the
// user's preference was lost. A revision someone else makes under an open draft (an import still being probed) carries
// the session to the editor at the new revision, which rebases an untouched draft or reports a drafted one stale.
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
  { name: 'load_skill_check', input_schema: { type: 'object' as const, properties: {} } },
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
  // another writer changes the project under an open draft: the call reaches the editor at the new revision, still
  // owning its session, without target_project and recovery (the editor's session snapshot is the guard)
  await registerEditor(project, editor, 'v3-rebind', tools);
  const carried = await answer(agent.client.callTool({ name: 'rebind_edit_check', arguments: { editSessionId: 'draft-2' } }), 'v3-rebind', 'rebind_edit_check', { ok: true });
  assert.notEqual(carried.isError, true, 'a revision the agent did not make keeps the session');
  const again = await answer(agent.client.callTool({ name: 'rebind_edit_check', arguments: { editSessionId: 'draft-2' } }), 'v3-rebind', 'rebind_edit_check', { ok: true });
  assert.notEqual(again.isError, true, 'the session stays owned on the new revision');
  // run of 2026-11-30 (second): a sessionless call (load_skill) after the revision moved, a reconnect (target_project)
  // and a call queued while it moved all keep the live draft
  await registerEditor(project, editor, 'v4-rebind', tools);
  await answer(agent.client.callTool({ name: 'load_skill_check', arguments: {} }), 'v4-rebind', 'load_skill_check', { ok: true });
  const afterRead = await answer(agent.client.callTool({ name: 'rebind_edit_check', arguments: { editSessionId: 'draft-2' } }), 'v4-rebind', 'rebind_edit_check', { ok: true });
  assert.notEqual(afterRead.isError, true, 'a sessionless call does not orphan the live draft');
  await registerEditor(project, editor, 'v5-rebind', tools);
  await agent.client.callTool({ name: 'target_project', arguments: { projectId: project } });
  const afterTarget = await answer(agent.client.callTool({ name: 'rebind_edit_check', arguments: { editSessionId: 'draft-2' } }), 'v5-rebind', 'rebind_edit_check', { ok: true });
  assert.notEqual(afterTarget.isError, true, 'target_project on the same editor keeps the live draft');
  // queued at v5, taken at v6: it runs at v6
  const queued = agent.client.callTool({ name: 'load_skill_check', arguments: {} });
  await new Promise((r) => setTimeout(r, 100));
  await registerEditor(project, editor, 'v6-rebind', tools);
  const queuedDone = await answer(queued, 'v6-rebind', 'load_skill_check', { ok: true });
  assert.notEqual(queuedDone.isError, true, 'a call queued before the revision moved still runs');
  const queuedDraft = agent.client.callTool({ name: 'rebind_edit_check', arguments: { editSessionId: 'draft-2' } });
  await new Promise((r) => setTimeout(r, 100));
  await registerEditor(project, editor, 'v7-rebind', tools);
  assert.notEqual((await answer(queuedDraft, 'v7-rebind', 'rebind_edit_check', { ok: true })).isError, true, 'a queued draft call carries its draft');
} finally {
  await Promise.all(clients.map(closeClient));
  await resetMcpSessionsForTest();
  resetExternalAgentBrokerForTest();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
console.log('mcpApplyRebind.verify: ok');
