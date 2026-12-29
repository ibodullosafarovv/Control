import { bounded } from '../validation';
import { googleApplyMutations, googleSyncStatus } from '../ipcModels';
import { validatedHandle } from '../validatedIpc';
import { BrowserWindow, shell } from 'electron';
import { makeSafeStorageCipher } from '../secureStorage';
import * as path from 'path';
import {
  ControlAppData,
  GoogleApplyMutations,
  GoogleApplyResult,
  GoogleCalendarOption,
  GoogleConnectResult,
  GoogleDisconnectResult,
  GoogleListCalendarsResult,
  GoogleSyncNowResult,
  GoogleSyncStatus,
  GoogleTaskListOption,
  IpcActionResult,
} from '../../../src/desktop/types';
import {
  AuthTokens,
  GOOGLE_SCOPES,
  GOOGLE_TASKS_SCOPE,
  ClientConfigResult,
  GOOGLE_SIGN_IN_UNAVAILABLE,
  TokenStore,
  resolveClientConfig,
} from './credentials';
import { GoogleApiError, isTransientError } from './api';
import { GoogleTasksApi } from './tasksApi';
import { TaskSyncEngine } from './taskSync';
import { OAuthError, OAuthFlow, revokeToken } from './oauth';
import { StateStorageError, SyncStateStore } from './state';
import { appendDiagLine, readDiagTail } from './diagnostics';
import { calendarSyncWindow } from './mapping';
import { SyncEngine } from './syncEngine';
import { EnginePorts, SyncLogger } from './types';
import { DATA_DIR, legacyDataDir } from '../platform';
import { randomUUID } from 'node:crypto';
import * as fs from 'fs';
import { hasSyncedGoogleData, localGoogleRemoval } from '../googleLocalData';
import type { GoogleDataState } from '../store';

/**
 * Electron-facing façade for Google Calendar sync.
 *
 * Owns: OAuth flow, token storage (safeStorage cipher), the sync engine,
 * single-flight/debounced triggers, IPC registration and the GoogleSyncStatus
 * projection pushed to renderers. Tokens and credentials never leave this
 * process.
 */

export const GOOGLE_CHANNELS = {
  getStatus: 'control:google:getStatus',
  getClientState: 'control:google:getClientState',
  connect: 'control:google:connect',
  configure: 'control:google:configure',
  disconnect: 'control:google:disconnect',
  removeLocalData: 'control:google:removeLocalData',
  listCalendars: 'control:google:listCalendars',
  selectCalendar: 'control:google:selectCalendar',
  getDiagnostics: 'control:google:getDiagnostics',
  syncNow: 'control:google:syncNow',
  resendTask: 'control:google:resendTask',
  resolveRemovals: 'control:google:resolveRemovals',
  applyChanges: 'control:google:applyChanges',
  notifyOnline: 'control:google:notifyOnline',
  statusPush: 'control:google:status',
  applyPush: 'control:google:apply',
} as const;

const SYNC_INTERVAL_MS = 5 * 60 * 1000;
const STARTUP_SYNC_DELAY_MS = 4000;
const CONTROL_SYNC_DELAY_MS = 3000;
const LOCAL_SAVE_DEBOUNCE_MS = 1500;
const APPLY_REPLY_TIMEOUT_MS = 20_000;

export interface GoogleSyncServiceOptions {
  /** Currently controlled app window (source of renderer sends). */
  getWindow(): BrowserWindow | null;
  /** Current persisted app data (main-process read cache). */
  getData(): ControlAppData;
  /** Directory for tokens/state/client config. Defaults to ~/.control-app. */
  dataDir?: string;
  /** Protection state of Google-derived workspace data (see LocalStore). */
  localDataState?: () => GoogleDataState;
  /** True while recovered data waits for the person to confirm it. */
  paused?: () => boolean;
  /** Deletes the encrypted Google workspace file once its records are removed. */
  discardLocalData?: () => boolean;
  /** Pre-rename data folder whose leftover plaintext token copy is removed. */
  legacyDataDir?: string;
  env?: NodeJS.ProcessEnv;
  fetchFn?: typeof fetch;
  /** Opens the OAuth authorization URL in the system browser. */
  openUrl?(url: string): Promise<void> | void;
}

const gcalLogger: SyncLogger = {
  info: msg => console.log(`[gcal] ${msg}`),
  warn: msg => console.warn(`[gcal] ${msg}`),
  error: msg => console.error(`[gcal] ${msg}`),
};

export class GoogleSyncService {
  private readonly dataDir: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly tokenStore: TokenStore;
  private readonly stateStore: SyncStateStore;
  private readonly api: GoogleTasksApi;
  private readonly taskEngine: TaskSyncEngine;
  private taskLists?: GoogleTaskListOption[];
  private taskError?: string;
  private readonly oauth: OAuthFlow;
  private readonly engine: SyncEngine;

