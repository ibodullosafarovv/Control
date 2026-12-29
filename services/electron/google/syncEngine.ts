import { createHash } from 'node:crypto';
import { ScheduleBlock, GoogleApplyMutations, GoogleTaskCalendarDeletion } from '../../../src/desktop/types';
import {
  EnginePorts,
  EventMapping,
  GoogleEventResource,
  SyncOp,
  SyncRunResult,
  SyncState,
} from './types';
import {
  GoogleApiError,
  isAuthError,
  isConflictError,
  isNotFoundError,
  isSyncTokenGone,
  isTransientError,
} from './api';
import {
  blockToGoogleBody,
  calendarSyncWindow,
  contentHash,
  controlBlockIdOf,
  googleEventDate,
  googleEventToBlock,
  trueEndDiffers,
  managedPatchBody,
} from './mapping';
import { pruneTombstones } from './state';

function isGoogleTaskRecord(event: GoogleEventResource): boolean {
  return event.kind === 'tasks#task' || event.eventType === 'task' ||
    (typeof event.taskId === 'string' && !!event.taskId);
}

function hasTaskResource(block: ScheduleBlock): boolean {
  if (!block.googleRaw) return false;
  try {
    const event = JSON.parse(block.googleRaw) as GoogleEventResource | null;
    return !!event && isGoogleTaskRecord(event);
  } catch {
    return false;
  }
}

function isTaskBlock(block: ScheduleBlock): boolean {
  if (block.kind) return block.kind === 'task';
  return block.source !== 'google' && !block.googleCalendarEventId;
}

/**
 * The two-way sync engine.
 *
 * One syncOnce() run performs, in order:
 *   1. reconcile  — diff local Day Planner blocks against persisted mappings
 *                   and coalesce at most one pending op per block
 *   2. drain      — execute pending ops against the Google Calendar API
 *                   (create/update/delete) with idempotency + conflict rules
 *   3. pull       — incremental (or full) event pull; remote changes are
 *                   folded into the renderer via LocalDataPort.apply()
 *   4. cursors    — sync tokens advance ONLY after the renderer confirmed
 *                   the changes were durably saved
 *
 * The engine never imports `electron`: all I/O arrives through EnginePorts.
 */

const MAX_BACKOFF_MS = 10 * 60 * 1000;
type SyncWindow = ReturnType<typeof calendarSyncWindow>;

/** Errors that abort the whole run (auth loss). */
class FatalSyncError extends Error {
  constructor(
    message: string,
    public readonly code: string
  ) {
    super(message);
    this.name = 'FatalSyncError';
  }
}

interface BlockRef {
  block: ScheduleBlock;
  date: string;
}

interface TaggedEvent {
  calendarId: string;
  event: GoogleEventResource;
}

interface PullPlan {
  upserts: GoogleApplyMutations['upserts'];
  removals: GoogleApplyMutations['removals'];
  /** localId → event for mapping refresh after a successful apply. */
  events: Map<string, TaggedEvent>;
  /** localIds whose remote event was cancelled (mapping removal after apply). */
  cancelledLocalIds: Set<string>;
  /** Cursors to write only after apply succeeds. */
  cursorWrites: Array<{ calendarId: string; syncToken?: string; full: boolean }>;
  resynced: boolean;
}

export interface SyncOnceOptions {
  /** Pull a fresh listing and verify existing links. */
  full?: boolean;
  /** The person confirmed that the items missing from the Planner should be deleted in Google. */
  allowMassDeletion?: boolean;
  /** Try changes that Google refused before once more, for example after access was restored. */
  retryRefused?: boolean;
}

/** Fewer missing items than this are always treated as ordinary deletions. */
const MASS_DELETION_MIN = 5;

/**
 * Linked items in the sync window that are gone from the Planner and not yet
 * queued for deletion, when they are most of what was linked. Losing that much
 * at once looks like lost data, so Google is left alone until someone confirms.
 */
export function unconfirmedRemovals(state: SyncState, hasLocal: (id: string) => boolean, window: { includes(date: string | undefined): boolean }): number {
  const queued = new Set(state.ops.filter(op => op.kind === 'delete').map(op => op.localId));
  const linked = Object.values(state.mappings).filter(mapping => !mapping.taskBoundary && (!mapping.date || window.includes(mapping.date)) &&
    !queued.has(mapping.localId));
  const gone = linked.filter(mapping => !hasLocal(mapping.localId)).length;
  return gone >= MASS_DELETION_MIN && gone * 2 > linked.length ? gone : 0;
}

export class SyncEngine {
  constructor(private readonly ports: EnginePorts) {}

