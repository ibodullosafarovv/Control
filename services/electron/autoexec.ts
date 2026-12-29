import { atomicText, readText } from './safeFiles';
import { bool, dictionary, literal, num, optional, shape, str } from './validation';
import { validatedHandle } from './validatedIpc';
import { BrowserWindow, Notification, powerMonitor } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import {
  AutoExecEndRequest,
  AutoExecEndResult,
  AutoExecOccurrence,
  AutoExecStartRequest,
  AutoExecStartResult,
  AutoExecStatus,
  ControlAppData,
} from '../../src/desktop/types';
import {
  DEFAULT_NOTIFY_LEAD_MINUTES,
  RECONCILE_INTERVAL_MS,
  RECORD_TTL_MS,
  computeOccurrences,
  dayStrOf,
  dueActions,
  getAutoExecSettings,
  missedSkipReason,
  pruneKeys,
  reminderBody,
  reminderEntryBody,
  type PolicyOccurrence,
  type StoredOccurrence,
} from '../../src/desktop/services/autoExecPolicy';
import { DATA_DIR } from './platform';

export const AUTOEXEC_CHANNELS = {
  getStatus: 'control:autoExec:getStatus',
  notifyStatus: 'control:autoExec:notifyStatus',
  startPush: 'control:autoExec:start',
  startReply: 'control:autoExec:startResult',
  endPush: 'control:autoExec:end',
  endReply: 'control:autoExec:endResult',
} as const;

const ROUND_TRIP_TIMEOUT_MS = 20_000;
const STATE_VERSION = 1;

interface AutoExecStateFile {
  version: number;
  records: Record<string, StoredOccurrence>;
}

export interface AutoExecServiceOptions {
  /** Currently controlled app window (source of renderer round-trips). */
  getWindow(): BrowserWindow | null;
  /** Fresh persisted app data (plans, modes, settings). */
  getData(): ControlAppData;
  /** Directory for the execution state file. Defaults to ~/.control-app. */
  dataDir?: string;
  /** True while recovered data waits for the person to confirm it. */
  paused?(): boolean;
  /** Bring the app to the foreground (notification click). */
  showWindow(): void;
}

const log = {
  info: (msg: string, meta?: unknown) => console.log(`[autoexec] ${msg}`, meta ?? ''),
  warn: (msg: string, meta?: unknown) => console.warn(`[autoexec] ${msg}`, meta ?? ''),
};

/**
 * Persistent study-day execution scheduler (main process).
 *
 * Survives hidden windows and menu-bar mode: it reads plans/modes/settings
 * straight from the data store, fires absolute-timestamp timers, sends native
 * Notifications, and asks the renderer to start/end control sessions through a
 * request/reply round-trip (the renderer stays authoritative: an active
 * manual session always wins). Branching rules live in
 * `src/services/autoExecPolicy.ts` (unit-tested); this class only executes.
 *
 * Explicitly NOT covered: fully-terminated execution (macOS cannot wake a
 * quit app without a login item, and even that only launches on login).
 */
const WINDOW_UNAVAILABLE = 'The app window is not available.';

export class AutoExecService {
  private readonly dataDir: string;
  private ipcRegistered = false;
  private started = false;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private wakeupTimer: ReturnType<typeof setTimeout> | null = null;
  private reconcileTimer: ReturnType<typeof setTimeout> | null = null;
  private reconciling = false;
  private readonly inflight = new Set<string>();
  private readonly waiters = new Map<
    string,
    | { kind: 'start'; resolve: (r: AutoExecStartResult) => void; timer: ReturnType<typeof setTimeout> }
    | { kind: 'end'; resolve: (r: AutoExecEndResult) => void; timer: ReturnType<typeof setTimeout> }
  >();

  constructor(private readonly opts: AutoExecServiceOptions) {
    this.dataDir = opts.dataDir ?? DATA_DIR;
  }

  // ── State file ─────────────────────────────────────────────────────────────

  private statePath(): string {
    return path.join(this.dataDir, 'autoexec', 'state.json');
  }