  private ipcRegistered = false;
  private started = false;
  private running = false;
  private connecting = false;
  private syncRequestedWhileRunning = false;
  private needsReauth = false;
  private offline = false;
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private syncDueAt = 0;
  private forceScheduledSync = false;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private readonly legacyDir?: string;
  private readonly applyWaiters = new Map<
    string,
    { resolve: (r: GoogleApplyResult) => void; timer: ReturnType<typeof setTimeout> }
  >();

  constructor(private readonly opts: GoogleSyncServiceOptions) {
    this.dataDir = opts.dataDir ?? DATA_DIR;
    this.env = opts.env ?? process.env;
    const cipher = makeSafeStorageCipher();

    this.tokenStore = new TokenStore(path.join(this.dataDir, 'google-tokens.json'), cipher, undefined,
      (tokens) => void revokeToken(tokens.refreshToken ?? tokens.accessToken, this.opts.fetchFn ?? fetch));
    this.stateStore = new SyncStateStore(path.join(this.dataDir, 'google-sync', 'state.json'), { cipher });
    this.legacyDir = opts.legacyDataDir ?? (opts.dataDir ? undefined : legacyDataDir());

    this.api = new GoogleTasksApi({
      getToken: () => this.tokenStore.load(),
      saveToken: (tokens) => {
        if (!this.tokenStore.save(tokens)) throw new Error('Could not save Google authorization.');
      },
      getClientConfig: () => this.clientConfig().config,
      onAuthLost: (reason) => {
        gcalLogger.warn('Google auth no longer usable', { reason });
        appendDiagLine(this.dataDir, 'auth lost', `reason=${reason}`);
        this.needsReauth = true;
        this.pushStatus();
      },
      fetchFn: opts.fetchFn,
      logger: gcalLogger,
    });

    this.oauth = new OAuthFlow({
      getClientConfig: () => this.clientConfig().config,
      openUrl: (url) => (opts.openUrl ? opts.openUrl(url) : shell.openExternal(url)),
      fetchFn: opts.fetchFn,
    });

    const ports: EnginePorts = {
      stateStore: this.stateStore,
      localData: {
        getPlans: () => this.opts.getData().plans || {},
        getTaskCalendarDeletions: () => this.opts.getData().googleTaskCalendarDeletions ?? [],
        apply: (mutations) => this.applyMutations(mutations),
      },
      api: this.api,
      logger: gcalLogger,
      now: () => Date.now(),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      get timeZone(): string {
        try {
          return Intl.DateTimeFormat().resolvedOptions().timeZone;
        } catch {
          return 'UTC';
        }
      },
      getDefaultMode: () => {
        const mode = this.opts.getData().modes?.[0];
        return mode ? { id: mode.id, name: mode.name, icon: mode.icon || 'Shield', color: mode.color || '#38bdf8' } : null;
      },
      onStateSaved: () => this.pushStatus(),
    };
    this.engine = new SyncEngine(ports);
    this.taskEngine = new TaskSyncEngine({
      api: this.api,
      getData: () => this.opts.getData(),
      apply: (mutations) => this.applyMutations(mutations),
    });
  }

  // ── Status projection (never contains tokens/credentials) ───────────────

  private clientConfig(): ClientConfigResult {
    return resolveClientConfig(this.env, this.dataDir);
  }

  private localDataBlocked(): string | undefined {
    if (this.opts.paused?.()) return 'Sync is paused until you check the recovered data.';
    const state = this.opts.localDataState?.();
    if (state === 'locked' || this.stateStore.unreadable) {
      return 'Google data on this device cannot be unlocked because the operating system cannot decrypt it. Sync is paused.';
    }
    if (state === 'unreadable') {
      return 'Google data on this device cannot be decrypted. Sync is paused. Remove Google data from this device to start again.';
    }
    return undefined;
  }

  private localDataPresent(): GoogleSyncStatus['localData'] {
    const state = this.opts.localDataState?.();
    if (state === 'locked' || state === 'unreadable') return state;
    if (this.stateStore.unreadable) return 'locked';
    const syncDir = path.join(this.dataDir, 'google-sync');
    const stateFiles = fs.existsSync(syncDir) && fs.readdirSync(syncDir).some(name => /^(state|account-[0-9a-f]{64})\.json$/.test(name));
    return stateFiles || hasSyncedGoogleData(this.opts.getData()) ? 'present' : undefined;
  }

  isConnected(): boolean {
    const tokens = this.tokenStore.load();
    const state = this.stateStore.load();
    return !!(tokens && state.connectedAt && tokens.accountId === state.accountId);
  }

  /**
   * True when the stored credentials can no longer be refreshed. Checks the
   * persisted error code too — the in-memory flag alone is lost on restart,
   * which used to trap users in "expired but already_connected" limbo where
   * Reconnect silently did nothing.
   */
  authBroken(): boolean {
    if (this.needsReauth) return true;
    const tokens = this.tokenStore.load();
    const clientId = this.clientConfig().config?.clientId;
    if (tokens?.clientId && clientId && tokens.clientId !== clientId) return true;
    try {
      return this.stateStore.load().lastErrorCode === 'auth_required';
    } catch {
      return false;
    }
  }