  async syncOnce(opts: SyncOnceOptions = {}): Promise<SyncRunResult> {
    const result: SyncRunResult = {
      success: true,
      created: 0,
      updated: 0,
      deleted: 0,
      imported: 0,
      conflicts: 0,
    };
    const state = structuredClone(this.ports.stateStore.load());
    const window = calendarSyncWindow(this.ports.now());
    if (opts.retryRefused) {
      for (const op of state.ops) {
        if (!op.permanent) continue;
        delete op.permanent;
        op.nextAttemptAt = 0;
      }
    }

    const local = this.snapshotLocal(state);
    const taskDeletions = (this.ports.localData.getTaskCalendarDeletions?.() ?? [])
      .filter(entry => entry.accountId === state.accountId);
    const defaultMode = this.ports.getDefaultMode();

    try {
      // A legacy task deletion must go through the ownership check, even if
      // this is the first run since upgrading from the event mirror.
      const taskDeletionIds = new Set(taskDeletions.map(entry => entry.blockId));
      for (const id of taskDeletionIds) {
        if (state.mappings[id]) state.mappings[id].taskBoundary = true;
        if (!local.has(id)) state.tombstones.local[id] = new Date(this.ports.now()).toISOString();
      }
      state.ops = state.ops.filter(op => !taskDeletionIds.has(op.localId));
      const removals = opts.allowMassDeletion ? 0 : unconfirmedRemovals(state, id => local.has(id), window);
      if (removals) {
        throw new FatalSyncError(`${removals} items linked to Google Calendar disappeared from the Planner. Sync is waiting for you to choose what to do.`, 'mass_deletion');
      }
      await this.reconcile(state, local, window);
      this.save(state);

      const taskDeleteWarning = await this.deleteTaskCalendarCopies(state, taskDeletions, result);
      const push = await this.drainOps(state, local, window, result);
      if (push.removals.length > 0) {
        const ok = await this.applyToRenderer({
          requestId: this.newRequestId('push'),
          upserts: [],
          removals: push.removals,
        });
        if (!ok) {
          // Mappings stay intact so the next run can retry this decision.
          throw new FatalSyncError(
            'The app could not apply a conflict resolution received from Google Calendar.',
            'apply_failed'
          );
        }
        for (const localId of push.unlink) {
          const mapping = state.mappings[localId];
          if (mapping) {
            delete state.googleToLocal[mapping.googleEventId];
            state.tombstones.google[mapping.googleEventId] = new Date(this.ports.now()).toISOString();
            delete state.mappings[localId];
          }
          state.tombstones.local[localId] = new Date(this.ports.now()).toISOString();
          local.delete(localId);
        }
        this.save(state);
      }

      const plan = await this.pull(state, local, defaultMode, window, opts);
      if (plan.resynced) result.resynced = true;

      if (plan.upserts.length > 0 || plan.removals.length > 0 || plan.cancelledLocalIds.size > 0) {
        const ok = await this.applyToRenderer({
          requestId: this.newRequestId('pull'),
          upserts: plan.upserts,
          removals: plan.removals,
        });
        if (!ok) {
          throw new FatalSyncError(
            'The app could not save the changes received from Google Calendar.',
            'apply_failed'
          );
        }
      }

      // Renderer confirmed — now it is safe to advance cursors & mappings.
      const importedBefore = state.counters.imported;
      this.finalizePull(state, plan, window);
      result.imported = state.counters.imported - importedBefore;
      const pendingOps = state.ops.filter((op) => window.includes(op.date));
      if (pendingOps.length) {
        const failed = pendingOps.find((op) => op.permanent);
        const pending = pendingOps.length === 1 ? '1 change is' : `${pendingOps.length} changes are`;
        result.success = false;
        result.errorCode = 'pending_changes';
        result.error = `${pending} still pending.${failed?.lastError ? ` ${failed.lastError}` : ' Control will retry automatically.'}`;
        state.lastError = result.error;
        state.lastErrorCode = result.errorCode;
      } else if (taskDeleteWarning) {
        result.success = false;
        result.errorCode = 'pending_changes';
        result.error = taskDeleteWarning;
        state.lastErrorCode = result.errorCode;
        state.lastError = result.error;
      } else {
        state.lastSyncedAt = new Date(this.ports.now()).toISOString();
        delete state.lastError;
        delete state.lastErrorCode;
      }
      pruneTombstones(state, this.ports.now());
      this.save(state);
      return result;
    } catch (err) {
      result.success = false;
      const message = err instanceof Error ? err.message : String(err);
      let code = 'api_error';
      if (err instanceof FatalSyncError) {
        code = err.code;
      } else if (isAuthError(err)) {
        code = 'auth_required';
      } else if (err instanceof GoogleApiError && (err.kind === 'transient' || err.kind === 'rate_limit')) {
        code = 'offline';
      } else if (isTransientError(err)) {
        code = 'offline';
      }
      result.error = message;
      result.errorCode = code;
      state.lastError = message;
      state.lastErrorCode = code;
      if (code !== 'state_storage') this.ports.stateStore.save(state);
      this.ports.logger.warn('Sync run failed', { code, error: message });
      return result;
    }
  }

  // ── 1. Reconcile: local blocks → pending ops ─────────────────────────────

