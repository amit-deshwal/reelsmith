import {
  sameEditorBinding,
  sameEditorIdentity,
} from './broker-registry.ts';
import {
  ExternalEditorCallError,
  type EditorBinding,
} from './broker-types.ts';

interface EditSessionOwner {
  ownerId: string;
  binding: EditorBinding;
}

interface RecoveryClaim extends EditSessionOwner {
  callId: string;
}

export interface EditSessionOwnershipCall {
  id: string;
  ownerId: string;
  binding: EditorBinding;
  name: string;
  arguments: Record<string, unknown>;
}

function sessionIdFrom(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  const sessionId = (value as Record<string, unknown>).editSessionId;
  return typeof sessionId === 'string' ? sessionId.trim() : '';
}

function requestedSessionId(call: EditSessionOwnershipCall): string {
  const sessionId = call.arguments.editSessionId;
  return typeof sessionId === 'string' ? sessionId.trim() : '';
}

export class EditSessionOwnershipRegistry {
  private readonly owners = new Map<string, EditSessionOwner>();
  private readonly orphans = new Map<string, EditorBinding>();
  private readonly recoveryClaims = new Map<string, RecoveryClaim>();
  /** Reelsmith: sessions a call result reported finished (applied, rejected, ...); they never follow a new revision. */
  private readonly finished = new Set<string>();

  owns(ownerId: string, binding: EditorBinding, editSessionId: unknown): boolean {
    if (typeof editSessionId !== 'string') return false;
    const owner = this.owners.get(editSessionId.trim());
    return Boolean(
      owner
      && owner.ownerId === ownerId
      && sameEditorBinding(owner.binding, binding)
    );
  }

  requireOwned(
    ownerId: string,
    binding: EditorBinding,
    editSessionId: unknown,
  ): void {
    if (this.owns(ownerId, binding, editSessionId)) return;
    const sessionId = typeof editSessionId === 'string' ? editSessionId.trim() : '';
    const owner = this.owners.get(sessionId);
    if (owner
      && owner.ownerId === ownerId
      && sameEditorIdentity(owner.binding, binding)
      && owner.binding.baseRevision === binding.baseRevision) {
      owner.binding = { ...binding };
      return;
    }
    throw new ExternalEditorCallError(
      'rejected',
      'The requested edit session does not belong to this MCP transport and editor binding.',
    );
  }

  reserveRecovery(call: EditSessionOwnershipCall): void {
    if (call.name !== 'recover_edit_session') return;
    const sessionId = requestedSessionId(call);
    if (!sessionId || !this.orphans.has(sessionId)) {
      throw new ExternalEditorCallError('rejected', 'Only an orphaned edit session can be recovered.');
    }
    if (this.recoveryClaims.has(sessionId)) {
      throw new ExternalEditorCallError(
        'rejected',
        `Edit session ${sessionId} is already being recovered by another MCP transport.`,
      );
    }
    this.recoveryClaims.set(sessionId, {
      callId: call.id,
      ownerId: call.ownerId,
      binding: { ...call.binding },
    });
  }

  finishApplied(call: EditSessionOwnershipCall, value: unknown): unknown {
    const reported = sessionIdFrom(value);
    const status = value && typeof value === 'object' ? (value as Record<string, unknown>).status : undefined;
    if (reported && typeof status === 'string' && status !== 'drafting') this.finished.add(reported);
    if (call.name === 'list_edit_sessions') {
      return this.projectSessionList(call.ownerId, call.binding, value);
    }
    if (call.name === 'begin_edit_session') {
      const sessionId = sessionIdFrom(value);
      if (sessionId) {
        if (this.owners.has(sessionId)) this.requireOwned(call.ownerId, call.binding, sessionId);
        if (this.recoveryClaims.has(sessionId)) {
          throw new ExternalEditorCallError(
            'rejected', 'The active edit session is already being recovered by another MCP transport.',
          );
        }
        if ((value as Record<string, unknown>).stale === true) {
          throw new ExternalEditorCallError(
            'rejected', 'The active edit session is stale. Call list_edit_sessions before recovery or discard.',
          );
        }
        this.recordOwner(sessionId, call.ownerId, call.binding);
      }
      return value;
    }
    if (call.name !== 'recover_edit_session') return value;
    const sessionId = requestedSessionId(call);
    this.releaseRecovery(call);
    if (!sessionId) return value;
    if (call.arguments.action === 'discard') {
      this.owners.delete(sessionId);
      this.orphans.delete(sessionId);
      return value;
    }
    if (call.arguments.action === 'resume' && sessionIdFrom(value) === sessionId) {
      this.recordOwner(sessionId, call.ownerId, call.binding);
    }
    return value;
  }

