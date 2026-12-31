import { contextBridge, ipcRenderer } from 'electron';
import type {
  IpcActionResult, ControlAppData, ScheduleBlock, BlockingStrategy, BlockerStatus,
  AppBlockerStatus, InstalledAppInfo, TraySessionInfo, PurposeSessionRequest, TaskItem,
  StudyMode, ObsidianConfig, ObsidianSyncResult, TasksMdReadResult, PlannerMdStatus, PlannerTemplate,
  DayMarkdownPlan, ApplyTemplateResult, PlannerMdOpResult, PlannerMdTaskOpResult,
  PlannerFileChangeEvent, ActivitySample, DistractionEvent, Note, NoteFolder,
  GoogleSyncStatus, GoogleApplyMutations, GoogleApplyResult, GoogleConnectResult,
  GoogleDisconnectResult, GoogleListCalendarsResult, GoogleSyncNowResult,
  AutoExecStatus, AutoExecStartRequest, AutoExecStartResult, AutoExecEndRequest, AutoExecEndResult,
  CompanionCommand, SessionBlockingRequest, SessionBlockingResult, BlockerHelperStatus,
  FeedbackSubmitRequest, FeedbackSubmitResult, TelemetrySubmitRequest, TelemetrySubmitResult,
} from '../../src/desktop/types';

import type { SaveReply, StoreCopy, StoreHealth } from '../../src/desktop/types/storeHealth';
import type { SpazioDataChange, SpazioDispatch, SpazioReply } from '../../src/desktop/types/spazio';
import type { MenuCommand } from '../../src/desktop/types/menu';
import type { SoftwareUpdateStatus } from '../../src/desktop/types/softwareUpdates';
import type { Args, Channel, Reply } from './ipcContracts';
function invoke<C extends Channel>(channel: C, ...args: Args<C>): Promise<Reply<C>> {
  return ipcRenderer.invoke(channel, ...args);
}