  private async reconcile(state: SyncState, local: Map<string, BlockRef>, window: SyncWindow): Promise<void> {
    const taskIds = new Set<string>();
    for (const { block, date } of local.values()) {
      const mapping = state.mappings[block.id];
      if (isTaskBlock(block) || hasTaskResource(block)) {
        taskIds.add(block.id);
        if (mapping) mapping.taskBoundary = true;
        continue;
      }
      if (mapping?.taskBoundary) delete mapping.taskBoundary;
      if (mapping && !mapping.date) mapping.date = date;
      const queued = state.ops.find((op) => op.localId === block.id);
      if (queued) queued.date = date;
      if (!window.includes(date)) continue;

      if (mapping) {
        // Keep the link in sync if the block carries a (repaired) Google id.
        if (block.googleCalendarEventId && block.googleCalendarEventId !== mapping.googleEventId) {
          delete state.googleToLocal[mapping.googleEventId];
          mapping.googleEventId = block.googleCalendarEventId;
          state.googleToLocal[mapping.googleEventId] = block.id;
        }
        const hash = contentHash(block);
        if (mapping.contentHash !== hash) {
          this.upsertOp(state, {
            kind: 'update',
            localId: block.id,
            googleEventId: mapping.googleEventId,
            calendarId: mapping.calendarId,
            date,
            hash,
          });
        }
        continue;
      }

      if (block.googleCalendarEventId) {
        // Self-heal a lost mapping from the id stored on the renderer block.
        if (state.googleToLocal[block.googleCalendarEventId] !== block.id) {
          delete state.googleToLocal[block.googleCalendarEventId];
          const healed: EventMapping = {
            localId: block.id,
            googleEventId: block.googleCalendarEventId,
            calendarId: block.googleCalendarId || state.targetCalendarId,
            date,
            contentHash: null,
            etag: block.googleEventETag,
          };
          state.mappings[block.id] = healed;
          state.googleToLocal[healed.googleEventId] = block.id;
          this.upsertOp(state, {
            kind: 'update',
            localId: block.id,
            googleEventId: healed.googleEventId,
            calendarId: healed.calendarId,
            date,
            hash: contentHash(block),
          });
        }
        continue;
      }

      this.upsertOp(state, { kind: 'create', localId: block.id, date, hash: contentHash(block) });
    }

    // Discard queued writes from builds that treated task blocks as events.
    state.ops = state.ops.filter(op => !taskIds.has(op.localId) && !state.mappings[op.localId]?.taskBoundary);

    // Mappings whose local block is gone → the user deleted it locally.
    for (const mapping of Object.values(state.mappings)) {
      if (local.has(mapping.localId) || mapping.taskBoundary) continue;
      if (!mapping.date) {
        // Old state files lack a date for links whose local copy was deleted.
        try {
          const event = await this.ports.api.getEvent(mapping.calendarId, mapping.googleEventId);
          mapping.date = googleEventDate(event);
        } catch (err) {
          if (!isNotFoundError(err)) throw err;
          delete state.googleToLocal[mapping.googleEventId];
          delete state.mappings[mapping.localId];
          state.ops = state.ops.filter((op) => op.localId !== mapping.localId);
        }
      }
      if (!window.includes(mapping.date)) continue;
      this.upsertOp(state, {
        kind: 'delete',
        localId: mapping.localId,
        googleEventId: mapping.googleEventId,
        calendarId: mapping.calendarId,
        date: mapping.date,
      });
    }

    // Orphaned ops (no block, no mapping): an attempted create may have landed
    // remotely — turn it into a delete (drain searches by extended property).
    const orphanIds = state.ops
      .filter((op) => !local.has(op.localId) && !state.mappings[op.localId])
      .map((op) => op.id);
    for (const id of orphanIds) {
      const op = state.ops.find((o) => o.id === id);
      if (!op || op.kind === 'delete') continue;
      const attempted = op.uncertain || op.attempts > 0;
      state.ops = state.ops.filter((o) => o.id !== id);
      if (attempted && op.date) {
        this.upsertOp(state, {
          kind: 'delete',
          localId: op.localId,
          googleEventId: op.googleEventId,
          calendarId: op.calendarId,
          date: op.date,
        });
      }
    }
  }

