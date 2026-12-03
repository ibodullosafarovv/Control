import { createHash } from 'node:crypto';
import { googleTaskListOption } from '../ipcModels';
import { bounded, calendarId, date, id, list, num, safeKey } from '../validation';
import { readText, atomicText } from '../safeFiles';
import { open, seal } from '../secureJson';
import type { Cipher } from './credentials';
import * as fs from 'fs';
import * as path from 'path';
import {
  CalendarSyncCursor,
  EventMapping,
  SyncOp,
  SyncState,
  SyncStateStorePort,
  SYNC_STATE_VERSION,
  emptySyncState,
} from './types';

/**
 * Durable sync state (~/.control-app/google-sync/state.json).
 *
 * Everything needed to resume after a crash/restart lives here: mappings,
 * per-calendar sync tokens, the pending operation queue and tombstones.
 * Writes are atomic (tmp file + rename) so a crash never leaves a torn file.
 */

export interface StateStoreOptions {
  now?: () => number;
  /**
   * OS cipher. When set, state is stored encrypted and is never written in
   * plaintext; legacy plaintext files are re-saved encrypted. Without a cipher
   * (tests) state is plain JSON.
   */
  cipher?: Cipher;
}

export class StateStorageError extends Error {
  constructor() {
    super('Control could not save Google sync data because the operating system could not encrypt it.');
    this.name = 'StateStorageError';
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Migrate older state files forward, preserving whatever data exists. */
export function migrateState(raw: unknown): SyncState {
  const base = emptySyncState();
  if (!isRecord(raw) || !bounded(raw)) return base;

  const version = typeof raw.version === 'number' ? raw.version : 1;
  const state: SyncState = {
    ...base,
    version: SYNC_STATE_VERSION,
    targetCalendarId:
      calendarId(raw.targetCalendarId)
        ? raw.targetCalendarId
        : base.targetCalendarId,
    cursors: {},
    mappings: {},
    googleToLocal: {},
    ops: [],
    tombstones: { local: {}, google: {} },
    counters: { ...base.counters },
  };

  if (id(raw.accountId)) state.accountId = raw.accountId;
  if (typeof raw.calendarEnabled === 'boolean') state.calendarEnabled = raw.calendarEnabled;
  if (list(id)(raw.excludedCalendarBlocks)) state.excludedCalendarBlocks = raw.excludedCalendarBlocks;
  if (typeof raw.tasksEnabled === 'boolean') state.tasksEnabled = raw.tasksEnabled;
  if (list(calendarId)(raw.taskListIds)) state.taskListIds = raw.taskListIds;
  if (list(googleTaskListOption)(raw.taskLists)) state.taskLists = raw.taskLists;
  if (num(raw.taskRetryAt)) state.taskRetryAt = raw.taskRetryAt;
  if (typeof raw.lastTasksSyncedAt === 'string') state.lastTasksSyncedAt = raw.lastTasksSyncedAt;
  if (typeof raw.connectedAt === 'string') state.connectedAt = raw.connectedAt;
  if (typeof raw.userEmail === 'string') state.userEmail = raw.userEmail;
  if (typeof raw.lastSyncedAt === 'string') state.lastSyncedAt = raw.lastSyncedAt;
  if (typeof raw.lastFullSyncAt === 'string') state.lastFullSyncAt = raw.lastFullSyncAt;
  if (typeof raw.lastError === 'string') state.lastError = raw.lastError;
  if (typeof raw.lastErrorCode === 'string') state.lastErrorCode = raw.lastErrorCode;

  if (isRecord(raw.cursors)) {
    for (const [cal, cur] of Object.entries(raw.cursors)) {
      if (!isRecord(cur)) continue;
      const c: CalendarSyncCursor = {};
      if (typeof cur.syncToken === 'string') c.syncToken = cur.syncToken;
      if (typeof cur.lastFullSyncAt === 'string') c.lastFullSyncAt = cur.lastFullSyncAt;
      if (typeof cur.lastIncrementalAt === 'string') c.lastIncrementalAt = cur.lastIncrementalAt;
      if (typeof cur.timeMin === 'string') c.timeMin = cur.timeMin;
      if (typeof cur.timeMax === 'string') c.timeMax = cur.timeMax;
      state.cursors[cal] = c;
    }
  }

  if (isRecord(raw.mappings)) {
    for (const [localId, m] of Object.entries(raw.mappings)) {
      if (!isRecord(m)) continue;
      if (!calendarId(m.googleEventId) || !safeKey(localId)) continue;
      const mapping: EventMapping = {
        localId,
        googleEventId: m.googleEventId,
        calendarId: calendarId(m.calendarId) && m.calendarId ? m.calendarId : state.targetCalendarId,
        contentHash: typeof m.contentHash === 'string' ? m.contentHash : null,
      };
      if (m.taskBoundary === true) mapping.taskBoundary = true;
      if (typeof m.etag === 'string') mapping.etag = m.etag;
      if (date(m.date)) mapping.date = m.date;
      if (typeof m.lastPushedAt === 'string') mapping.lastPushedAt = m.lastPushedAt;
      if (typeof m.lastPulledAt === 'string') mapping.lastPulledAt = m.lastPulledAt;
      state.mappings[localId] = mapping;
      state.googleToLocal[mapping.googleEventId] = localId;
    }
  }

  if (Array.isArray(raw.ops)) {
    for (const op of raw.ops) {
      if (!isRecord(op)) continue;
      if (typeof op.id !== 'string' || typeof op.localId !== 'string' || !safeKey(op.localId) ||
          (op.googleEventId !== undefined && !calendarId(op.googleEventId)) ||
          (op.calendarId !== undefined && !calendarId(op.calendarId))) continue;
      if (op.kind !== 'create' && op.kind !== 'update' && op.kind !== 'delete') continue;
      const migrated: SyncOp = {
        id: op.id,
        kind: op.kind,
        localId: op.localId,
        attempts: typeof op.attempts === 'number' ? op.attempts : 0,
        nextAttemptAt: typeof op.nextAttemptAt === 'number' ? op.nextAttemptAt : 0,
        createdAt: typeof op.createdAt === 'string' ? op.createdAt : new Date().toISOString(),
        updatedAt: typeof op.updatedAt === 'string' ? op.updatedAt : new Date().toISOString(),
      };
      if (typeof op.hash === 'string') migrated.hash = op.hash;
      if (typeof op.googleEventId === 'string') migrated.googleEventId = op.googleEventId;
      if (typeof op.calendarId === 'string') migrated.calendarId = op.calendarId;
      if (date(op.date)) migrated.date = op.date;
      if (typeof op.lastError === 'string') migrated.lastError = op.lastError;
      if (typeof op.lastErrorCode === 'string') migrated.lastErrorCode = op.lastErrorCode;
      if (op.permanent === true) migrated.permanent = true;
      if (op.uncertain === true) migrated.uncertain = true;
      state.ops.push(migrated);
    }
  }

  if (isRecord(raw.tombstones)) {
    if (isRecord(raw.tombstones.local)) {
      for (const [id, at] of Object.entries(raw.tombstones.local)) {
        if (typeof at === 'string') state.tombstones.local[id] = at;
      }
    }
    if (isRecord(raw.tombstones.google)) {
      for (const [id, at] of Object.entries(raw.tombstones.google)) {
        if (typeof at === 'string') state.tombstones.google[id] = at;
      }
    }
  }

  if (isRecord(raw.counters)) {
    if (typeof raw.counters.imported === 'number') state.counters.imported = raw.counters.imported;
    if (typeof raw.counters.pushed === 'number') state.counters.pushed = raw.counters.pushed;
    if (typeof raw.counters.conflicts === 'number') state.counters.conflicts = raw.counters.conflicts;
  }

  // Version bump sanity: unknown future versions are read best-effort above.
  void version;
  return state;
}

export class SyncStateStore implements SyncStateStorePort {
  private cache: SyncState | null = null;
  private readonly now: () => number;
  private readonly cipher?: Cipher;
  /** The file exists but cannot be decrypted; never overwrite it. */
  private locked = false;

  constructor(
    private readonly filePath: string,
    private readonly opts: StateStoreOptions = {}
  ) {
    this.now = opts.now ?? (() => Date.now());
    this.cipher = opts.cipher;
  }

  /** True when an existing state file could not be decrypted. */
  get unreadable(): boolean {
    this.load();
    return this.locked;
  }

  load(): SyncState {
    if (this.cache) return this.cache;
    try {
      if (fs.existsSync(this.filePath)) {
        const text = readText(this.filePath, 32 * 1024 * 1024);
        if (!this.cipher) {
          this.cache = migrateState(JSON.parse(text));
          return this.cache;
        }
        const opened = open(this.cipher, text);
        if (opened.status === 'ok' || opened.status === 'plain') {
          this.cache = migrateState(opened.value);
          if (opened.status === 'plain') {
            // Legacy plaintext: encrypt it now, or leave it untouched if we cannot.
            const sealed = seal(this.cipher, this.cache);
            if (sealed) atomicText(this.filePath, sealed);
          }
          return this.cache;
        }
        this.locked = true;
        console.warn(`[gcal] Sync state is ${opened.status}; it will not be changed.`);
      }
    } catch (err) {
      console.warn('[gcal] Failed to load sync state, starting fresh:', err instanceof Error ? err.message : err);
    }
    this.cache = emptySyncState();
    return this.cache;
  }

  private serialize(state: SyncState): string {
    if (!this.cipher) return JSON.stringify(state);
    if (this.locked) throw new StateStorageError();
    const sealed = seal(this.cipher, state);
    if (!sealed) throw new StateStorageError();
    return sealed;
  }

  save(state: SyncState): void {
    this.cache = state;
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      atomicText(this.filePath, this.serialize(state));
    } catch (err) {
      console.error('[gcal] Failed to persist sync state:', err instanceof Error ? err.message : err);
    }
  }

  /** Account and consent state must reach disk before any request can use it. */
  commit(state: SyncState): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    atomicText(this.filePath, this.serialize(state));
    this.cache = state;
  }