contextBridge.exposeInMainWorld('controlAPI', {
  platform: process.platform,
  isPortable: process.platform === 'win32' && process.argv.includes('--control-portable'),
  onSystemResume: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('control:systemResume', handler);
    return () => ipcRenderer.removeListener('control:systemResume', handler);
  },
  getSoftwareUpdateStatus: () => invoke('control:updates:status'),
  checkForSoftwareUpdates: () => invoke('control:updates:check'),
  restartForSoftwareUpdate: () => invoke('control:updates:restart'),
  onSoftwareUpdateStatus: (callback: (status: SoftwareUpdateStatus) => void) => {
    const handler = (_: unknown, status: SoftwareUpdateStatus) => callback(status);
    ipcRenderer.on('control:updates:changed', handler);
    return () => ipcRenderer.removeListener('control:updates:changed', handler);
  },
  timePickerHaptic: () => { void invoke('control:timePickerHaptic'); },
  getData: (): Promise<ControlAppData | null> => invoke('control:getData'),
  saveData: (data: ControlAppData, durable?: boolean): Promise<SaveReply> => invoke('control:saveData', data, durable),
  storeHealth: (): Promise<StoreHealth | null> => invoke('control:storeHealth'),
  onStoreHealth: (callback: (health: StoreHealth) => void) => {
    const handler = (_: unknown, health: StoreHealth) => callback(health);
    ipcRenderer.on('control:storeHealthChanged', handler);
    return () => ipcRenderer.removeListener('control:storeHealthChanged', handler);
  },
  storeCopies: (): Promise<StoreCopy[]> => invoke('control:storeCopies'),
  restoreCopy: (id: string): Promise<IpcActionResult> => invoke('control:restoreCopy', id),
  startEmpty: (): Promise<IpcActionResult> => invoke('control:startEmpty'),
  retryLoad: (): Promise<StoreHealth | null> => invoke('control:retryLoad'),
  retrySave: (): Promise<boolean> => invoke('control:retrySave'),
  confirmRecovery: (): Promise<IpcActionResult> => invoke('control:confirmRecovery'),
  commitWorkspace: (data: ControlAppData): boolean => ipcRenderer.sendSync('control:commitWorkspace', data) === true,
  restoreBackup: (data: ControlAppData, replace: boolean): boolean => ipcRenderer.sendSync('control:restoreBackup', data, replace) === true,
  openBackupFolder: (): Promise<boolean> => invoke('control:openBackupFolder'),
  saveSpazioData: (change: SpazioDataChange): boolean => ipcRenderer.sendSync('control:spazioSave', change) === true,
  spazioReady: () => invoke('control:spazioReady'),
  replyToSpazio: (id: string, reply: SpazioReply) => invoke('control:spazioReply', id, reply),
  onSpazioRequest: (callback: (dispatch: SpazioDispatch) => void) => {
    const handler = (_: unknown, dispatch: SpazioDispatch) => callback(dispatch);
    ipcRenderer.on('control:spazioRequest', handler);
    return () => ipcRenderer.removeListener('control:spazioRequest', handler);
  },
  startBlocking: (domains: string[], strategy: BlockingStrategy): Promise<{ success: boolean; error?: string }> =>
    invoke('control:startBlocking', domains, strategy),
  stopBlocking: (): Promise<{ success: boolean; error?: string }> => invoke('control:stopBlocking'),
  getBlockerStatus: (): Promise<BlockerStatus> => invoke('control:getBlockerStatus'),
  startAppBlocking: (apps: string[]): Promise<{ success: boolean; error?: string }> =>
    invoke('control:startAppBlocking', apps),
  stopAppBlocking: (): Promise<{ success: boolean; error?: string }> =>
    invoke('control:stopAppBlocking'),
  getAppBlockerStatus: (): Promise<AppBlockerStatus> =>
    invoke('control:getAppBlockerStatus'),
  syncSessionBlocking: (request: SessionBlockingRequest): Promise<SessionBlockingResult> =>
    invoke('control:syncSessionBlocking', request),
  stopSessionBlocking: (): Promise<SessionBlockingResult> =>
    invoke('control:stopSessionBlocking'),
  getBlockerHelperStatus: (): Promise<BlockerHelperStatus> =>
    invoke('control:getBlockerHelperStatus'),
  installBlockerHelper: (): Promise<{ success: boolean; error?: string }> =>
    invoke('control:installBlockerHelper'),
  removeBlockerHelper: (): Promise<{ success: boolean; error?: string }> =>
    invoke('control:removeBlockerHelper'),
  installedApps: (): Promise<InstalledAppInfo[]> => invoke('control:installedApps'),
  installedAppIcon: (appPath: string): Promise<string> => invoke('control:installedAppIcon', appPath),
  updateTraySession: (info: TraySessionInfo): Promise<IpcActionResult> =>
    invoke('control:updateTraySession', info),
  sendNotification: (title: string, body: string): Promise<IpcActionResult> =>
    invoke('control:sendNotification', title, body),
  setDockIconAppearance: (isDark: boolean): Promise<IpcActionResult> =>
    invoke('control:setDockIconAppearance', isDark),
  exportToIcs: (blocks: ScheduleBlock[]): Promise<{ success: boolean; filePath?: string; error?: string }> =>
    invoke('control:exportToIcs', blocks),
  selectDirectory: (): Promise<{ canceled: boolean; filePaths: string[] }> =>
    invoke('control:selectDirectory'),
  vaultReady: (vaultPath: string): Promise<boolean> =>
    invoke('control:vaultReady', vaultPath),
  syncTasksToObsidian: (tasks: TaskItem[], modes: StudyMode[], config: ObsidianConfig, deletedIds?: string[]): Promise<ObsidianSyncResult> =>
    invoke('control:syncToObsidian', tasks, modes, config, deletedIds),
  readTasksFromObsidian: (config: ObsidianConfig): Promise<TasksMdReadResult> =>
    invoke('control:tasksMdRead', config),
  onTasksFileChanged: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('control:tasksFileChanged', handler);
    return () => {
      ipcRenderer.removeListener('control:tasksFileChanged', handler);
    };
  },
  openPath: (targetPath: string): Promise<{ success: boolean; error?: string }> =>
    invoke('control:openPath', targetPath),
  setLaunchAtLogin: (enabled: boolean): Promise<boolean> =>
    invoke('control:setLaunchAtLogin', enabled),
  openSelfControl: (blocklist: string[], minutes: number): Promise<{ success: boolean; error?: string }> =>
    invoke('control:openSelfControl', blocklist, minutes),
  confirmQuit: (): Promise<IpcActionResult> => invoke('control:confirmQuit'),
  requestQuit: (): Promise<IpcActionResult> => invoke('control:requestQuit'),
  minimizeToTray: (): Promise<IpcActionResult> => invoke('control:minimizeToTray'),
  // ── Automatic frontmost-app activity tracking ──────────
  setActivityTrackingEnabled: (enabled: boolean): Promise<{ success: boolean; running?: boolean; error?: string }> =>
    invoke('control:activitySetEnabled', enabled),
  onActivitySample: (callback: (sample: ActivitySample) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, sample: ActivitySample) => callback(sample);
    ipcRenderer.on('control:activitySample', handler);
    return () => {
      ipcRenderer.removeListener('control:activitySample', handler);
    };
  },
  // ── Distraction autopsy: apps terminated while blocking was active ─────
  onDistractionBlocked: (callback: (event: DistractionEvent) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, event: DistractionEvent) => callback(event);
    ipcRenderer.on('control:distractionBlocked', handler);
    return () => {
      ipcRenderer.removeListener('control:distractionBlocked', handler);
    };
  },
  // ── Quick notes (global shortcut + tray popup) ─────────────────────────
  openQuickNote: (): Promise<{ success: boolean; error?: string }> =>
    invoke('control:openQuickNote'),
  saveQuickNote: (content: string): Promise<{ success: boolean; note?: Note; error?: string }> =>
    invoke('control:saveQuickNote', content),
  onNotesChanged: (callback: (notes: Note[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, notes: Note[]) => callback(notes);
    ipcRenderer.on('control:notesChanged', handler);
    return () => {
      ipcRenderer.removeListener('control:notesChanged', handler);
    };
  },
  syncNotesToObsidian: (notes: Note[], folders: NoteFolder[], config: ObsidianConfig): Promise<ObsidianSyncResult> =>
    invoke('control:syncNotesToObsidian', notes, folders, config),
  getCompanionCommand: (): Promise<CompanionCommand | null> =>
    invoke('control:getCompanionCommand'),
  acknowledgeCompanionCommand: (id: string): Promise<boolean> =>
    invoke('control:acknowledgeCompanionCommand', id),
  onCompanionCommand: (callback: (command: CompanionCommand) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, command: CompanionCommand) => callback(command);
    ipcRenderer.on('control:companionCommand', handler);
    return () => {
      ipcRenderer.removeListener('control:companionCommand', handler);
    };
  },
  getPurposeSessionRequest: (): Promise<PurposeSessionRequest | null> =>
    invoke('control:getPurposeSessionRequest'),
  acknowledgePurposeSessionRequest: (id: string): Promise<boolean> =>
    invoke('control:acknowledgePurposeSessionRequest', id),
  onPurposeSessionRequested: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('control:purposeSessionRequested', handler);
    return () => {
      ipcRenderer.removeListener('control:purposeSessionRequested', handler);
    };
  },
  onTriggerLeaveModal: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('control:triggerLeaveModal', handler);
    return () => {
      ipcRenderer.removeListener('control:triggerLeaveModal', handler);
    };
  },
  setMenuLanguage: (language: 'en' | 'ru'): Promise<boolean> => invoke('control:setMenuLanguage', language),
  onMenuCommand: (callback: (command: MenuCommand) => void) => {
    const handler = (_: unknown, command: MenuCommand) => callback(command);
    ipcRenderer.on('control:menuCommand', handler);
    return () => ipcRenderer.removeListener('control:menuCommand', handler);
  },
  onOpenFeedback: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('control:openFeedback', handler);
    return () => {
      ipcRenderer.removeListener('control:openFeedback', handler);
    };
  },
  getInstallationId: (): Promise<string> => invoke('control:feedback:installationId'),
  submitFeedback: (request: FeedbackSubmitRequest): Promise<FeedbackSubmitResult> =>
    invoke('control:feedback:submit', request),
  submitTelemetry: (request: TelemetrySubmitRequest): Promise<TelemetrySubmitResult> =>
    invoke('control:telemetry:submit', request),
  onTrayAction: (callback: (action: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, action: string) => callback(action);
    ipcRenderer.on('control:trayAction', handler);
    return () => {
      ipcRenderer.removeListener('control:trayAction', handler);
    };
  },
  plannerMdStatus: (vaultPath: string): Promise<PlannerMdStatus> =>
    invoke('control:plannerMdStatus', vaultPath),
  plannerMdListTemplates: (vaultPath: string): Promise<PlannerTemplate[]> =>
    invoke('control:plannerMdListTemplates', vaultPath),
  plannerMdReadDay: (vaultPath: string, date: string): Promise<DayMarkdownPlan | null> =>
    invoke('control:plannerMdReadDay', vaultPath, date),
  plannerMdApplyTemplate: (
    vaultPath: string,
    templateName: string,
    date: string,
    variables: Record<string, string>
  ): Promise<ApplyTemplateResult> =>
    invoke('control:plannerMdApplyTemplate', vaultPath, templateName, date, variables),
  plannerMdCreateTemplate: (
    vaultPath: string,
    name: string,
    content: string
  ): Promise<PlannerMdOpResult & { template?: PlannerTemplate }> =>
    invoke('control:plannerMdCreateTemplate', vaultPath, name, content),
  plannerMdSaveDayAsTemplate: (
    vaultPath: string,
    date: string,
    name: string
  ): Promise<PlannerMdOpResult & { template?: PlannerTemplate }> =>
    invoke('control:plannerMdSaveDayAsTemplate', vaultPath, date, name),
  plannerMdDuplicateTemplate: (
    vaultPath: string,
    name: string,
    newName: string
  ): Promise<PlannerMdOpResult & { template?: PlannerTemplate }> =>
    invoke('control:plannerMdDuplicateTemplate', vaultPath, name, newName),
  plannerMdDeleteTemplate: (vaultPath: string, name: string): Promise<PlannerMdOpResult> =>
    invoke('control:plannerMdDeleteTemplate', vaultPath, name),
  plannerMdWriteTemplate: (
    vaultPath: string,
    name: string,
    content: string
  ): Promise<PlannerMdOpResult & { template?: PlannerTemplate }> =>
    invoke('control:plannerMdWriteTemplate', vaultPath, name, content),
  plannerMdToggleTask: (
    vaultPath: string,
    date: string,
    taskIndex: number,
    completed: boolean
  ): Promise<PlannerMdTaskOpResult> =>
    invoke('control:plannerMdToggleTask', vaultPath, date, taskIndex, completed),
  plannerMdUpdateTaskTitle: (
    vaultPath: string,
    date: string,
    taskIndex: number,
    title: string
  ): Promise<PlannerMdTaskOpResult> =>
    invoke('control:plannerMdUpdateTaskTitle', vaultPath, date, taskIndex, title),
  plannerMdOpenFile: (filePath: string): Promise<PlannerMdOpResult> =>
    invoke('control:plannerMdOpenFile', filePath),
  plannerMdReadTemplate: (
    vaultPath: string,
    templateName: string
  ): Promise<PlannerMdOpResult & { content?: string }> =>
    invoke('control:plannerMdReadTemplate', vaultPath, templateName),
  plannerMdUpdateDaySchedule: (
    vaultPath: string,
    date: string,
    sectionBody: string
  ): Promise<PlannerMdOpResult & { path?: string }> =>
    invoke('control:plannerMdUpdateDaySchedule', vaultPath, date, sectionBody),
  onPlannerFileChanged: (callback: (payload: PlannerFileChangeEvent) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: PlannerFileChangeEvent) =>
      callback(payload);
    ipcRenderer.on('control:plannerFileChanged', handler);
    return () => {
      ipcRenderer.removeListener('control:plannerFileChanged', handler);
    };
  },
  // ── Automatic study-day execution (main scheduler → renderer session) ──
  autoExecGetStatus: (date?: string): Promise<AutoExecStatus> =>
    invoke('control:autoExec:getStatus', date),
  autoExecNotifyStatus: (): Promise<{ supported: boolean }> =>
    invoke('control:autoExec:notifyStatus'),
  onAutoExecStart: (
    callback: (req: AutoExecStartRequest) => Promise<AutoExecStartResult>
  ) => {
    const handler = (_event: Electron.IpcRendererEvent, req: AutoExecStartRequest) => {
      Promise.resolve().then(() => callback(req))
        .then((result) => invoke('control:autoExec:startResult', result, req.requestId))
        .catch((err: unknown) =>
          invoke('control:autoExec:startResult', {
            success: false,
            error: err instanceof Error ? err.message : String(err),
          }, req.requestId)
        );
    };
    ipcRenderer.on('control:autoExec:start', handler);
    return () => {
      ipcRenderer.removeListener('control:autoExec:start', handler);
    };
  },
  onAutoExecEnd: (
    callback: (req: AutoExecEndRequest) => Promise<AutoExecEndResult>
  ) => {
    const handler = (_event: Electron.IpcRendererEvent, req: AutoExecEndRequest) => {
      Promise.resolve().then(() => callback(req))
        .then((result) => invoke('control:autoExec:endResult', result, req.requestId))
        .catch((err: unknown) =>
          invoke('control:autoExec:endResult', {
            success: false,
            error: err instanceof Error ? err.message : String(err),
          }, req.requestId)
        );
    };
    ipcRenderer.on('control:autoExec:end', handler);
    return () => {
      ipcRenderer.removeListener('control:autoExec:end', handler);
    };
  },
  account: {
    getStatus: () => invoke('control:account:getStatus'),
    signIn: () => invoke('control:account:signIn'),
    cancelSignIn: () => invoke('control:account:cancelSignIn'),
    signOut: () => invoke('control:account:signOut'),
  },
  openLink: (url: string) => invoke('control:openLink', url),
  legal: {
    open: (doc: 'privacy' | 'terms') => invoke('control:legal:open', doc),
  },
  // ── Google Calendar two-way sync (tokens never reach the renderer) ───────
  googleCalendar: {
    getStatus: (): Promise<GoogleSyncStatus> => invoke('control:google:getStatus'),
    getClientState: (): Promise<{ configured: boolean; source?: string; hasSecret?: boolean }> =>
      invoke('control:google:getClientState'),
    connect: (includeTasks?: boolean): Promise<GoogleConnectResult> => invoke('control:google:connect', includeTasks),
    configure: (accountId: string, config: { calendarEnabled?: boolean; tasksEnabled?: boolean; selectedListIds?: string[] }) =>
      invoke('control:google:configure', accountId, config),
    disconnect: (): Promise<GoogleDisconnectResult> => invoke('control:google:disconnect'),
    removeLocalData: (): Promise<GoogleDisconnectResult> => invoke('control:google:removeLocalData'),
    listCalendars: (): Promise<GoogleListCalendarsResult> =>
      invoke('control:google:listCalendars'),
    selectCalendar: (calendarId: string): Promise<{ success: boolean; error?: string }> =>
      invoke('control:google:selectCalendar', calendarId),
    syncNow: (options?: { full?: boolean }): Promise<GoogleSyncNowResult> =>
      invoke('control:google:syncNow', options),
    resendTask: (taskId: string): Promise<IpcActionResult> => invoke('control:google:resendTask', taskId),
    resolveRemovals: (deleteInGoogle: boolean): Promise<IpcActionResult> => invoke('control:google:resolveRemovals', deleteInGoogle),
    saveApplied: (data: ControlAppData, requestId: string): boolean => ipcRenderer.sendSync('control:google:saveApplied', data, requestId) === true,
    applyChanges: (result: GoogleApplyResult, requestId: string): Promise<boolean> =>
      invoke('control:google:applyChanges', result, requestId),
    notifyOnline: (): Promise<boolean> =>
      invoke('control:google:notifyOnline'),
    getDiagnostics: (): Promise<{
      generatedAt: string;
      client: { configured: boolean; source?: string; hasSecret?: boolean };
      status: GoogleSyncStatus;
      log: string;
    }> => invoke('control:google:getDiagnostics'),
    onStatus: (callback: (status: GoogleSyncStatus) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, status: GoogleSyncStatus) =>
        callback(status);
      ipcRenderer.on('control:google:status', handler);
      return () => {
        ipcRenderer.removeListener('control:google:status', handler);
      };
    },
    onApplyChanges: (
      callback: (mutations: GoogleApplyMutations) => Promise<GoogleApplyResult>
    ) => {
      const handler = (_event: Electron.IpcRendererEvent, mutations: GoogleApplyMutations) => {
        Promise.resolve().then(() => callback(mutations))
          .then((result) => invoke('control:google:applyChanges', result, mutations.requestId))
          .catch((err: unknown) =>
            invoke('control:google:applyChanges', {
              success: false,
              error: err instanceof Error ? err.message : String(err),
            }, mutations.requestId)
          );
      };
      ipcRenderer.on('control:google:apply', handler);
      return () => {
        ipcRenderer.removeListener('control:google:apply', handler);
      };
    },
  },
});
