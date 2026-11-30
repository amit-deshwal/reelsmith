// A call queued behind a long one (load_skill behind reels_director_options) found the project on a newer revision when
// the editor took it, and came back "MCP session binding ... is stale" (run of 2026-11-30, an import still being probed).
// When the same editor only moved on, the call follows it: a sessionless call simply runs, a draft tool carries its live
// draft (the editor's session snapshot is the guard: an untouched draft rebases, a drafted one comes back stale).
// Edit-session lifecycle calls keep the strict rule; so does a call the editor is already running.
import { sameEditorIdentity } from '../external-agent/broker-registry.ts';
import type { EditorBinding } from '../external-agent/broker-types.ts';
import { carryOwnedEditorSessions } from '../external-agent/edit-session-ownership.ts';

/** Edit-session lifecycle calls: never moved onto a revision they were not made against. */
export const SESSION_LIFECYCLE_TOOLS: ReadonlySet<string> = new Set(['review_edit_session', 'discard_edit_session', 'get_edit_session', 'recover_edit_session', 'list_edit_sessions']);

interface QueuedLike { ownerId: string; binding: EditorBinding; name: string; arguments: Record<string, unknown> }

/** A queued (not yet dispatched) call that is not a lifecycle call is not cancelled when the revision moves: the
 *  editor takes it through adoptQueuedDrift. */
export const waitsToAdopt = (call: { state: string; name: string }): boolean => call.state === 'queued' && !SESSION_LIFECYCLE_TOOLS.has(call.name);

/** Re-point a queued call at the editor's current binding when only the revision moved; true when it may run. */
export function adoptQueuedDrift(call: QueuedLike, binding: EditorBinding): boolean {
  if (SESSION_LIFECYCLE_TOOLS.has(call.name)) return false;
  if (!sameEditorIdentity(call.binding, binding) || call.binding.ownershipEpoch !== binding.ownershipEpoch) return false;
  if ('editSessionId' in call.arguments && !carryOwnedEditorSessions(call.ownerId, binding, call.arguments.editSessionId)) return false;
  call.binding = { ...binding };
  return true;
}