  /**
   * Insert or replace the pending op for a localId. An identical pending op
   * is left untouched (keeps backoff / permanent flags / uncertain state).
   */
  private upsertOp(
    state: SyncState,
    spec: {
      kind: SyncOp['kind'];
      localId: string;
      googleEventId?: string;
      calendarId?: string;
      date?: string;
      hash?: string;
    }
  ): SyncOp | undefined {
    const existing = state.ops.find((o) => o.localId === spec.localId);
    const nowIso = new Date(this.ports.now()).toISOString();

    if (existing) {
      const sameIntent =
        existing.kind === spec.kind &&
        (spec.kind === 'delete'
          ? true
          : (existing.hash ?? null) === (spec.hash ?? null));
      if (sameIntent) {
        // Content unchanged — keep retry state; refresh link info if provided.
        if (spec.googleEventId) existing.googleEventId = spec.googleEventId;
        if (spec.calendarId) existing.calendarId = spec.calendarId;
        if (spec.date) existing.date = spec.date;
        return existing;
      }

      const next: SyncOp = {
        id: existing.id,
        kind: spec.kind,
        localId: spec.localId,
        date: spec.date ?? existing.date,
        attempts: 0,
        nextAttemptAt: 0,
        createdAt: existing.createdAt,
        updatedAt: nowIso,
      };
      if (spec.hash !== undefined) next.hash = spec.hash;
      if (spec.googleEventId !== undefined) next.googleEventId = spec.googleEventId;
      else if (existing.googleEventId !== undefined) next.googleEventId = existing.googleEventId;
      if (spec.calendarId !== undefined) next.calendarId = spec.calendarId;
      else if (existing.calendarId !== undefined) next.calendarId = existing.calendarId;
      // A create that may already exist remotely stays flagged across re-queues.
      if (spec.kind === 'create' && existing.kind === 'create' && (existing.uncertain || existing.attempts > 0)) {
        next.uncertain = true;
      }
      const idx = state.ops.findIndex((o) => o.id === existing.id);
      state.ops[idx] = next;
      return next;
    }

    const created: SyncOp = {
      id: `op-${spec.localId}-${this.ports.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      kind: spec.kind,
      localId: spec.localId,
      date: spec.date,
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    if (spec.hash !== undefined) created.hash = spec.hash;
    if (spec.googleEventId !== undefined) created.googleEventId = spec.googleEventId;
    if (spec.calendarId !== undefined) created.calendarId = spec.calendarId;
    state.ops.push(created);
    return created;
  }

  private removeOp(state: SyncState, opId: string): void {
    state.ops = state.ops.filter((o) => o.id !== opId);
  }

  // ── 2. Drain: execute pending ops ────────────────────────────────────────

  /**
   * Executes pending ops. `removals` are renderer instructions for when a
   * remote deletion beats a pending local edit; `unlink` lists localIds whose
   * mapping may only be dropped AFTER the renderer confirmed `removals`.
   */
  private async drainOps(
    state: SyncState,
    local: Map<string, BlockRef>,
    window: SyncWindow,
    result: SyncRunResult
  ): Promise<{ removals: GoogleApplyMutations['removals']; unlink: string[] }> {
    const removals: GoogleApplyMutations['removals'] = [];
    const unlink: string[] = [];
    const queue = [...state.ops].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    for (const queued of queue) {
      const op = state.ops.find((o) => o.id === queued.id);
      if (!op || !window.includes(op.date)) continue;
      if (op.permanent) continue;
      if (op.nextAttemptAt > this.ports.now()) continue;

      try {
        await this.executeOp(state, local, op, result, removals, unlink);
        this.removeOp(state, op.id);
        this.save(state);
      } catch (err) {
        if (err instanceof FatalSyncError) throw err;
        if (isAuthError(err)) {
          throw new FatalSyncError('Google authorization expired. Please reconnect.', 'auth_required');
        }
        this.recordOpFailure(state, op, err);
        this.save(state);
      }
    }
    return { removals, unlink };
  }

  private async executeOp(
    state: SyncState,
    local: Map<string, BlockRef>,
    op: SyncOp,
    result: SyncRunResult,
    removals: GoogleApplyMutations['removals'],
    unlink: string[]
  ): Promise<void> {
    const ref = local.get(op.localId);

    // Intent races: block reappeared / vanished since reconcile ran.
    if (op.kind === 'delete' && ref) {
      return; // next reconcile re-queues the current intent
    }
    if (op.kind !== 'delete' && !ref) {
      return; // next reconcile converts this to a delete (or drops it)
    }

    if (op.kind === 'create') {
      await this.executeCreate(state, op, ref!, result);
      return;
    }
    if (op.kind === 'update') {
      await this.executeUpdate(state, op, ref!, result, removals, unlink);
      return;
    }
    await this.executeDelete(state, op, result);
  }

  private modeMetaFor(block: ScheduleBlock): { id: string; cycles: number; workDuration: number; breakDuration: number } {
    return {
      id: block.modeId,
      cycles: block.cycles,
      workDuration: block.workDuration,
      breakDuration: block.breakDuration,
    };
  }

  private async executeCreate(
    state: SyncState,
    op: SyncOp,
    ref: BlockRef,
    result: SyncRunResult
  ): Promise<void> {
    const block = ref.block;
    const calId = op.calendarId || state.targetCalendarId;
    const body = blockToGoogleBody(block, {
      timeZone: this.ports.timeZone,
      mode: this.modeMetaFor(block),
    });

    // ALWAYS search by controlBlockId before inserting — even when this op
    // was never attempted — so a retry can never create a duplicate.
    const existingRemote = await this.findOwnedEvent(state, calId, block.id);
    let event: GoogleEventResource;

    if (existingRemote) {
      const patchBody = managedPatchBody(block, { timeZone: this.ports.timeZone, mode: this.modeMetaFor(block) });
      try {
        event = await this.ports.api.patchEvent(calId, existingRemote.id, patchBody, existingRemote.etag);
      } catch (err) {
        if (!isConflictError(err)) throw err;
        // The adopted event changed remotely — local wins on concurrent edit.
        result.conflicts++;
        state.counters.conflicts++;
        event = await this.ports.api.patchEvent(calId, existingRemote.id, patchBody);
      }
    } else {
      try {
        event = await this.ports.api.insertEvent(calId, body);
      } catch (err) {
        // A create that reached Google but whose response was lost surfaces
        // as a duplicate-key style error on retry; mark uncertain and let the
        // next attempt's search adopt it.
        if (err instanceof GoogleApiError && err.status === 409) {
          op.uncertain = true;
        }
        throw err;
      }
    }

    this.recordMapping(state, block.id, event, calId, ref.date, contentHash(block), true);
    if (!existingRemote) result.created++;
  }

  private async executeUpdate(
    state: SyncState,
    op: SyncOp,
    ref: BlockRef,
    result: SyncRunResult,
    removals: GoogleApplyMutations['removals'],
    unlink: string[]
  ): Promise<void> {
    const block = ref.block;
    let mapping = state.mappings[op.localId];
    if (!mapping) {
      // Mapping lost mid-run — fall back to create semantics (search + insert).
      await this.executeCreate(state, op, ref, result);
      return;
    }

    const body = managedPatchBody(block, {
      timeZone: this.ports.timeZone,
      mode: this.modeMetaFor(block),
    });

    let event: GoogleEventResource;
    try {
      event = await this.ports.api.patchEvent(
        mapping.calendarId,
        mapping.googleEventId,
        body,
        mapping.etag
      );
    } catch (err) {
      if (isConflictError(err)) {
        // Concurrent remote edit — local wins: re-patch without the ETag.
        result.conflicts++;
        state.counters.conflicts++;
        event = await this.ports.api.patchEvent(mapping.calendarId, mapping.googleEventId, body);
      } else if (isNotFoundError(err)) {
        const found = await this.findOwnedEvent(state, mapping.calendarId, block.id);
        if (found) {
          event = await this.ports.api.patchEvent(mapping.calendarId, found.id, body);
          if (found.id !== mapping.googleEventId) {
            delete state.googleToLocal[mapping.googleEventId];
            mapping.googleEventId = found.id;
            state.googleToLocal[found.id] = block.id;
          }
        } else {
          // Remote deletion beats the pending local edit (documented policy).
          // The mapping is unlinked only after the renderer confirms the
          // removal — see the `unlink` list applied in syncOnce().
          result.conflicts++;
          state.counters.conflicts++;
          removals.push({ localId: block.id, date: ref.date });
          unlink.push(block.id);
          this.ports.logger.info('Remote event deleted before local edit reached Google', {
            localId: block.id,
          });
          return;
        }
      } else {
        throw err;
      }
    }

    this.recordMapping(state, block.id, event, mapping.calendarId, ref.date, contentHash(block), false);
    result.updated++;
  }

  private async deleteTaskCalendarCopies(
    state: SyncState, deletions: GoogleTaskCalendarDeletion[], result: SyncRunResult
  ): Promise<string | undefined> {
    let warning: string | undefined;
    for (const entry of deletions) {
      const restored = () => Object.values(this.ports.localData.getPlans())
        .some(plan => plan.blocks.some(block => block.id === entry.blockId));
      if (restored()) {
        warning ??= 'A Planner block was restored. Its Google Calendar deletion is paused.';
        continue;
      }
      const mapping = state.mappings[entry.blockId];
      const eventId = mapping?.googleEventId ?? entry.eventId;
      const calendarId = mapping?.calendarId ?? entry.calendarId ?? state.targetCalendarId;
      if (eventId && state.excludedCalendarBlocks?.includes(entry.blockId)) {
        warning ??= 'An older task copy belongs to a different Google Calendar connection. Its deletion is paused.';
        continue;
      }

      try {
        if (eventId) {
          const event = await this.ports.api.getEvent(calendarId, eventId);
          if (event.status !== 'cancelled') {
            if (event.extendedProperties?.private?.controlSync !== '1' ||
                controlBlockIdOf(event) !== entry.blockId || isGoogleTaskRecord(event) || !event.etag) {
              warning ??= 'Control could not verify an older task copy in Google Calendar. Its deletion is still pending.';
              continue;
            }
            if (restored()) continue;
            await this.ports.api.deleteEvent(calendarId, eventId, event.etag);
            result.deleted++;
          }
        }
      } catch (error) {
        if (!isNotFoundError(error)) {
          if (isConflictError(error)) {
            warning ??= 'An older task copy changed in Google Calendar. Control will verify it again before deleting it.';
            continue;
          }
          throw error;
        }
      }

      // Keep the request until the renderer durably commits the acknowledgement.
      const saved = await this.applyToRenderer({
        requestId: this.newRequestId('task-copy-delete'),
        upserts: [], removals: [], acknowledgedTaskCalendarDeletions: [entry],
      });
      if (!saved) throw new FatalSyncError('Could not save the Calendar deletion result. Control will retry.', 'apply_failed');
      if (mapping) delete state.mappings[entry.blockId];
      if (eventId) {
        if (state.googleToLocal[eventId] === entry.blockId) delete state.googleToLocal[eventId];
        state.tombstones.google[eventId] = new Date(this.ports.now()).toISOString();
      }
      this.save(state);
    }
    return warning;
  }

  private async executeDelete(
    state: SyncState,
    op: SyncOp,
    result: SyncRunResult
  ): Promise<void> {
    const mapping = state.mappings[op.localId];
    const calId = op.calendarId || mapping?.calendarId || state.targetCalendarId;
    let gid = op.googleEventId || mapping?.googleEventId;

    if (!gid) {
      const found = await this.findOwnedEvent(state, calId, op.localId).catch(err => {
        // A calendar that is gone has nothing left to delete.
        if (isNotFoundError(err)) return null;
        throw err;
      });
      if (!found) {
        // Nothing remote to delete — state is already consistent.
        if (mapping) {
          delete state.mappings[op.localId];
          delete state.googleToLocal[mapping.googleEventId];
        }
        return;
      }
      gid = found.id;
    }

    try {
      await this.ports.api.deleteEvent(calId, gid);
    } catch (err) {
      // 404/410: already gone — idempotent success.
      if (!isNotFoundError(err)) throw err;
    }

    if (mapping) delete state.mappings[op.localId];
    delete state.googleToLocal[gid];
    const nowIso = new Date(this.ports.now()).toISOString();
    state.tombstones.google[gid] = nowIso;
    state.tombstones.local[op.localId] = nowIso;
    result.deleted++;
  }

  private recordMapping(
    state: SyncState,
    localId: string,
    event: GoogleEventResource,
    calendarId: string,
    date: string,
    hash: string,
    isCreate: boolean
  ): void {
    const existing = state.mappings[localId];
    if (existing && existing.googleEventId !== event.id) {
      delete state.googleToLocal[existing.googleEventId];
    }
    const mapping: EventMapping = {
      localId,
      googleEventId: event.id,
      calendarId,
      date,
      contentHash: hash,
      lastPushedAt: new Date(this.ports.now()).toISOString(),
    };
    const etag = event.etag ?? (event as { etag?: string }).etag;
    if (etag) mapping.etag = etag;
    else if (existing?.etag) mapping.etag = existing.etag;
    if (existing?.lastPulledAt) mapping.lastPulledAt = existing.lastPulledAt;
    state.mappings[localId] = mapping;
    state.googleToLocal[event.id] = localId;
    if (isCreate) state.counters.pushed++;
  }

  private recordOpFailure(state: SyncState, op: SyncOp, err: unknown): void {
    const nowIso = new Date(this.ports.now()).toISOString();
    op.attempts += 1;
    op.updatedAt = nowIso;
    op.lastError = err instanceof Error ? err.message : String(err);

    if (err instanceof GoogleApiError) {
      op.lastErrorCode = err.kind;
      if (err.kind === 'transient' || err.kind === 'rate_limit') {
        const delay = Math.min(800 * 2 ** (op.attempts - 1), MAX_BACKOFF_MS);
        const jitter = Math.floor(Math.random() * 300);
        op.nextAttemptAt = this.ports.now() + delay + jitter;
        this.ports.logger.warn('Retrying sync operation', {
          kind: op.kind,
          attempts: op.attempts,
          error: op.lastError,
        });
        return;
      }
      if (err.kind === 'not_found' || err.kind === 'gone') {
        // Link is stale: drop it so the next reconcile re-creates cleanly.
        const mapping = state.mappings[op.localId];
        if (mapping) {
          delete state.mappings[op.localId];
          delete state.googleToLocal[mapping.googleEventId];
        }
        const delay = Math.min(800 * 2 ** (op.attempts - 1), MAX_BACKOFF_MS);
        op.nextAttemptAt = this.ports.now() + delay;
        return;
      }
      // Validation / permission problems: stop retrying until content changes.
      // Exception: an uncertain create may already exist remotely (the 409
      // arrived after a lost response), so back off and let the next attempt's
      // pre-insert search adopt it instead of giving up.
      if (op.kind === 'create' && op.uncertain) {
        const delay = Math.min(800 * 2 ** (op.attempts - 1), MAX_BACKOFF_MS);
        op.nextAttemptAt = this.ports.now() + delay;
        return;
      }
      op.permanent = true;
      state.lastError = op.lastError;
      state.lastErrorCode = err.kind;
      this.ports.logger.error('Sync operation failed permanently', {
        kind: op.kind,
        error: op.lastError,
        status: err.status,
      });
      return;
    }

    if (isTransientError(err)) {
      op.lastErrorCode = 'transient';
      const delay = Math.min(800 * 2 ** (op.attempts - 1), MAX_BACKOFF_MS);
      op.nextAttemptAt = this.ports.now() + delay + Math.floor(Math.random() * 300);
      return;
    }

    op.permanent = true;
    op.lastErrorCode = 'unknown';
    state.lastError = op.lastError;
    state.lastErrorCode = 'unknown';
  }

  // ── 3. Pull: remote changes → renderer ───────────────────────────────────

  private async pull(
    state: SyncState,
    local: Map<string, BlockRef>,
    defaultMode: { id: string; name: string; icon: string; color: string } | null,
    window: SyncWindow,
    opts: SyncOnceOptions
  ): Promise<PullPlan> {
    const plan: PullPlan = {
      upserts: [],
      removals: [],
      events: new Map(),
      cancelledLocalIds: new Set(),
      cursorWrites: [],
      resynced: false,
    };

    for (const { block, date } of local.values()) {
      if (block.source === 'google' && hasTaskResource(block)) {
        this.removeTaskProjection(state, block, date, plan);
      }
    }
    const { timeMin, timeMax } = window;
    const bounds = { timeMin, timeMax };
    const calendars = Array.from(
      new Set([
        state.targetCalendarId,
        ...Object.values(state.mappings).filter((m) => !m.taskBoundary && window.includes(m.date)).map((m) => m.calendarId),
      ])
    ).filter((c) => !!c);

    const pendingLocalIds = new Set(state.ops.map((o) => o.localId));
    const fullListings = new Map<string, Set<string>>();

    for (const calendarId of calendars) {
      const cursor = state.cursors[calendarId] || {};
      const syncToken = !opts.full && cursor.timeMin === timeMin && cursor.timeMax === timeMax
        ? cursor.syncToken
        : undefined;
      let full = !syncToken;
      let fetched: { items: TaggedEvent[]; nextSyncToken?: string };

      if (syncToken) {
        try {
          fetched = await this.fetchCalendar(calendarId, { syncToken });
        } catch (err) {
          const stale =
            isSyncTokenGone(err) ||
            (err instanceof GoogleApiError && err.status === 400);
          if (!stale) throw err;
          full = true;
          plan.resynced = true;
          this.ports.logger.info('Sync token invalid — performing full re-sync', { calendarId });
          fetched = await this.fetchCalendar(calendarId, bounds);
        }
      } else {
        fetched = await this.fetchCalendar(calendarId, bounds);
      }

      plan.cursorWrites.push({ calendarId, syncToken: fetched.nextSyncToken, full });
      if (full && (opts.full || cursor.syncToken)) {
        fullListings.set(calendarId, new Set(fetched.items.map(({ event }) => event.id)));
      }
      this.followSeries(state, local, fetched.items.map(({ event }) => event));
      for (const tagged of fetched.items) {
        this.classifyEvent(state, local, pendingLocalIds, defaultMode, tagged, plan, window);
      }
    }

    for (const mapping of Object.values(state.mappings)) {
      const seen = fullListings.get(mapping.calendarId);
      if (mapping.taskBoundary || !seen || !window.includes(mapping.date) || seen.has(mapping.googleEventId) || plan.events.has(mapping.localId)) continue;

      // A bounded listing can also omit older or rescheduled events. Check the
      // event directly before deciding that its local copy should be removed.
      let event: GoogleEventResource;
      try {
        event = await this.ports.api.getEvent(mapping.calendarId, mapping.googleEventId);
      } catch (err) {
        if (!isNotFoundError(err)) throw err;
        event = { id: mapping.googleEventId, status: 'cancelled' };
      }
      this.classifyEvent(state, local, pendingLocalIds, defaultMode, { calendarId: mapping.calendarId, event }, plan, window);
    }

    return plan;
  }

  private async fetchCalendar(
    calendarId: string,
    params: { syncToken?: string; timeMin?: string; timeMax?: string }
  ): Promise<{ items: TaggedEvent[]; nextSyncToken?: string }> {
    const items: TaggedEvent[] = [];
    let pageToken: string | undefined;
    let nextSyncToken: string | undefined;
    const seenPages = new Set<string>();
    do {
      const res = await this.ports.api.listEvents(calendarId, {
        syncToken: params.syncToken,
        timeMin: params.timeMin,
        timeMax: params.timeMax,
        pageToken,
        singleEvents: true,
        showDeleted: true,
        maxResults: 250,
      });
      if (items.length + res.items.length > 100_000 || (res.nextPageToken && seenPages.has(res.nextPageToken))) {
        throw new Error('Invalid or oversized event listing.');
      }
      if (res.nextPageToken) seenPages.add(res.nextPageToken);
      for (const event of res.items) items.push({ calendarId, event });
      pageToken = res.nextPageToken;
      if (!pageToken && res.nextSyncToken) nextSyncToken = res.nextSyncToken;
    } while (pageToken);
    return { items, nextSyncToken };
  }

  /**
   * An event that starts repeating in Google is replaced by one event per
   * repeat, all naming the same block. The block follows the repeat on its own
   * day; the others are imported as events of their own. When the event stops
   * repeating, the block follows the original again.
   */
  private followSeries(state: SyncState, local: Map<string, BlockRef>, events: GoogleEventResource[]): void {
    const follow = (blockId: string, eventId: string) => {
      const mapping = state.mappings[blockId];
      if (mapping) {
        if (state.googleToLocal[mapping.googleEventId] === blockId) delete state.googleToLocal[mapping.googleEventId];
        mapping.googleEventId = eventId;
        delete mapping.etag;
      }
      state.googleToLocal[eventId] = blockId;
    };
    const repeats = new Map<string, GoogleEventResource[]>();
    for (const event of events) {
      const blockId = controlBlockIdOf(event);
      const ref = blockId ? local.get(blockId) : undefined;
      if (!blockId || !ref || isTaskBlock(ref.block) || event.status === 'cancelled') continue;
      const mapped = state.mappings[blockId]?.googleEventId;
      if (event.recurringEventId) {
        if (!mapped || mapped === event.recurringEventId) repeats.set(blockId, [...(repeats.get(blockId) ?? []), event]);
      } else if (mapped?.startsWith(`${event.id}_`)) follow(blockId, event.id);
    }
    for (const [blockId, found] of repeats) {
      const date = local.get(blockId)!.date;
      const byDate = found.sort((a, b) => (googleEventDate(a) ?? '').localeCompare(googleEventDate(b) ?? ''));
      follow(blockId, (byDate.find(event => googleEventDate(event) === date) ?? byDate[0]).id);
    }
  }

  private classifyEvent(
    state: SyncState,
    local: Map<string, BlockRef>,
    pendingLocalIds: Set<string>,
    defaultMode: { id: string; name: string; icon: string; color: string } | null,
    tagged: TaggedEvent,
    plan: PullPlan,
    window: SyncWindow
  ): void {
    const { calendarId, event } = tagged;
    if (!event?.id) return;
    if (state.tombstones.google[event.id]) return;

    let controlId = controlBlockIdOf(event);
    let knownId: string | undefined = state.googleToLocal[event.id];
    const owner = controlId ? state.mappings[controlId] : undefined;
    const ownerBlock = controlId ? local.get(controlId)?.block : undefined;
    if (controlId && !owner?.taskBoundary && !(ownerBlock && isTaskBlock(ownerBlock))) {
      // Another repeat of the same event, or the original it was split from.
      const elsewhere = owner && owner.googleEventId !== event.id;
      if (event.recurringEventId && knownId === controlId && elsewhere) knownId = undefined;
      if (event.recurringEventId || (event.status === 'cancelled' && elsewhere)) controlId = undefined;
    }
    const localId = knownId || (controlId && !state.excludedCalendarBlocks?.includes(controlId) ? controlId : undefined);
    const mapping = localId ? state.mappings[localId] : undefined;
    const existing = localId ? local.get(localId) : undefined;
    if (isGoogleTaskRecord(event)) {
      if (existing?.block.source === 'google') this.removeTaskProjection(state, existing.block, existing.date, plan);
      return;
    }
    if (existing && isTaskBlock(existing.block)) {
      if (!mapping && controlId === existing.block.id) {
        state.mappings[existing.block.id] = {
          localId: existing.block.id, googleEventId: event.id, calendarId, date: existing.date,
          contentHash: null, taskBoundary: true,
        };
        state.googleToLocal[event.id] = existing.block.id;
      }
      return;
    }
    if (mapping?.taskBoundary || (localId && plan.cancelledLocalIds.has(localId))) return;
    if (localId && state.tombstones.local[localId] && !local.has(localId)) return;

    // Remote deletion of a mapped event.
    if (event.status === 'cancelled') {
      if (!localId || !window.includes(existing?.date ?? mapping?.date ?? googleEventDate(event))) return;
      if (existing) {
        plan.removals.push({ localId, date: existing.date });
        plan.cancelledLocalIds.add(localId);
      } else if (mapping) {
        // Mapping exists but the block is already gone locally — just unlink.
        plan.cancelledLocalIds.add(localId);
      } else if (controlId) {
        plan.cancelledLocalIds.add(controlId);
      }
      return;
    }
    // An event that Control already shows is followed to any day it moves to.
    if (!existing && !window.includes(googleEventDate(event))) return;

    // A local op is pending for this block → local wins; the remote change is
    // superseded by our outgoing push (documented conflict policy).
    if (localId && pendingLocalIds.has(localId)) return;

    if (existing) {
      if (!window.includes(existing.date) && mapping?.contentHash !== contentHash(existing.block)) return;
      const block = googleEventToBlock(event, { defaultMode, existing: existing.block });
      const rebuiltHash = contentHash(block);

      const endMoved = mapping?.contentHash === contentHash(existing.block) && trueEndDiffers(existing.block, block);
      if (mapping && mapping.contentHash === rebuiltHash && !endMoved) {
        // Mirrored content already in sync (any etag drift is cosmetic).
        mapping.etag = event.etag ?? mapping.etag;
        mapping.lastPulledAt = new Date(this.ports.now()).toISOString();
        return;
      }

      plan.upserts.push({
        localId: existing.block.id, date: block.date, block, expectedExisting: true,
        // What the merge started from, so that edits made since then are not lost.
        expected: { ...existing.block, date: existing.date },
      });
      plan.events.set(existing.block.id, { calendarId, event });
      return;
    }

    // New remote event → import as a block.
    const block = googleEventToBlock(event, { defaultMode });
    if (state.excludedCalendarBlocks) {
      block.id = `gcal-${createHash('sha256').update(JSON.stringify([state.accountId, calendarId, event.id])).digest('hex')}`;
    }
    if (local.has(block.id)) return;
    plan.upserts.push({ localId: block.id, date: block.date, block });
    plan.events.set(block.id, { calendarId, event });
  }

  private removeTaskProjection(state: SyncState, block: ScheduleBlock, date: string, plan: PullPlan): void {
    if (isTaskBlock(block) || plan.cancelledLocalIds.has(block.id)) return;
    const hash = state.mappings[block.id]?.contentHash;
    if (hash && hash !== contentHash(block)) return;
    plan.removals.push({ localId: block.id, date });
    plan.cancelledLocalIds.add(block.id);
  }

  /**
   * Runs after the renderer confirmed the changes were saved: advances sync
   * tokens, refreshes mappings and imports counters.
   */
  private finalizePull(state: SyncState, plan: PullPlan, window: SyncWindow): void {
    const nowIso = new Date(this.ports.now()).toISOString();

    for (const write of plan.cursorWrites) {
      const cursor = state.cursors[write.calendarId] || {};
      if (write.full) {
        cursor.lastFullSyncAt = nowIso;
        cursor.timeMin = window.timeMin;
        cursor.timeMax = window.timeMax;
        state.lastFullSyncAt = nowIso;
      } else {
        cursor.lastIncrementalAt = nowIso;
      }
      if (write.syncToken) cursor.syncToken = write.syncToken;
      else delete cursor.syncToken;
      state.cursors[write.calendarId] = cursor;
    }

    for (const upsert of plan.upserts) {
      const tagged = plan.events.get(upsert.localId);
      if (!tagged) continue;
      const isNew = !state.mappings[upsert.localId];
      const mapping: EventMapping = {
        localId: upsert.localId,
        googleEventId: tagged.event.id,
        calendarId: tagged.calendarId,
        date: upsert.date,
        contentHash: contentHash(upsert.block),
        lastPulledAt: nowIso,
      };
      if (tagged.event.etag) mapping.etag = tagged.event.etag;
      const prev = state.mappings[upsert.localId];
      if (prev?.lastPushedAt) mapping.lastPushedAt = prev.lastPushedAt;
      state.mappings[upsert.localId] = mapping;
      state.googleToLocal[tagged.event.id] = upsert.localId;
      if (isNew) state.counters.imported++;
    }

    for (const localId of plan.cancelledLocalIds) {
      const mapping = state.mappings[localId];
      if (mapping) {
        delete state.googleToLocal[mapping.googleEventId];
        state.tombstones.google[mapping.googleEventId] = nowIso;
        delete state.mappings[localId];
      }
      state.tombstones.local[localId] = nowIso;
    }
    state.ops = state.ops.filter((op) => !plan.cancelledLocalIds.has(op.localId));
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private async applyToRenderer(mutations: GoogleApplyMutations): Promise<boolean> {
    try {
      const res = await this.ports.localData.apply(mutations);
      if (res?.success) return true;
      this.ports.logger.warn('Renderer rejected sync changes', { error: res?.error });
      return false;
    } catch (err) {
      this.ports.logger.warn('Renderer apply failed', {
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  /** Null only when every calendar answered. "Could not check" must never look like "deleted". */
  private async findOwnedEvent(
    state: SyncState,
    preferredCalendar: string,
    blockId: string
  ): Promise<GoogleEventResource | null> {
    const calendars = Array.from(
      new Set([preferredCalendar, state.targetCalendarId])
    ).filter((c) => !!c);
    let failure: unknown;
    for (const cal of calendars) {
      try {
        const found = await this.ports.api.findEventByControlBlockId(cal, blockId);
        if (found) return found;
      } catch (err) {
        if (isAuthError(err)) throw err;
        failure ??= err;
        this.ports.logger.warn('Lookup by controlBlockId failed', {
          calendarId: cal,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    if (failure) throw failure;
    return null;
  }

  private snapshotLocal(state: SyncState): Map<string, BlockRef> {
    const map = new Map<string, BlockRef>();
    const plans = this.ports.localData.getPlans();
    const excluded = new Set(state.excludedCalendarBlocks);
    for (const plan of Object.values(plans || {})) {
      if (!plan) continue;
      for (const block of plan.blocks || []) {
        if (!block?.id || excluded.has(block.id)) continue;
        map.set(block.id, { block, date: block.date || plan.date });
      }
    }
    return map;
  }

  private save(state: SyncState): void {
    if (!this.ports.stateStore.save(state)) {
      throw new FatalSyncError('Control could not save Google sync state. Sync is paused for this run.', 'state_storage');
    }
    this.ports.onStateSaved?.(state);
  }

  private newRequestId(prefix: string): string {
    return `${prefix}-${this.ports.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  }
}