  getStatus(): GoogleSyncStatus {
    const cfg = this.clientConfig();
    const tokens = this.tokenStore.load();
    const state = this.stateStore.load();
    const connected = this.isConnected();

    let phase: GoogleSyncStatus['phase'];
    if (this.connecting) phase = 'connecting';
    else if (this.running) phase = 'syncing';
    else if (!cfg.config) phase = 'unconfigured';
    else if (!connected) phase = 'disconnected';
    else if (this.authBroken()) phase = 'auth_required';
    else if (this.offline) phase = 'offline';
    else if (state.lastError) phase = 'error';
    else phase = 'idle';

    const window = calendarSyncWindow(Date.now());
    const status: GoogleSyncStatus = {
      available: true,
      configured: !!cfg.config,
      connected,
      needsReauth: this.authBroken(),
      phase,
      syncing: this.running,
      pendingOps: state.ops.filter((op) => window.includes(op.date)).length +
        (this.opts.getData().googleTaskDeletions ?? []).filter(item => item.link.accountId === state.accountId).length +
        (this.opts.getData().googleTaskCalendarDeletions ?? []).filter(item => item.accountId === state.accountId).length,
      conflictCount: state.counters.conflicts,
      insecureStorage: !!tokens && !this.tokenStore.usesSecureStorage,
      importedCount: state.counters.imported,
      pushedCount: state.counters.pushed,
    };
    if (cfg.source) status.configSource = cfg.source;
    if (state.accountId) status.calendarAccountId = state.accountId;
    if (connected) {
      status.userEmail = state.userEmail;
      status.calendarId = state.targetCalendarId;
      status.calendarEnabled = state.calendarEnabled !== false;
      status.tasks = {
        accountId: state.accountId ?? 'legacy',
        authorized: this.hasTasksAccess(tokens),
        enabled: state.tasksEnabled === true,
        lists: this.taskLists ?? state.taskLists ?? [],
        selectedListIds: state.taskListIds ?? [],
        error: this.taskError,
        unconfirmed: this.taskEngine.unconfirmed(state.accountId),
        lastSyncedAt: state.lastTasksSyncedAt,
      };
    }
    if (state.lastSyncedAt) status.lastSyncedAt = state.lastSyncedAt;
    if (state.lastFullSyncAt) status.lastFullSyncAt = state.lastFullSyncAt;
    if (state.lastError) status.lastError = state.lastError;
    if (state.lastErrorCode) status.lastErrorCode = state.lastErrorCode;
    const blocked = this.localDataBlocked();
    if (blocked) status.lastError = blocked;
    if (!connected && !this.connecting) {
      const localData = this.localDataPresent();
      if (localData) status.localData = localData;
    }
    return status;
  }

  pushStatus(): void {
    const status = this.getStatus();
    const win = this.opts.getWindow();
    if (win && !win.isDestroyed() && googleSyncStatus(status)) win.webContents.send(GOOGLE_CHANNELS.statusPush, status);
  }

  // ── IPC ──────────────────────────────────────────────────────────────────

  registerIpc(): void {
    if (this.ipcRegistered) return;
    this.ipcRegistered = true;

    validatedHandle(GOOGLE_CHANNELS.getStatus, () => this.getStatus());

    validatedHandle(GOOGLE_CHANNELS.getClientState, () => {
      const cfg = this.clientConfig();
      const out: { configured: boolean; source?: string; hasSecret?: boolean } = {
        configured: !!cfg.config,
      };
      if (cfg.source) out.source = cfg.source;
      if (cfg.config?.clientSecret) out.hasSecret = true;
      return out;
    });

    validatedHandle(GOOGLE_CHANNELS.connect, includeTasks => this.connect(includeTasks));
    validatedHandle(GOOGLE_CHANNELS.configure, (accountId, config) => this.configure(accountId, config));

    validatedHandle(GOOGLE_CHANNELS.disconnect, () => this.disconnect());
    validatedHandle(GOOGLE_CHANNELS.removeLocalData, () => this.disconnect({ removeLocalData: true }));

    validatedHandle(GOOGLE_CHANNELS.listCalendars, () => this.listCalendars());

    validatedHandle(GOOGLE_CHANNELS.selectCalendar, (calendarId: string) =>
      this.selectCalendar(String(calendarId || ''))
    );

    validatedHandle(GOOGLE_CHANNELS.resolveRemovals, (deleteInGoogle: boolean) => this.resolveRemovals(deleteInGoogle));

    validatedHandle(GOOGLE_CHANNELS.syncNow, (options?: { full?: boolean }) =>
      this.syncNow(options)
    );

    validatedHandle(GOOGLE_CHANNELS.resendTask, (taskId: string) => this.resendTask(taskId));

    // Sanitized snapshot for troubleshooting: status + event log, never tokens
    // or credential values (see diagnostics.ts redaction).
    validatedHandle(GOOGLE_CHANNELS.getDiagnostics, () => {
      const cfg = this.clientConfig();
      const status = this.getStatus();
      delete status.calendarAccountId;
      delete status.tasks; // Task list names and identifiers are unnecessary in copied diagnostics.
      delete status.userEmail;
      delete status.calendarId; // Primary and shared calendar IDs can be email addresses.
      delete status.lastError; // Google error text can contain account or event data.
      return {
        generatedAt: new Date().toISOString(),
        client: {
          configured: !!cfg.config,
          source: cfg.source,
          hasSecret: !!cfg.config?.clientSecret,
        },
        status,
        log: readDiagTail(this.dataDir),
      };
    });

    validatedHandle(
      GOOGLE_CHANNELS.applyChanges,
      (result: GoogleApplyResult, requestId: string) => {
        const waiter = this.applyWaiters.get(requestId);
        if (!waiter) return false;
        this.applyWaiters.delete(requestId);
        clearTimeout(waiter.timer);
        waiter.resolve(result);
        return true;
      }
    );

    validatedHandle(GOOGLE_CHANNELS.notifyOnline, () => {
      this.offline = false;
      if (this.isConnected()) this.scheduleSync(500);
      this.pushStatus();
      return true;
    });
  }

