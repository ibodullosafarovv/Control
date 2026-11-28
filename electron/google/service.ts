import { bounded } from '../validation';
import { googleApplyMutations, googleSyncStatus } from '../ipcModels';
import { validatedHandle } from '../validatedIpc';
import { BrowserWindow, safeStorage, shell } from 'electron';
import * as path from 'path';
import {
  ControlAppData,
  GoogleApplyMutations,
  GoogleApplyResult,
  GoogleCalendarOption,
  GoogleConnectOptions,
  GoogleConnectResult,
  GoogleDisconnectResult,
  GoogleListCalendarsResult,
  GoogleSyncNowResult,
  GoogleSyncStatus,
  GoogleTaskListOption,
  IpcActionResult,
} from '../../src/types';
import {
  AuthTokens,
  GOOGLE_SCOPES,
  GOOGLE_TASKS_SCOPE,
  Cipher,
  ClientConfigResult,
  GOOGLE_SIGN_IN_UNAVAILABLE,
  TokenStore,
  plainCipher,
  resolveClientConfig,
  saveClientConfig,
  clearClientConfig,
  isValidClientId,
} from './credentials';
import { GoogleApiError, isTransientError } from './api';
import { GoogleTasksApi } from './tasksApi';
import { TaskSyncEngine } from './taskSync';
import { GoogleTaskTimesApi } from './taskTimesApi';
import { syncTaskTimes } from './taskTimeSync';
import { OAuthError, OAuthFlow, revokeToken } from './oauth';
import { SyncStateStore } from './state';
import { appendDiagLine, readDiagTail } from './diagnostics';
import { calendarSyncWindow } from './mapping';
import { SyncEngine } from './syncEngine';
import { EnginePorts, SyncLogger } from './types';
import { DATA_DIR } from '../platform';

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
  setClientId: 'control:google:setClientId',
  clearClientId: 'control:google:clearClientId',
  connect: 'control:google:connect',
  configure: 'control:google:configure',
  disconnect: 'control:google:disconnect',
  listCalendars: 'control:google:listCalendars',
  selectCalendar: 'control:google:selectCalendar',
  getDiagnostics: 'control:google:getDiagnostics',
  syncNow: 'control:google:syncNow',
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
  env?: NodeJS.ProcessEnv;
  fetchFn?: typeof fetch;
  /** Opens the OAuth authorization URL in the system browser. */
  openUrl?(url: string): Promise<void> | void;
}

function makeSafeStorageCipher(): Cipher {
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return {
        secure: true,
        encrypt: (plain) => safeStorage.encryptString(plain.toString('utf-8')),
        decrypt: (data) => {
          try {
            return Buffer.from(safeStorage.decryptString(data), 'utf-8');
          } catch {
            return null;
          }
        },
      };
    }
  } catch {
    /* fall through to plain storage */
  }
  return plainCipher;
}