  forAccount(accountId: string): SyncStateStore {
    const key = createHash('sha256').update(accountId).digest('hex');
    return new SyncStateStore(path.join(path.dirname(this.filePath), `account-${key}.json`), this.opts);
  }

  /** Delete this state file and every per-account archive beside it. */
  removeAll(): void {
    const dir = path.dirname(this.filePath);
    const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    for (const name of names) {
      if (name === path.basename(this.filePath) || /^account-[0-9a-f]{64}\.json$/.test(name)) {
        fs.rmSync(path.join(dir, name), { force: true });
      }
    }
    this.cache = null;
    this.locked = false;
  }

  /** In-memory only (tests / transient previews). */
  static inMemory(initial?: SyncState): SyncStateStorePort & { state: SyncState } {
    let state = initial ?? emptySyncState();
    return {
      get state() {
        return state;
      },
      load: () => state,
      save: (s) => {
        state = s;
      },
    };
  }
}

/** Prune tombstones older than `maxAgeMs` so the state file cannot grow forever. */
export function pruneTombstones(state: SyncState, nowMs: number, maxAgeMs = 7 * 24 * 3600 * 1000): void {
  for (const bucket of [state.tombstones.local, state.tombstones.google] as Array<Record<string, string>>) {
    for (const [id, at] of Object.entries(bucket)) {
      const ts = Date.parse(at);
      if (!Number.isFinite(ts) || nowMs - ts > maxAgeMs) delete bucket[id];
    }
  }
}