  // ── Connect / disconnect ─────────────────────────────────────────────────

  private hasTasksAccess(tokens: AuthTokens | null): boolean {
    return !!tokens?.accountId && (tokens.scope ?? '').split(/\s+/).includes(GOOGLE_TASKS_SCOPE);
  }

  private configure(accountId: string, config: { calendarEnabled?: boolean; tasksEnabled?: boolean; selectedListIds?: string[] }): IpcActionResult {
    const state = this.stateStore.load();
    if ((state.accountId ?? 'legacy') !== accountId || !this.isConnected() || this.connecting || this.running) {
      return { success: false, error: 'Google settings changed or sync is running. Try again in a moment.' };
    }
    if (config.tasksEnabled && !this.hasTasksAccess(this.tokenStore.load())) {
      return { success: false, error: 'Authorize Google Tasks first.' };
    }
    this.stateStore.commit({
      ...state,
      calendarEnabled: config.calendarEnabled ?? state.calendarEnabled,
      tasksEnabled: config.tasksEnabled ?? state.tasksEnabled,
      taskListIds: config.selectedListIds ? [...new Set(config.selectedListIds)] : state.taskListIds,
    });
    this.taskError = undefined;
    this.pushStatus();
    this.scheduleSync(500, true);
    return { success: true };
  }

  private stateForAccount(accountId: string, email?: string) {
    const previous = this.stateStore.load();
    if (previous.accountId === accountId) return { ...previous };
    const sameLegacyAccount = !previous.accountId && previous.userEmail && email &&
      previous.userEmail.toLowerCase() === email.toLowerCase();
    if (sameLegacyAccount) return { ...previous, accountId };

    // Archive queues and cursors by stable subject. Existing local events
    // stay visible but are never uploaded into an unrelated account.
    if (previous.accountId) this.stateStore.forAccount(previous.accountId).commit(previous);
    const next = { ...this.stateStore.forAccount(accountId).load(), accountId };
    const replacingAccount = !!(previous.accountId || previous.connectedAt || previous.userEmail);
    const excluded = new Set(next.excludedCalendarBlocks);
    const queued = new Set(next.ops.map(op => op.localId));
    for (const plan of Object.values(this.opts.getData().plans)) {
      for (const block of plan.blocks) {
        if ((replacingAccount || block.googleCalendarEventId) && !next.mappings[block.id] && !queued.has(block.id)) {
          excluded.add(block.id);
        }
      }
    }
    if (replacingAccount || excluded.size) next.excludedCalendarBlocks = [...excluded];
    // Rebuild the listing after reconnect/switch to recover missed changes.
    next.cursors = {};
    return next;
  }