  releaseRecovery(call: EditSessionOwnershipCall): void {
    if (call.name !== 'recover_edit_session') return;
    const sessionId = requestedSessionId(call);
    const claim = this.recoveryClaims.get(sessionId);
    if (claim?.callId === call.id) this.recoveryClaims.delete(sessionId);
  }

  disconnectOwner(ownerId: string): void {
    for (const [sessionId, owner] of this.owners) {
      if (owner.ownerId !== ownerId) continue;
      this.owners.delete(sessionId);
      this.orphans.set(sessionId, { ...owner.binding });
    }
  }

  orphanStaleOwnedSessions(ownerId: string, binding: EditorBinding): void {
    for (const [sessionId, owner] of this.owners) {
      if (owner.ownerId !== ownerId) continue;
      if (sameEditorIdentity(owner.binding, binding) && owner.binding.baseRevision === binding.baseRevision) {
        owner.binding = { ...binding };
        continue;
      }
      this.owners.delete(sessionId);
      this.orphans.set(sessionId, { ...owner.binding });
    }
  }

  /** Reelsmith: the same editor moved to a revision this owner did not make (media still being probed after an import):
   *  the owner's live drafts follow the editor's new binding and the editor decides (an untouched draft rebases, a drafted
   *  one goes stale); finished sessions stay behind (orphanStaleOwnedSessions orphans them). */
  carryLiveDrafts(ownerId: string, binding: EditorBinding): void {
    for (const [sessionId, owner] of this.owners) {
      if (owner.ownerId === ownerId && sameEditorIdentity(owner.binding, binding) && !this.finished.has(sessionId)
        && owner.binding.ownershipEpoch === binding.ownershipEpoch) owner.binding = { ...binding };
    }
  }

  /** carryLiveDrafts when `editSessionId` is this owner's live draft on the same editor; true then. */
  carryOwnedSessions(ownerId: string, binding: EditorBinding, editSessionId: unknown): boolean {
    const id = typeof editSessionId === 'string' ? editSessionId.trim() : '';
    const owner = this.owners.get(id);
    if (!owner || owner.ownerId !== ownerId || !sameEditorIdentity(owner.binding, binding) || this.finished.has(id)
      || owner.binding.ownershipEpoch !== binding.ownershipEpoch) return false;
    this.carryLiveDrafts(ownerId, binding);
    return true;
  }

  reset(): void {
    this.finished.clear();
    this.owners.clear();
    this.orphans.clear();
    this.recoveryClaims.clear();
  }

  private recordOwner(sessionId: string, ownerId: string, binding: EditorBinding): void {
    this.owners.set(sessionId, { ownerId, binding: { ...binding } });
    this.orphans.delete(sessionId);
  }

  private projectSessionList(ownerId: string, binding: EditorBinding, value: unknown): unknown {
    if (!Array.isArray(value)) return value;
    return value.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
      const record = entry as Record<string, unknown>;
      const sessionId = typeof record.editSessionId === 'string' ? record.editSessionId : '';
      const owner = this.owners.get(sessionId);
      const active = record.status === 'drafting' || record.status === 'awaiting_review';
      const orphaned = active && (this.orphans.has(sessionId) || !owner);
      if (orphaned && !this.orphans.has(sessionId)) this.orphans.set(sessionId, { ...binding });
      const recoveryPending = this.recoveryClaims.has(sessionId);
      return {
        ...record,
        ownerOnline: Boolean(owner),
        orphaned,
        recoveryPending,
        recoveryActions: orphaned && !recoveryPending
          ? (record.stale === true ? ['discard'] : ['resume', 'discard'])
          : [],
        ownedByCurrentTransport: owner?.ownerId === ownerId
          && sameEditorBinding(owner.binding, binding),
      };
    });
  }
}

/** Reelsmith: the broker's registry, shared so the MCP binding can carry live drafts (carryOwnedSessions). */
export const editSessionOwnership = new EditSessionOwnershipRegistry();
export const carryOwnedEditorSessions = (ownerId: string, binding: EditorBinding, editSessionId: unknown): boolean =>
  editSessionOwnership.carryOwnedSessions(ownerId, binding, editSessionId);
export const carryLiveEditorDrafts = (ownerId: string, binding: EditorBinding): void => editSessionOwnership.carryLiveDrafts(ownerId, binding);