const gcalLogger: SyncLogger = {
  info: (msg, meta) => console.log(`[gcal] ${msg}`, meta && Object.keys(meta).length ? meta : ''),
  warn: (msg, meta) => console.warn(`[gcal] ${msg}`, meta && Object.keys(meta).length ? meta : ''),
  error: (msg, meta) => console.error(`[gcal] ${msg}`, meta && Object.keys(meta).length ? meta : ''),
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
  private readonly taskTimeStore: TokenStore;
  private readonly taskTimesApi: GoogleTaskTimesApi;
  private taskTimeError?: string;
  private taskTimesNeedAuth = false;
  private taskTimesRetryAt = 0;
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
  private readonly applyWaiters = new Map<
    string,
    { resolve: (r: GoogleApplyResult) => void; timer: ReturnType<typeof setTimeout> }
  >();

  constructor(private readonly opts: GoogleSyncServiceOptions) {
    this.dataDir = opts.dataDir ?? DATA_DIR;
    this.env = opts.env ?? process.env;
    const cipher = makeSafeStorageCipher();

    this.tokenStore = new TokenStore(path.join(this.dataDir, 'google-tokens.json'), cipher);
    this.taskTimeStore = new TokenStore(path.join(this.taskTimesDir(), 'tokens.json'), cipher);
    this.stateStore = new SyncStateStore(path.join(this.dataDir, 'google-sync', 'state.json'));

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

    this.taskTimesApi = new GoogleTaskTimesApi({
      getToken: () => this.taskTimesToken(this.stateStore.load().accountId),
      saveToken: tokens => {
        if (!this.taskTimeStore.save(tokens)) throw new Error('Could not save Google task-time authorization.');
      },
      getClientConfig: () => this.taskTimesClient().config,
      onAuthLost: () => { this.taskTimesNeedAuth = true; },
      fetchFn: opts.fetchFn,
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

  private taskTimesDir(): string {
    return path.join(this.dataDir, 'google-task-times');
  }

  private taskTimesClient(): ClientConfigResult {
    return resolveClientConfig({
      GOOGLE_OAUTH_CLIENT_ID: this.env.GOOGLE_TASK_TIMES_CLIENT_ID,
      GOOGLE_OAUTH_CLIENT_SECRET: this.env.GOOGLE_TASK_TIMES_CLIENT_SECRET,
    }, this.taskTimesDir(), path.join(__dirname, 'bundled', 'task-times'));
  }

  private taskTimesToken(accountId?: string): AuthTokens | null {
    const token = this.taskTimeStore.load();
    return accountId && token?.accountId === accountId && token.clientId === this.taskTimesClient().config?.clientId
      && this.hasTasksAccess(token) ? token : null;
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
    const timingTokens = this.taskTimesToken(state.accountId);
    const taskTimesConfigured = !!this.taskTimesClient().config;
    const connected = this.isConnected();

    let phase: GoogleSyncStatus['phase'];
    if (this.connecting) phase = 'connecting';
    else if (this.running) phase = 'syncing';
    else if (!cfg.config) phase = 'unconfigured';
    else if (!connected) phase = 'disconnected';
    else if (this.needsReauth || state.lastErrorCode === 'auth_required') phase = 'auth_required';
    else if (this.offline) phase = 'offline';
    else if (state.lastError) phase = 'error';
    else phase = 'idle';

    const window = calendarSyncWindow(Date.now());
    const status: GoogleSyncStatus = {
      available: true,
      configured: !!cfg.config,
      taskTimesConfigured,
      connected,
      needsReauth: this.needsReauth,
      phase,
      syncing: this.running,
      pendingOps: state.ops.filter((op) => window.includes(op.date)).length +
        (this.opts.getData().googleTaskDeletions ?? []).filter(item => item.link.accountId === state.accountId).length +
        (this.opts.getData().googleTaskCalendarDeletions ?? []).filter(item => item.accountId === state.accountId).length,
      conflictCount: state.counters.conflicts,
      insecureStorage: (!!tokens && !this.tokenStore.usesSecureStorage) ||
        (!!timingTokens && !this.taskTimeStore.usesSecureStorage),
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
        lastSyncedAt: state.lastTasksSyncedAt,
        timing: {
          configured: taskTimesConfigured,
          connected: !!timingTokens && !this.taskTimesNeedAuth,
          error: this.taskTimeError,
        },
      };
    }
    if (state.lastSyncedAt) status.lastSyncedAt = state.lastSyncedAt;
    if (state.lastFullSyncAt) status.lastFullSyncAt = state.lastFullSyncAt;
    if (state.lastError) status.lastError = state.lastError;
    if (state.lastErrorCode) status.lastErrorCode = state.lastErrorCode;
    return status;
  }

  private checkOAuthClientChange(previousId: string | undefined): void {
    if (previousId === this.clientConfig().config?.clientId || !this.isConnected()) return;
    this.needsReauth = true;
    const state = this.stateStore.load();
    state.lastErrorCode = 'auth_required';
    this.stateStore.save(state);
    appendDiagLine(this.dataDir, 'client id changed (re-auth required)');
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

    validatedHandle(GOOGLE_CHANNELS.setClientId, (clientId: string, clientSecret?: string) => {
      if (this.running || (this.connecting && !this.oauth.inProgress)) {
        return { success: false, error: 'Google Calendar is finishing a connection or sync. Try saving again in a moment.' };
      }
      const previousId = this.clientConfig().config?.clientId;
      const res = saveClientConfig(
        String(clientId || ''),
        this.dataDir,
        typeof clientSecret === 'string' ? clientSecret : undefined
      );
      if (res.success) {
        this.oauth.cancel();
        this.checkOAuthClientChange(previousId);
      }
      this.pushStatus();
      return res;
    });

    validatedHandle(GOOGLE_CHANNELS.clearClientId, () => {
      if (this.running || (this.connecting && !this.oauth.inProgress)) {
        return { success: false, error: 'Google Calendar is finishing a connection or sync. Try again in a moment.' };
      }
      const previousId = this.clientConfig().config?.clientId;
      const res = clearClientConfig(this.dataDir);
      if (res.removed) {
        this.oauth.cancel();
        this.checkOAuthClientChange(previousId);
      }
      appendDiagLine(this.dataDir, 'client cleared', `removed=${!!res.removed}`);
      this.pushStatus();
      return res;
    });

    validatedHandle(GOOGLE_CHANNELS.connect, options => this.connectGoogle(options));
    validatedHandle(GOOGLE_CHANNELS.configure, (accountId, config) => this.configure(accountId, config));

    validatedHandle(GOOGLE_CHANNELS.disconnect, () => this.disconnect());

    validatedHandle(GOOGLE_CHANNELS.listCalendars, () => this.listCalendars());

    validatedHandle(GOOGLE_CHANNELS.selectCalendar, (calendarId: string) =>
      this.selectCalendar(String(calendarId || ''))
    );

    validatedHandle(GOOGLE_CHANNELS.syncNow, (options?: { full?: boolean }) =>
      this.syncNow(options)
    );

    // Sanitized snapshot for troubleshooting: status + event log, never tokens
    // or credential values (see diagnostics.ts redaction).
    validatedHandle(GOOGLE_CHANNELS.getDiagnostics, () => {
      const cfg = this.clientConfig();
      const status = this.getStatus();
      const timing = status.tasks?.timing;
      delete status.calendarAccountId;
      delete status.tasks; // Task list names and identifiers are unnecessary in copied diagnostics.
      const log = readDiagTail(this.dataDir);
      const taskTimes = `task times: configured=${timing?.configured ?? false} connected=${timing?.connected ?? false} lastError=${timing?.error ?? '-'}`;
      return {
        generatedAt: new Date().toISOString(),
        client: {
          configured: !!cfg.config,
          source: cfg.source,
          hasSecret: !!cfg.config?.clientSecret,
        },
        status,
        log: `${taskTimes}\n${log}`,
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

  async connectGoogle(options?: GoogleConnectOptions): Promise<GoogleConnectResult> {
    if (this.connecting || this.running) {
      return { success: false, code: 'connection_in_progress', error: 'Wait for the current Google sync to finish.' };
    }
    const timingNeedsAuth = this.taskTimesNeedAuth;
    const resume = options?.resume && this.isConnected() && !this.authBroken() && this.hasTasksAccess(this.tokenStore.load());
    if (!resume) {
      const result = await this.connect();
      if (!result.success) return result;
    }
    const accountId = this.stateStore.load().accountId;
    if (!accountId || !this.hasTasksAccess(this.tokenStore.load()) ||
        (this.taskTimesToken(accountId) && !timingNeedsAuth) ||
        (!options?.taskTimeClientId && !this.taskTimesClient().config)) return { success: true };
    const timing = await this.connectTaskTimes(accountId, options?.taskTimeClientId, options?.taskTimeClientSecret);
    // The first authorization's scheduled sync may have fired during the second prompt.
    if (!resume && this.started) this.scheduleSync(0, true);
    return timing.success ? { success: true } : { success: true, taskTimeError: timing.error };
  }

  async connect(includeTasks = true): Promise<GoogleConnectResult> {
    if (this.connecting || this.running) return { success: false, code: 'connection_in_progress', error: 'Wait for the current Google sync to finish.' };
    if (!this.clientConfig().config) {
      return { success: false, code: 'not_configured', error: GOOGLE_SIGN_IN_UNAVAILABLE };
    }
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
        throw new OAuthError('auth_failed', 'Could not save Google authorization.');
      }
      this.taskLists = undefined;
      this.taskError = undefined;
      this.taskTimeError = undefined;
      this.taskTimesNeedAuth = false;
      this.taskTimesRetryAt = 0;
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
      return { success: false, code, error: err instanceof OAuthError ? err.message : 'Could not connect to Google.' };
    } finally {
      this.connecting = false;
      this.pushStatus();
    }
  }

  async connectTaskTimes(accountId: string, clientId?: string, secret?: string): Promise<IpcActionResult> {
    if (this.running || this.connecting) return { success: false, error: 'Wait for the current Google sync to finish.' };
    const state = this.stateStore.load();
    if (state.accountId !== accountId || !this.isConnected() || !this.hasTasksAccess(this.tokenStore.load())) {
      return { success: false, error: 'Authorize Google Tasks first.' };
    }
    const existing = this.taskTimesClient();
    const config = clientId && existing.source !== 'environment'
      ? { clientId, clientSecret: secret?.trim() || (clientId === existing.config?.clientId ? existing.config.clientSecret : undefined) }
      : existing.config;
    if (!config || !isValidClientId(config.clientId)) {
      return { success: false, error: 'Enter a separate agent-enabled Google Desktop OAuth client ID.' };
    }
    if (config.clientId === this.clientConfig().config?.clientId) {
      this.taskTimeError = 'This client ID is already used for the main Google connection. Create a separate agent-enabled Desktop OAuth client for task times.';
      appendDiagLine(this.dataDir, 'task times connect fail', 'code=client_reused');
      this.pushStatus();
      return { success: false, error: this.taskTimeError };
    }

    const oauth = new OAuthFlow({
      getClientConfig: () => config,
      scopes: `openid email ${GOOGLE_TASKS_SCOPE}`,
      openUrl: url => this.opts.openUrl ? this.opts.openUrl(url) : shell.openExternal(url),
      fetchFn: this.opts.fetchFn,
    });
    this.connecting = true;
    this.taskTimeError = undefined;
    this.pushStatus();
    try {
      const { tokens } = await oauth.authorize();
      if (tokens.accountId !== accountId) {
        throw new OAuthError('auth_failed', 'Choose the Google account already connected to Control.');
      }
      if (!this.hasTasksAccess(tokens) || !tokens.refreshToken) {
        throw new OAuthError('auth_denied', 'Google did not grant offline Tasks access. Date-only sync can continue.');
      }
      const probe = new GoogleTaskTimesApi({
        getToken: () => tokens, getClientConfig: () => config, saveToken: () => undefined,
        onAuthLost: () => undefined, fetchFn: this.opts.fetchFn,
      });
      await probe.checkAccess();
      if (clientId && existing.source !== 'environment') {
        const saved = saveClientConfig(config.clientId, this.taskTimesDir(), config.clientSecret);
        if (!saved.success) throw new OAuthError('auth_failed', 'Could not save the Google task-time client.');
      }
      if (!this.taskTimeStore.save({ ...tokens, clientId: config.clientId })) {
        throw new OAuthError('auth_failed', 'Could not save Google task-time authorization.');
      }
      this.taskTimesNeedAuth = false;
      this.taskTimesRetryAt = 0;
      this.taskTimeError = undefined;
      appendDiagLine(this.dataDir, 'task times connect ok');
      this.scheduleSync(500, true);
      return { success: true };
    } catch (err) {
      if (err instanceof OAuthError || err instanceof GoogleApiError) {
        this.taskTimeError = err.message;
      } else {
        this.taskTimeError = 'Control could not verify access to Google task times. Try connecting again.';
      }
      const code = err instanceof GoogleApiError ? `http_${err.status}` : err instanceof OAuthError ? err.code : 'unknown';
      appendDiagLine(this.dataDir, 'task times connect fail', `code=${code} error=${this.taskTimeError}`);
      return { success: false, error: this.taskTimeError };
    } finally {
      this.connecting = false;
      this.pushStatus();
    }
  }

  async disconnect(): Promise<GoogleDisconnectResult> {
    if (this.running || this.connecting) {
      return { success: false, error: 'Google is busy. Try again in a moment.' };
    }
    this.connecting = true;
    this.pushStatus();
    try {
      const state = { ...this.stateStore.load() };
      const tokens = this.tokenStore.load();
      // Persist the account and its mappings while removing the connection.
      // Keeping the owner prevents any old mapping from following new tokens.
      delete state.connectedAt;
      this.stateStore.commit(state);
      if (tokens?.refreshToken || tokens?.accessToken) {
        await revokeToken(tokens.refreshToken ?? tokens.accessToken, this.opts.fetchFn ?? fetch);
      }
      this.tokenStore.clear();
      const timeTokens = this.taskTimeStore.load();
      this.taskTimeStore.clear();
      if (timeTokens?.accountId === state.accountId && timeTokens) {
        await revokeToken(timeTokens.refreshToken ?? timeTokens.accessToken, this.opts.fetchFn ?? fetch);
      }
      this.taskTimeError = undefined;
      this.taskTimesNeedAuth = false;
      this.taskTimesRetryAt = 0;
      this.needsReauth = false;
      this.offline = false;
      this.taskLists = undefined;
      this.taskError = undefined;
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
    state.targetCalendarId = calendarId;
    this.stateStore.save(state);
    this.pushStatus();
    this.scheduleSync(500, true);
    return { success: true };
  }

  // ── Sync runs ────────────────────────────────────────────────────────────

  async syncNow(options?: { full?: boolean }): Promise<GoogleSyncNowResult> {
    if (this.running || this.connecting) return { success: false, code: 'sync_in_progress', error: 'Google Calendar is already syncing.' };
    if (!this.isConnected()) return { success: false, code: 'not_connected', error: 'Connect Google Calendar in Settings.' };
    if (this.authBroken()) return { success: false, code: 'auth_required', error: 'Reconnect Google Calendar in Settings.' };

    const result = await this.runSync({ full: !!options?.full });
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

  private async runSync(opts: { full?: boolean; calendar?: boolean } = {}) {
    this.running = true;
    this.pushStatus();
    try {
      const state = this.stateStore.load();
      const result = opts.calendar !== false && state.calendarEnabled !== false
        ? await this.engine.syncOnce(opts)
        : { success: true, created: 0, updated: 0, deleted: 0, imported: 0, errorCode: undefined, error: undefined };
      if (result.errorCode === 'auth_required') this.needsReauth = true;
      this.offline = result.errorCode === 'offline';
      if (result.success) this.offline = false;
      if (!this.authBroken() && this.hasTasksAccess(this.tokenStore.load())) {
        await this.syncTasks(state);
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
      if (this.taskTimeError && state.tasksEnabled && this.taskTimesToken(state.accountId)) {
        return { ...result, success: false, error: this.taskTimeError };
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
        this.stateStore.save(state);
      }
      const available = new Set(this.taskLists.map(list => list.id));
      const selected = state.taskListIds ?? [];
      const accountId = state.accountId;
      this.taskError = await this.taskEngine.syncLists(accountId, selected.filter(listId => available.has(listId)), async listings => {
        if (!this.taskTimesToken(accountId) || this.taskTimesNeedAuth || Date.now() < this.taskTimesRetryAt) return;
        try {
          this.taskTimeError = await syncTaskTimes({
            api: this.taskTimesApi,
            rest: this.api,
            getData: this.opts.getData,
            apply: mutations => this.applyMutations(mutations),
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          }, accountId, listings);
        } catch (error) {
          if (error instanceof GoogleApiError && error.kind === 'auth') this.taskTimesNeedAuth = true;
          if (error instanceof GoogleApiError && error.kind === 'permanent') {
            this.taskTimeError = error.message;
          } else if (this.taskTimesNeedAuth) {
            this.taskTimeError = 'Google task times need authorization again. Dates can still sync.';
          } else {
            this.taskTimesRetryAt = Date.now() + (error instanceof GoogleApiError ? error.retryAfterMs ?? 60_000 : 60_000);
            this.taskTimeError = 'Google task times are temporarily unavailable. Control will retry.';
          }
        }
      });
      if (selected.some(listId => !available.has(listId))) {
        this.taskError ??= 'A selected Google task list is unavailable. Its Control tasks were kept.';
      }
      if (selected.length && !this.taskError) {
        state.lastTasksSyncedAt = new Date().toISOString();
        this.stateStore.save(state);
      }
    } catch (error) {
      if (error instanceof GoogleApiError && isTransientError(error)) {
        if (error.retryAfterMs !== undefined || error.kind === 'rate_limit') {
          state.taskRetryAt = Date.now() + (error.retryAfterMs ?? 60_000);
          this.stateStore.save(state);
        }
        this.offline ||= error.kind === 'transient';
        this.taskError = 'Google Tasks is temporarily unavailable. Control will retry.';
      } else if (error instanceof GoogleApiError && error.kind === 'auth') {
        this.taskError = 'Google Tasks access was denied. Check Google permissions or authorize Tasks again.';
      } else {
        this.taskError = error instanceof GoogleApiError
          ? 'Google Tasks is unavailable. Check that the Google Tasks API is enabled.'
          : 'Google Tasks changes could not be saved. Control will retry.';
      }
    }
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
    this.intervalTimer = setInterval(() => this.scheduleSync(0), SYNC_INTERVAL_MS);
    this.scheduleSync(STARTUP_SYNC_DELAY_MS);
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
      void this.runSync({ calendar }).catch((err) => {
        gcalLogger.error('Scheduled sync crashed', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }, delayMs);
  }
}