  async connect(includeTasks = true): Promise<GoogleConnectResult> {
    if (this.connecting || this.running) return { success: false, code: 'connection_in_progress', error: 'Wait for the current Google sync to finish.' };
    if (!this.clientConfig().config) {
      return { success: false, code: 'not_configured', error: GOOGLE_SIGN_IN_UNAVAILABLE };
    }
    const blocked = this.localDataBlocked();
    if (blocked) return { success: false, code: 'auth_failed', error: blocked };
    if (this.isConnected() && !this.authBroken() && !includeTasks) return { success: false, code: 'already_connected' };

    const previous = this.stateStore.load();
    const existingTokens = this.tokenStore.load();
    this.connecting = true;
    this.pushStatus();
    try {
      const { tokens, email } = await this.oauth.authorize(includeTasks || (this.isConnected() && (previous.tasksEnabled === true || this.hasTasksAccess(existingTokens))));
      const accountId = tokens.accountId;
      if (!accountId) throw new OAuthError('auth_failed', 'Google did not provide a stable account identifier. Try connecting again.');
      const sameAccount = previous.accountId === accountId ||
        (!previous.accountId && !!previous.userEmail && previous.userEmail.toLowerCase() === email?.toLowerCase());
      if (includeTasks && this.isConnected() && !this.authBroken() && !sameAccount) {
        throw new OAuthError('auth_failed', 'Choose the Google account that is already connected, or disconnect before switching accounts.');
      }
      const granted = new Set((tokens.scope ?? '').split(/\s+/));
      const calendarGranted = GOOGLE_SCOPES.split(' ').filter(scope => scope.includes('/auth/calendar')).every(scope => granted.has(scope));
      if (!calendarGranted) throw new OAuthError('auth_denied', 'Google Calendar permissions were declined. Existing permissions were kept.');
      if (includeTasks && !this.hasTasksAccess(tokens) && this.isConnected() && !this.authBroken()) {
        throw new OAuthError('auth_denied', 'Google Tasks permission was declined. Calendar sync is still connected.');
      }
      if (!tokens.refreshToken) {
        throw new OAuthError('auth_failed', 'Google did not grant offline access. Reconnect and approve access to continue.');
      }
      const state = this.stateForAccount(accountId, email);
      if (includeTasks && this.hasTasksAccess(tokens) && state.tasksEnabled === undefined) state.tasksEnabled = true;
      state.connectedAt = new Date().toISOString();
      state.userEmail = email;
      delete state.lastError;
      delete state.lastErrorCode;
      this.stateStore.commit(state);
      if (!this.tokenStore.save(tokens)) {
        this.stateStore.commit(previous);
        throw new OAuthError('auth_failed', 'Control could not save Google authorization. It only stores Google credentials when your operating system can encrypt them.');
      }
      this.taskLists = undefined;
      this.taskError = undefined;
      this.needsReauth = false;
      this.offline = false;
      appendDiagLine(this.dataDir, 'connect ok');
      this.connecting = false;
      this.pushStatus();
      if (this.started) this.scheduleSync(0, true);
      return { success: true };
    } catch (err) {
      const code = err instanceof OAuthError ? err.code : 'auth_failed';
      appendDiagLine(this.dataDir, 'connect fail', `code=${code}`);
      return { success: false, code, error: err instanceof OAuthError || err instanceof StateStorageError ? err.message : 'Could not connect to Google.' };
    } finally {
      this.connecting = false;
      this.pushStatus();
    }
  }

  /**
   * Disconnect: stop syncing, revoke at Google and delete local tokens.
   * With `removeLocalData`, also remove events and tasks that came from Google,
   * Google links on Control's own items, queued Google changes and sync state
   * from this device. Neither option changes anything in the Google account:
   * tokens are gone before local data is touched, and queued deletions are
   * discarded rather than sent.
   */
  async disconnect(opts: { removeLocalData?: boolean } = {}): Promise<GoogleDisconnectResult> {
    if (this.running || this.connecting) {
      return { success: false, error: 'Google is busy. Try again in a moment.' };
    }
    this.connecting = true;
    this.pushStatus();
    try {
      const tokens = this.tokenStore.load();
      try {
        // Keep the account and its mappings (so no old mapping follows new tokens).
        const state = { ...this.stateStore.load() };
        if (state.connectedAt) {
          delete state.connectedAt;
          this.stateStore.commit(state);
        }
      } catch {
        /* state that cannot be stored securely is removed with the tokens below */
      }
      if (tokens?.refreshToken || tokens?.accessToken) {
        await revokeToken(tokens.refreshToken ?? tokens.accessToken, this.opts.fetchFn ?? fetch);
      }
      if (!this.tokenStore.clear()) {
        return { success: false, error: 'Could not remove the stored Google authorization. Try again.' };
      }
      this.needsReauth = false;
      this.offline = false;
      this.taskLists = undefined;
      this.taskError = undefined;
      appendDiagLine(this.dataDir, opts.removeLocalData ? 'disconnect remove-local' : 'disconnect');
      if (!opts.removeLocalData) return { success: true };

      for (let batch = 0; batch < 1000; batch++) {
        const mutations = localGoogleRemoval(this.opts.getData(), `remove-${randomUUID()}`);
        if (!mutations) break;
        const result = await this.applyMutations(mutations);
        if (!result.success) {
          return { success: false, error: `Disconnected from Google, but Google data could not be removed from this device: ${result.error ?? 'unknown error'} Try again.` };
        }
      }
      if (hasSyncedGoogleData(this.opts.getData())) {
        return { success: false, error: 'Disconnected from Google, but some Google data is still on this device. Try again.' };
      }
      this.stateStore.removeAll();
      if (this.opts.discardLocalData && !this.opts.discardLocalData()) {
        return { success: false, error: 'Disconnected from Google, but the encrypted Google data file could not be deleted. Try again.' };
      }
      return { success: true };
    } finally {
      this.connecting = false;
      this.pushStatus();
    }
  }