  private loadRecords(): Record<string, StoredOccurrence> {
    try {
      const file = this.statePath();
      if (!fs.existsSync(file)) return {};
      const parsed: unknown = JSON.parse(readText(file, 8 * 1024 * 1024));
      const record = shape<StoredOccurrence>({
        scheduledEnd: optional(shape({ blockId: str, date: str, endAtMs: num })),
        notifiedAt: optional(str), startedAt: optional(str), endedAt: optional(str), skippedAt: optional(str),
        skipReason: optional(str), error: optional(str), blockingEnforced: optional(bool), blockingError: optional(str),
      });
      return shape<AutoExecStateFile>({ version: literal(1), records: dictionary(record) })(parsed) ? parsed.records : {};
    } catch (err) {
      log.warn('Failed to read execution state, starting fresh', err instanceof Error ? err.message : err);
      return {};
    }
  }

  private saveRecords(records: Record<string, StoredOccurrence>): void {
    try {
      const dir = path.dirname(this.statePath());
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      atomicText(this.statePath(), JSON.stringify({ version: STATE_VERSION, records }));
    } catch (err) {
      log.warn('Failed to persist execution state', err instanceof Error ? err.message : err);
    }
  }

  // ── IPC ────────────────────────────────────────────────────────────────────

  registerIpc(): void {
    if (this.ipcRegistered) return;
    this.ipcRegistered = true;

    validatedHandle(AUTOEXEC_CHANNELS.getStatus, (date?: string) => this.getStatus(date));
    validatedHandle(AUTOEXEC_CHANNELS.notifyStatus, () => ({
      supported: Notification.isSupported(),
    }));
    validatedHandle(
      AUTOEXEC_CHANNELS.startReply,
      (result: AutoExecStartResult, requestId: string) => {
        const waiter = this.waiters.get(requestId);
        if (!waiter || waiter.kind !== 'start' || !requestId.startsWith('start-')) return false;
        this.waiters.delete(requestId);
        clearTimeout(waiter.timer);
        waiter.resolve(result);
        return true;
      }
    );
    validatedHandle(
      AUTOEXEC_CHANNELS.endReply,
      (result: AutoExecEndResult, requestId: string) => {
        const waiter = this.waiters.get(requestId);
        if (!waiter || waiter.kind !== 'end' || !requestId.startsWith('end-')) return false;
        this.waiters.delete(requestId);
        clearTimeout(waiter.timer);
        waiter.resolve(result);
        return true;
      }
    );
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  start(): void {
    if (this.started) return;
    this.started = true;
    try {
      powerMonitor.on('suspend', () => {
        log.info('System suspend — clearing wakeup timer');
        if (this.wakeupTimer) clearTimeout(this.wakeupTimer);
        this.wakeupTimer = null;
      });
      powerMonitor.on('resume', () => {
        log.info('System resume — reconciling');
        this.requestReconcile('resume', 1000);
      });
    } catch (err) {
      log.warn('powerMonitor unavailable', err instanceof Error ? err.message : err);
    }
    this.intervalTimer = setInterval(() => this.requestReconcile('interval', 0), RECONCILE_INTERVAL_MS);
    this.requestReconcile('startup', 4000);
  }

  stop(): void {
    if (this.intervalTimer) clearInterval(this.intervalTimer);
    if (this.wakeupTimer) clearTimeout(this.wakeupTimer);
    if (this.reconcileTimer) clearTimeout(this.reconcileTimer);
    this.intervalTimer = null;
    this.wakeupTimer = null;
    this.reconcileTimer = null;
    for (const [, waiter] of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.resolve({ success: false, error: 'Application is shutting down.' });
    }
    this.waiters.clear();
    this.inflight.clear();
  }

  /** Renderer saved data (plans/settings may have changed) — reconcile soon. */
  onLocalDataSaved(): void {
    this.requestReconcile('save', 1500);
  }

  private requestReconcile(_reason: string, delayMs: number): void {
    if (!this.started) return;
    if (this.reconcileTimer) clearTimeout(this.reconcileTimer);
    this.reconcileTimer = setTimeout(() => {
      this.reconcileTimer = null;
      if (this.opts.paused?.()) return;
      void this.reconcile().catch((err) => {
        log.warn('Reconcile crashed', err instanceof Error ? err.message : err);
      });
    }, Math.max(0, delayMs));
  }

  // ── Status ─────────────────────────────────────────────────────────────────

  getStatus(date?: string): AutoExecStatus {
    const data = this.safeGetData();
    const { enabled, notifyLeadMinutes } = getAutoExecSettings(data);
    const now = Date.now();
    const records = this.loadRecords();
    const target = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : dayStrOf(now);
    const occurrences: AutoExecOccurrence[] = computeOccurrences(data, now)
      .filter((o) => o.date === target)
      .map((o) => this.toPublic(o, records[o.key]));
    return {
      enabled,
      notifyLeadMinutes,
      notificationsSupported: Notification.isSupported(),
      now: new Date(now).toISOString(),
      occurrences,
    };
  }

  private toPublic(occ: PolicyOccurrence, rec: StoredOccurrence | undefined): AutoExecOccurrence {
    let state: AutoExecOccurrence['state'] = 'pending';
    if (rec?.skippedAt) state = 'skipped';
    else if (rec?.error) state = 'failed';
    else if (rec?.startedAt && rec?.endedAt) state = 'completed';
    else if (rec?.startedAt) state = this.inflight.has(`end:${occ.key}`) ? 'completed' : 'running';
    else if (rec?.notifiedAt) state = 'notified';
    else if (this.inflight.has(`start:${occ.key}`)) state = 'starting';
    return {
      key: occ.key,
      blockId: occ.blockId,
      date: occ.date,
      title: occ.title,
      startTime: occ.startTime,
      endTime: occ.endTime,
      modeId: occ.modeId,
      kind: occ.kind,
      state,
      notifiedAt: rec?.notifiedAt,
      startedAt: rec?.startedAt,
      endedAt: rec?.endedAt,
      skippedAt: rec?.skippedAt,
      skipReason: rec?.skipReason,
      error: rec?.error,
      blockingEnforced: rec?.blockingEnforced,
      blockingError: rec?.blockingError,
    };
  }

  private safeGetData(): ControlAppData {
    try {
      return this.opts.getData();
    } catch (err) {
      log.warn('Failed to read app data', err instanceof Error ? err.message : err);
      return { modes: [], sessions: [], tasks: [], activeSession: null, settings: {} as ControlAppData['settings'], plans: {} };
    }
  }

  // ── Reconcile ──────────────────────────────────────────────────────────────

  private async reconcile(): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const data = this.safeGetData();
      const { enabled, reminders, notifyLeadMinutes } = getAutoExecSettings(data);
      const now = Date.now();
      const running = this.loadRecords();

      // Finish runs against the deadline recorded at start, even if the plan moved or automation was disabled.
      for (const [key, record] of Object.entries(running)) {
        if (record.startedAt && !record.endedAt && record.scheduledEnd && record.scheduledEnd.endAtMs <= now) {
          await this.executeEnd(key, record.scheduledEnd);
        }
      }

      if (!enabled && !reminders) {
        this.armWakeup();
        return;
      }

      const currentData = this.safeGetData();
      const reconciledAt = Date.now();
      const occs = computeOccurrences(currentData, reconciledAt);
      const liveKeys = new Set(occs.map((o) => o.key));
      const records = this.loadRecords();
      const pruned = pruneKeys(records, liveKeys, reconciledAt);
      for (const key of pruned) delete records[key];

      // Terminal-skips for occurrences that can never run (sleep/off/quit gaps).
      let dirty = pruned.length > 0;
      for (const occ of enabled ? occs : []) {
        const rec = records[occ.key];
        if (rec?.skippedAt || rec?.startedAt || rec?.error) continue;
        const reason = missedSkipReason(occ, rec, reconciledAt);
        if (reason) {
          records[occ.key] = { ...(rec || {}), skippedAt: new Date(reconciledAt).toISOString(), skipReason: reason };
          dirty = true;
        }
      }

      // Notifications (at most once, never stale).
      const finished = new Set(currentData.tasks?.filter(task => task.completed)
        .flatMap(task => task.sourceId ? [task.id, task.sourceId] : [task.id]));
      for (const occ of reminders ? occs : []) {
        const rec = records[occ.key];
        if (finished.has(occ.taskId ?? occ.blockId)) continue;
        if (!dueActions(occ, rec, reconciledAt).includes('notify')) continue;
        const activeTaskId = currentData.activeSession?.activeTaskId;
        if (!occ.taskId || !activeTaskId || occ.taskId !== activeTaskId) {
          this.sendNotification(occ, notifyLeadMinutes);
        }
        records[occ.key] = { ...(rec || {}), notifiedAt: new Date(reconciledAt).toISOString() };
        dirty = true;
      }

      if (dirty) this.saveRecords(records);
      if (!enabled) {
        this.armWakeup();
        return;
      }

      // Older execution records derive their deadline from the original block.
      const afterStart = this.loadRecords();
      for (const occ of occs) {
        if (afterStart[occ.key]?.scheduledEnd || !dueActions(occ, afterStart[occ.key], Date.now()).includes('end')) continue;
        await this.executeEnd(occ.key, { blockId: occ.blockId, date: occ.date });
      }

      const current = this.loadRecords();
      const due = occs.filter(occ => dueActions(occ, current[occ.key], Date.now()).includes('start'));
      for (const [index, occ] of due.entries()) {
        const result = await this.executeStart(occ);
        if (result.error === WINDOW_UNAVAILABLE) break;
        if (result.success && !result.started && result.reason !== 'session-active') continue;
        const latest = this.loadRecords();
        for (const skipped of due.slice(index + 1)) {
          latest[skipped.key] = {
            ...latest[skipped.key], skippedAt: new Date().toISOString(), skipReason: 'schedule-conflict',
          };
        }
        if (index + 1 < due.length) this.saveRecords(latest);
        break;
      }

      this.armWakeup();
    } finally {
      this.reconciling = false;
    }
  }

  private armWakeup(): void {
    if (this.wakeupTimer) clearTimeout(this.wakeupTimer);
    this.wakeupTimer = null;
    const data = this.safeGetData();
    const { enabled, reminders } = getAutoExecSettings(data);
    const now = Date.now();
    const records = this.loadRecords();
    let next: number | null = null;
    for (const record of Object.values(records)) {
      const end = record.scheduledEnd?.endAtMs;
      if (record.startedAt && !record.endedAt && end !== undefined && end > now) {
        next = next === null ? end : Math.min(next, end);
      }
    }
    for (const occ of enabled || reminders ? computeOccurrences(data, now) : []) {
      const rec = records[occ.key];
      if (reminders && !rec?.notifiedAt && occ.notifyAtMs > now) {
        next = next === null ? occ.notifyAtMs : Math.min(next, occ.notifyAtMs);
      }
      if (enabled && !rec?.startedAt && !rec?.skippedAt && occ.startAtMs > now) {
        next = next === null ? occ.startAtMs : Math.min(next, occ.startAtMs);
      }
      if (enabled && rec?.startedAt && !rec.endedAt && !rec.scheduledEnd && occ.endAtMs > now) {
        next = next === null ? occ.endAtMs : Math.min(next, occ.endAtMs);
      }
    }
    if (next === null) return;
    const delay = Math.max(0, Math.min(next - now, 2_147_483_647));
    this.wakeupTimer = setTimeout(() => {
      this.wakeupTimer = null;
      void this.reconcile().catch((err) => {
        log.warn('Wakeup reconcile crashed', err instanceof Error ? err.message : err);
      });
    }, delay);
    if (this.wakeupTimer.unref) this.wakeupTimer.unref();
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  private sendNotification(occ: PolicyOccurrence, leadMinutes: number): void {
    try {
      if (!Notification.isSupported()) {
        log.warn('Notifications not supported on this system — reminder skipped', { key: occ.key });
        return;
      }
      const isReminder = occ.kind === 'reminder';
      const note = new Notification({
        title: isReminder ? 'Control — reminder' : 'Control — upcoming control session',
        body: isReminder ? reminderEntryBody(occ.title, leadMinutes) : reminderBody(occ.title, leadMinutes),
      });
      note.on('click', () => {
        try {
          this.opts.showWindow();
        } catch (err) {
          log.warn('showWindow failed', err instanceof Error ? err.message : err);
        }
      });
      note.show();
    } catch (err) {
      log.warn('Failed to show notification', err instanceof Error ? err.message : err);
    }
  }

  private newRequestId(prefix: string): string {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  }

  private roundTrip(
    channel: typeof AUTOEXEC_CHANNELS.startPush,
    payload: AutoExecStartRequest,
    timeoutMs: number
  ): Promise<AutoExecStartResult>;
  private roundTrip(
    channel: typeof AUTOEXEC_CHANNELS.endPush,
    payload: AutoExecEndRequest,
    timeoutMs: number
  ): Promise<AutoExecEndResult>;
  private roundTrip(
    channel: typeof AUTOEXEC_CHANNELS.startPush | typeof AUTOEXEC_CHANNELS.endPush,
    payload: AutoExecStartRequest | AutoExecEndRequest,
    timeoutMs: number
  ): Promise<AutoExecStartResult | AutoExecEndResult> {
    const win = this.opts.getWindow();
    const unavailable = { success: false, error: WINDOW_UNAVAILABLE };
    if (!win || win.isDestroyed()) {
      return Promise.resolve(unavailable);
    }
    const timeout = { success: false, error: 'Timed out waiting for the app window.' };
    if (channel === AUTOEXEC_CHANNELS.startPush) {
      return new Promise<AutoExecStartResult>((resolve) => {
        const timer = setTimeout(() => {
          this.waiters.delete(payload.requestId);
          resolve(timeout);
        }, timeoutMs);
        this.waiters.set(payload.requestId, { kind: 'start', resolve, timer });
        win.webContents.send(channel, payload);
      });
    }
    return new Promise<AutoExecEndResult>((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(payload.requestId);
        resolve(timeout);
      }, timeoutMs);
      this.waiters.set(payload.requestId, { kind: 'end', resolve, timer });
      win.webContents.send(channel, payload);
    });
  }

  private async executeStart(occ: PolicyOccurrence): Promise<AutoExecStartResult> {
    const key = `start:${occ.key}`;
    this.inflight.add(key);
    try {
      const records = this.loadRecords();
      const payload: AutoExecStartRequest = {
        requestId: this.newRequestId('start'),
        blockId: occ.blockId,
        date: occ.date,
        startAtMs: occ.startAtMs,
        endAtMs: occ.endAtMs,
      };
      const result = await this.roundTrip(
        AUTOEXEC_CHANNELS.startPush,
        payload,
        ROUND_TRIP_TIMEOUT_MS
      );
      const now = new Date().toISOString();
      if (result.success && result.started) {
        records[occ.key] = {
          ...(records[occ.key] || {}),
          startedAt: now,
          scheduledEnd: { blockId: occ.blockId, date: occ.date, endAtMs: occ.endAtMs },
          blockingEnforced: result.blockingEnforced,
          blockingError: result.blockingError,
        };
        log.info('Auto-started session', { key: occ.key });
      } else if (result.error === WINDOW_UNAVAILABLE) {
        // Nothing was asked yet, so the next check may still start it within the grace period.
        log.warn('Auto-start is waiting for the app window', { key: occ.key });
        return result;
      } else if (!result.success) {
        records[occ.key] = { ...(records[occ.key] || {}), error: result.error || 'Start request failed.' };
        log.warn('Auto-start failed', { key: occ.key, error: result.error });
      } else {
        // Renderer actively declined (e.g. a manual session is running):
        // terminal skip, never a surprise start later.
        records[occ.key] = {
          ...(records[occ.key] || {}),
          skippedAt: now,
          skipReason: result.reason || 'declined',
        };
        log.info('Auto-start declined by app window', { key: occ.key, reason: result.reason });
      }
      this.saveRecords(records);
      return result;
    } finally {
      this.inflight.delete(key);
    }
  }

  private async executeEnd(occurrenceKey: string, target: Omit<AutoExecEndRequest, 'requestId'>): Promise<void> {
    const key = `end:${occurrenceKey}`;
    this.inflight.add(key);
    try {
      const records = this.loadRecords();
      const payload: AutoExecEndRequest = {
        requestId: this.newRequestId('end'),
        ...target,
      };
      const result = await this.roundTrip(
        AUTOEXEC_CHANNELS.endPush,
        payload,
        ROUND_TRIP_TIMEOUT_MS
      );
      const now = new Date().toISOString();
      records[occurrenceKey] = {
        ...(records[occurrenceKey] || {}),
        ...(result.success ? { endedAt: now } : {}),
        ...(result.success && result.ended === false && result.reason
          ? { skipReason: result.reason }
          : {}),
      };
      if (!result.success) {
        log.warn('Auto-end unacknowledged (will retry)', { key: occurrenceKey, error: result.error });
        // Retry on the next reconcile: drop the marker so dueActions fires again.
        const rec = records[occurrenceKey];
        if (rec) delete rec.endedAt;
      }
      this.saveRecords(records);
    } finally {
      this.inflight.delete(key);
    }
  }
}