  async listCalendars(): Promise<GoogleListCalendarsResult> {
    if (!this.isConnected()) {
      return { success: false, calendars: [], error: 'Not connected to Google Calendar.' };
    }
    if (this.needsReauth) {
      return { success: false, calendars: [], error: 'Reconnect to Google Calendar first.' };
    }
    try {
      const accountId = this.stateStore.load().accountId;
      const items = await this.api.listCalendars();
      if (this.stateStore.load().accountId !== accountId || !this.isConnected()) {
        return { success: false, calendars: [], error: 'Google account changed.' };
      }
      const selectedId = this.stateStore.load().targetCalendarId;
      return {
        success: true,
        calendars: items.map((c) => {
          const option: GoogleCalendarOption = {
            id: c.id,
            summary: c.summary,
            selected: c.id === selectedId || (!selectedId && !!c.primary),
          };
          if (c.description) option.description = c.description;
          if (c.primary) option.primary = c.primary;
          if (c.accessRole) option.accessRole = c.accessRole;
          if (c.backgroundColor) option.backgroundColor = c.backgroundColor;
          if (c.foregroundColor) option.foregroundColor = c.foregroundColor;
          return option;
        }),
      };
    } catch (err) {
      return {
        success: false,
        calendars: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async selectCalendar(calendarId: string): Promise<{ success: boolean; error?: string }> {
    if (this.connecting || this.running) return { success: false, error: 'Wait for the current Google sync to finish.' };
    if (!calendarId.trim()) return { success: false, error: 'Choose a calendar first.' };
    if (!this.isConnected()) {
      return { success: false, error: 'Not connected to Google Calendar.' };
    }
    const state = this.stateStore.load();
    if (state.targetCalendarId === calendarId) return { success: true };
    if (!this.stateStore.save({ ...state, targetCalendarId: calendarId })) {
      return { success: false, error: 'Could not save the selected Google calendar.' };
    }
    this.pushStatus();
    this.scheduleSync(500, true);
    return { success: true };
  }

  // ── Sync runs ────────────────────────────────────────────────────────────

  async syncNow(options?: { full?: boolean }): Promise<GoogleSyncNowResult> {
    if (this.running || this.connecting) return { success: false, code: 'sync_in_progress', error: 'Google Calendar is already syncing.' };
    if (!this.isConnected()) return { success: false, code: 'not_connected', error: 'Connect Google Calendar in Settings.' };
    if (this.authBroken()) return { success: false, code: 'auth_required', error: 'Reconnect Google Calendar in Settings.' };

    const result = await this.runSync({ full: !!options?.full, retryRefused: true });
    if (result.success) {
      return {
        success: true,
        created: result.created,
        updated: result.updated,
        deleted: result.deleted,
        imported: result.imported,
      };
    }
    const code =
      result.errorCode === 'auth_required'
        ? 'auth_required'
        : result.errorCode === 'offline'
          ? 'offline'
          : result.errorCode === 'sync_in_progress'
            ? 'sync_in_progress'
            : undefined;
    const out: GoogleSyncNowResult = { success: false, error: result.error };
    if (code) out.code = code;
    return out;
  }

  private async resendTask(taskId: string): Promise<IpcActionResult> {
    if (this.busy) return { success: false, error: 'Google is syncing. Try again in a moment.' };
    if (!this.taskEngine.unconfirmed(this.stateStore.load().accountId).some(task => task.id === taskId)) {
      return { success: false, error: 'This task does not need to be sent again.' };
    }
    this.taskEngine.approveResend(taskId);
    const result = await this.syncNow().finally(() => this.taskEngine.forgetResend());
    if (this.opts.getData().tasks.find(task => task.id === taskId)?.googleTask?.remoteId) return { success: true };
    return { success: false, error: result.error ?? 'Google did not confirm the task. Try again later.' };
  }

  private async runSync(opts: { full?: boolean; calendar?: boolean; allowMassDeletion?: boolean; retryRefused?: boolean } = {}) {
    const blocked = this.localDataBlocked();
    if (blocked) {
      return { success: false, created: 0, updated: 0, deleted: 0, imported: 0, error: blocked, errorCode: undefined };
    }
    this.running = true;
    this.pushStatus();
    try {
      const state = this.stateStore.load();
      const result = opts.calendar !== false && state.calendarEnabled !== false
        ? await this.engine.syncOnce(opts)
        : { success: true, created: 0, updated: 0, deleted: 0, imported: 0, errorCode: undefined, error: undefined };
      if (result.errorCode === 'auth_required') this.needsReauth = true;
      this.offline = result.errorCode === 'offline';
      if (result.errorCode === 'state_storage') return result;
      if (!this.authBroken() && this.hasTasksAccess(this.tokenStore.load())) {
        await this.syncTasks(structuredClone(this.stateStore.load()));
      } else if (state.tasksEnabled) {
        this.taskError = 'Authorize Google Tasks in Settings to resume task sync.';
      }
      if (!result.success) return result;
      const data = this.opts.getData();
      const pendingTaskDeletion = (data.googleTaskDeletions ?? []).some(item => item.link.accountId === state.accountId);
      if (pendingTaskDeletion) this.taskError ??= 'Google Tasks deletions are pending. Check Tasks access and the selected task lists.';
      if (this.taskError && (state.tasksEnabled || pendingTaskDeletion)) {
        return { ...result, success: false, error: this.taskError, errorCode: this.offline ? 'offline' : undefined };
      }
      if (opts.calendar !== false && (data.googleTaskCalendarDeletions ?? []).some(item => item.accountId === state.accountId)) {
        return { ...result, success: false, error: 'A task copy deletion is pending in Google Calendar. Check that Calendar sync is enabled.' };
      }
      return result;
    } finally {
      this.running = false;
      this.pushStatus();
      if (this.syncRequestedWhileRunning) {
        this.syncRequestedWhileRunning = false;
        this.scheduleSync(LOCAL_SAVE_DEBOUNCE_MS);
      }
    }
  }

  private async syncTasks(state: ReturnType<SyncStateStore['load']>): Promise<void> {
    this.taskError = undefined;
    if (!state.accountId || !state.tasksEnabled) return;
    if (Date.now() < (state.taskRetryAt ?? 0)) {
      this.taskError = 'Google Tasks is rate limited. Control will retry.';
      return;
    }
    try {
      this.taskLists = await this.api.listTaskLists();
      // Turning on Tasks with a single available list needs no extra setup.
      // An explicitly cleared selection stays empty on later syncs.
      const onlyList = state.taskListIds === undefined && this.taskLists.length === 1 ? this.taskLists[0] : undefined;
      if (onlyList || JSON.stringify(this.taskLists) !== JSON.stringify(state.taskLists) || state.taskRetryAt) {
        state.taskLists = this.taskLists;
        if (onlyList) state.taskListIds = [onlyList.id];
        delete state.taskRetryAt;
        this.stateStore.commit(state);
      }
      const available = new Set(this.taskLists.map(list => list.id));
      const selected = state.taskListIds ?? [];
      const accountId = state.accountId;
      this.taskError = await this.taskEngine.syncLists(accountId, selected.filter(listId => available.has(listId)));
      if (selected.some(listId => !available.has(listId))) {
        this.taskError ??= 'A selected Google task list is unavailable. Its Control tasks were kept.';
      }
      if (selected.length && !this.taskError) {
        state.lastTasksSyncedAt = new Date().toISOString();
        this.stateStore.commit(state);
      }
    } catch (error) {
      if (error instanceof GoogleApiError && isTransientError(error)) {
        if (error.retryAfterMs !== undefined || error.kind === 'rate_limit') {
          state.taskRetryAt = Date.now() + (error.retryAfterMs ?? 60_000);
          this.stateStore.save(state);
        }
        this.offline ||= error.kind === 'transient';
        this.taskError = 'Google Tasks is temporarily unavailable. Control will retry.';
      } else if (error instanceof GoogleApiError && (error.kind === 'auth' || (error.status === 403 && !error.detail?.includes('accessNotConfigured')))) {
        this.taskError = 'Google Tasks access was denied. Check Google permissions or authorize Tasks again.';
      } else {
        this.taskError = error instanceof GoogleApiError
          ? 'Google Tasks is unavailable. Check that the Google Tasks API is enabled.'
          : 'Google Tasks changes could not be saved. Control will retry.';
      }
    }
  }

  /** Answer to the question asked when most linked Planner items disappeared at once. */
  async resolveRemovals(deleteInGoogle: boolean): Promise<IpcActionResult> {
    if (this.running || this.connecting) return { success: false, error: 'Google Calendar is syncing. Try again in a moment.' };
    if (!this.isConnected()) return { success: false, error: 'Connect Google Calendar in Settings.' };
    if (!deleteInGoogle && !this.keepMissingInGoogle()) return { success: false, error: 'Control could not save this choice. Nothing was deleted.' };
    const result = await this.runSync({ full: !deleteInGoogle, allowMassDeletion: deleteInGoogle });
    return result.success ? { success: true } : { success: false, error: result.error ?? 'Google Calendar could not sync. Control will retry.' };
  }

  /** Forget links to items that are missing here, so they are imported again instead of deleted in Google. */
  keepMissingInGoogle(): boolean {
    try { return this.restoring(this.opts.getData(), () => true); } catch { return false; }
  }

  get busy(): boolean {
    return this.running || this.connecting;
  }

  canSaveApplied(requestId: string): boolean {
    return this.applyWaiters.has(requestId);
  }

  // ── Renderer apply round-trip ────────────────────────────────────────────

  private async applyMutations(mutations: GoogleApplyMutations): Promise<GoogleApplyResult> {
    const win = this.opts.getWindow();
    if (!win || win.isDestroyed()) {
      return { success: false, error: 'The app window is not available.' };
    }
    if (!bounded(mutations) || !googleApplyMutations(mutations)) return { success: false, error: 'Invalid Google changes.' };
    return new Promise<GoogleApplyResult>((resolve) => {
      const timer = setTimeout(() => {
        this.applyWaiters.delete(mutations.requestId);
        resolve({
          success: false,
          error: 'Timed out waiting for the app to save incoming Google changes.',
        });
      }, APPLY_REPLY_TIMEOUT_MS);
      this.applyWaiters.set(mutations.requestId, { resolve, timer });
      win.webContents.send(GOOGLE_CHANNELS.applyPush, mutations);
    });
  }

  // ── Triggers ─────────────────────────────────────────────────────────────

  start(): void {
    if (this.started) return;
    this.started = true;
    this.removeLegacyTokenCopy();
    this.intervalTimer = setInterval(() => this.scheduleSync(0), SYNC_INTERVAL_MS);
    this.scheduleSync(STARTUP_SYNC_DELAY_MS);
  }

  /** The pre-rename data folder kept a copy of the token file; remove it if it is not encrypted. */
  private removeLegacyTokenCopy(): void {
    if (!this.legacyDir || path.resolve(this.legacyDir) === path.resolve(this.dataDir)) return;
    const file = path.join(this.legacyDir, 'google-tokens.json');
    try {
      if (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8'))?.secure !== true) fs.rmSync(file, { force: true });
    } catch {
      /* best effort */
    }
  }

  stop(): void {
    if (this.intervalTimer) clearInterval(this.intervalTimer);
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.intervalTimer = null;
    this.syncTimer = null;
    this.forceScheduledSync = false;
    this.syncRequestedWhileRunning = false;
    for (const [, waiter] of this.applyWaiters) {
      clearTimeout(waiter.timer);
      waiter.resolve({ success: false, error: 'Application is shutting down.' });
    }
    this.applyWaiters.clear();
  }

  /** Renderer saved data (user edit) — debounce a sync to push it. */
  /**
   * Run a backup restore without letting it reach Google as deletions. An item
   * missing from the backup was not deleted by the user, so its link is dropped
   * and the next sync, a full one, brings it back from Google.
   */
  restoring(data: ControlAppData, commit: () => boolean): boolean {
    if (this.running || this.connecting) return false;
    const previous = this.stateStore.load();
    const next = structuredClone(previous);
    const kept = new Set(Object.values(data.plans).flatMap(plan => plan.blocks.map(block => block.id)));
    for (const mapping of Object.values(next.mappings)) {
      if (mapping.taskBoundary || kept.has(mapping.localId)) continue;
      delete next.mappings[mapping.localId];
      if (next.googleToLocal[mapping.googleEventId] === mapping.localId) delete next.googleToLocal[mapping.googleEventId];
    }
    // Deletions already asked for still run, unless the backup brings the item back.
    next.ops = next.ops.filter(op => kept.has(op.localId) !== (op.kind === 'delete'));
    next.cursors = {};
    this.stateStore.commit(next);
    if (commit()) return true;
    this.stateStore.commit(previous);
    return false;
  }

  onLocalDataSaved(): void {
    this.scheduleSync(LOCAL_SAVE_DEBOUNCE_MS);
  }

  onWindowFocus(): void {
    if (!this.isConnected()) return;
    this.scheduleSync(CONTROL_SYNC_DELAY_MS);
  }

  /** Coalesce triggers and retain edits made during an active run. */
  private scheduleSync(delayMs: number, force = false): void {
    this.forceScheduledSync ||= force;
    const due = Date.now() + delayMs;
    if (this.syncTimer && due >= this.syncDueAt) return;
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncDueAt = due;
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      const forceCalendar = this.forceScheduledSync;
      this.forceScheduledSync = false;
      if (this.connecting || this.authBroken() || !this.isConnected()) return;
      const state = this.stateStore.load();
      const calendar = state.calendarEnabled !== false &&
        (forceCalendar || this.opts.getData().settings.googleCalendar?.autoSync !== false);
      if (!calendar && (!state.tasksEnabled || !this.hasTasksAccess(this.tokenStore.load()))) return;
      if (this.running) {
        this.syncRequestedWhileRunning = true;
        this.forceScheduledSync ||= forceCalendar;
        return;
      }
      void this.runSync({ calendar, retryRefused: forceCalendar }).catch((err) => {
        gcalLogger.error('Scheduled sync crashed', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }, delayMs);
  }
}
