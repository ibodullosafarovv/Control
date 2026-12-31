import * as m from './ipcModels';
import { apps, bool, bounded, isRecord, calendarId, date, dictionary, domains, id, integer, leaf, line, literal, num,
  list, nullable, optional, shape, str, stringOf, type Guard } from './validation';
import { canUseVault, localPath } from './safeFiles';
import type { SpazioDataChange } from '../../src/desktop/types/spazio';
import { isSpazioReply, spazioDispatchId } from './spazioBridge';
import { isValidCompanionCommand } from './companion';
import type { IpcActionResult, ObsidianConfig, GoogleSyncStatus, BlockerStatus } from '../../src/desktop/types';

import type { SoftwareUpdateStatus } from '../../src/desktop/types/softwareUpdates';

const updateStatus: Guard<SoftwareUpdateStatus> = (value): value is SoftwareUpdateStatus => {
  const base = { version: str, lastCheck: nullable(num) };
  return shape({ ...base, phase: literal('unavailable', 'idle', 'checking', 'current') })(value)
    || shape({ ...base, phase: literal('downloading'), target: str, percent: num })(value)
    || shape({ ...base, phase: literal('ready', 'installing'), target: str })(value)
    || shape({ ...base, phase: literal('error'), message: str })(value);
};

function endpoint<A extends unknown[], R>(
  inputs: { [K in keyof A]: Guard<A[K]> }, output: Guard<R>, failure: (reason: string) => NoInfer<R>
) {
  const accepts = (args: unknown[]): args is A => args.length <= inputs.length && bounded(args) &&
    inputs.every((g, i) => g(args[i]));
  return { accepts, output, failure };
}

const fail = (error: string) => ({ success: false, error });
const op = <A extends unknown[]>(...args: { [K in keyof A]: Guard<A[K]> }) =>
  endpoint(args, m.plannerMdOpResult, fail);
const actionResult: Guard<IpcActionResult> = (v): v is IpcActionResult =>
  m.plannerMdOpResult(v) && (v.success || typeof v.error === 'string');
const action = <A extends unknown[]>(...args: { [K in keyof A]: Guard<A[K]> }) =>
  endpoint(args, actionResult, error => ({ success: false, error }));
const flag = <A extends unknown[]>(...args: { [K in keyof A]: Guard<A[K]> }) =>
  endpoint(args, bool, () => false);
const vault: Guard<string> = (v): v is string => localPath(v) && canUseVault(v);
const config: Guard<ObsidianConfig> = (v): v is ObsidianConfig => m.obsidianConfig(v) && vault(v.vaultPath);
const blocks = list(m.scheduleBlock, 10_000);
const index = integer(0, 100_000);
const syncFailure = (error: string) => ({ ...fail(error), syncedCount: 0, createdCount: 0, updatedCount: 0, folder: '' });
const templateResult = shape({ success: bool, error: optional(str), template: optional(m.plannerTemplate) });
const webFailure = (lastError: string): BlockerStatus => ({
  isActive: false, strategy: 'none', blockedCount: 0, blockedDomains: [], selfControlAvailable: false,
  hostsManageable: false, verified: false, lastError,
});
const appFailure = () => ({ isActive: false, blockedApps: [], blockedCount: 0 });
const sessionFailure = (error: string) => ({
  ...fail(error), active: false, changed: false, blocker: webFailure(error), appBlocker: appFailure(),
});
const googleFailure = (lastError: string): GoogleSyncStatus => ({
  available: false, configured: false, connected: false, needsReauth: false, phase: 'error', syncing: false,
  pendingOps: 0, conflictCount: 0, importedCount: 0, pushedCount: 0, insecureStorage: false, lastError,
});
const legalDocument = (v: unknown): v is 'privacy' | 'terms' => v === 'privacy' || v === 'terms';
const webLink = (v: unknown): v is string => {
  if (typeof v !== 'string' || v.length > 4096) return false;
  try { return ['https:', 'http:', 'mailto:'].includes(new URL(v).protocol); } catch { return false; }
};
const accountFailure = (error: string) => ({ configured: false, signingIn: false, account: null, error });
const spazioTasksChange = shape({ tasks: list(m.taskItem) });
const spazioSessionChange = shape({ activeSession: m.activeSessionState });
const spazioDataChange = (value: unknown): value is SpazioDataChange =>
  spazioTasksChange(value) || spazioSessionChange(value);
const clientState = shape({ configured: bool, source: optional(line), hasSecret: optional(bool) });
const diagnostics = shape({ generatedAt: line, client: clientState, status: m.googleSyncStatus, log: str });
const feedbackFailure = (error: string, rateLimited = false) => ({ success: false, error, rateLimited });
const telemetryFailure = (error: string) => ({ success: false, error });
/** Empty means "unavailable"; otherwise only a random UUID v4 crosses the bridge. */
const installationIdReply = (v: unknown): v is string => v === '' ||
  stringOf(36, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)(v);

/**
 * Saves are only checked for their outer type here. The store checks every
 * record, so one bad record is reported instead of refusing the whole save.
 */
const workspaceInput: Guard<object> = (value): value is object => isRecord(value);

/** Wire inventory. Every registration and every preload invoke must use a key here. */
export const contracts = {
  'control:timePickerHaptic': flag(),
  'control:getData': endpoint([], nullable(m.controlAppData), () => null),
  'control:saveData': endpoint([workspaceInput, optional(bool)], m.saveReply,
    error => ({ status: 'failed' as const, problem: { reason: error === 'Invalid request.' ? 'size' as const : 'disk' as const } })),
  'control:commitWorkspace': flag(workspaceInput),
  'control:storeHealth': endpoint([], nullable(m.storeHealth), () => null),
  'control:storeCopies': endpoint([], list(m.storeCopy), () => []),
  'control:restoreCopy': action(id),
  'control:startEmpty': action(),
  'control:retryLoad': endpoint([], nullable(m.storeHealth), () => null),
  'control:retrySave': flag(),
  'control:confirmRecovery': action(),
  'control:restoreBackup': flag(m.controlAppData, bool),
  'control:openBackupFolder': flag(),
  'control:spazioSave': flag(spazioDataChange),
  'control:spazioReady': flag(),
  'control:spazioReply': flag(spazioDispatchId, isSpazioReply),
  'control:startBlocking': op(domains, m.blockingStrategy),
  'control:stopBlocking': op(),
  'control:getBlockerStatus': endpoint([], m.blockerStatus, webFailure),
  'control:startAppBlocking': op(apps),
  'control:stopAppBlocking': op(),
  'control:getAppBlockerStatus': endpoint([], m.appBlockerStatus, appFailure),
  'control:syncSessionBlocking': endpoint([m.sessionBlockingRequest], m.sessionBlockingResult, sessionFailure),
  'control:stopSessionBlocking': endpoint([], m.sessionBlockingResult, sessionFailure),
  'control:getBlockerHelperStatus': endpoint([], m.blockerHelperStatus, () => ({ installed: false, ready: false, path: '' })),
  'control:installBlockerHelper': op(),
  'control:removeBlockerHelper': op(),
  'control:installedApps': endpoint([], list(m.installedAppInfo), () => []),
  'control:installedAppIcon': endpoint([stringOf(1024)], str, () => ''),
  'control:updateTraySession': action(m.traySessionInfo),
  'control:sendNotification': action(stringOf(120), stringOf(500)),
  'control:setDockIconAppearance': action(bool),
  'control:setMenuLanguage': flag(literal('en', 'ru')),
  'control:setLaunchAtLogin': flag(bool),
  'control:openSelfControl': op(domains, integer(1, 1440)),
  'control:activitySetEnabled': endpoint([bool], shape({ success: bool, running: optional(bool), error: optional(str) }), fail),
  'control:openQuickNote': op(),
  'control:saveQuickNote': endpoint([stringOf(20000)], shape({ success: bool, note: optional(m.note), error: optional(str) }), fail),
  'control:exportToIcs': endpoint([blocks], shape({ success: bool, filePath: optional(localPath), error: optional(str) }), fail),
  'control:selectDirectory': endpoint([], shape({ canceled: bool, filePaths: list(localPath, 1) }), () => ({ canceled: true, filePaths: [] })),
  'control:syncToObsidian': endpoint([list(m.taskItem), list(m.studyMode), config, optional(list(id))], m.obsidianSyncResult, syncFailure),
  'control:tasksMdRead': endpoint([config], m.tasksMdReadResult, error => ({ ...fail(error), folder: '', tasks: [] })),
  'control:syncNotesToObsidian': endpoint([list(m.note), list(m.noteFolder), config], m.obsidianSyncResult, syncFailure),
  'control:vaultReady': flag(vault),
  'control:openPath': op(localPath),
  'control:getCompanionCommand': endpoint([], nullable(isValidCompanionCommand), () => null),
  'control:acknowledgeCompanionCommand': flag(id),
  'control:getPurposeSessionRequest': endpoint([], nullable(m.purposeSessionRequest), () => null),
  'control:acknowledgePurposeSessionRequest': flag(id),
  'control:updates:status': endpoint([], updateStatus, error => ({ phase: 'error' as const, version: '', lastCheck: null, message: error })),
  'control:updates:check': action(),
  'control:updates:restart': action(),
  'control:requestQuit': action(),
  'control:confirmQuit': action(),
  'control:minimizeToTray': action(),
  'control:plannerMdStatus': endpoint([vault], m.plannerMdStatus, error => ({
    enabled: false, rootPath: '', templatesDir: '', daysDir: '', error,
  })),
  'control:plannerMdListTemplates': endpoint([vault], list(m.plannerTemplate), () => []),
  'control:plannerMdReadDay': endpoint([vault, date], nullable(m.dayMarkdownPlan), () => null),
  'control:plannerMdApplyTemplate': endpoint([vault, leaf, date, dictionary(stringOf(4096), k => /^[\w-]{1,80}$/.test(k), 100)], m.applyTemplateResult, fail),
  'control:plannerMdCreateTemplate': endpoint([vault, leaf, str], templateResult, fail),
  'control:plannerMdSaveDayAsTemplate': endpoint([vault, date, leaf], templateResult, fail),
  'control:plannerMdDuplicateTemplate': endpoint([vault, leaf, leaf], templateResult, fail),
  'control:plannerMdWriteTemplate': endpoint([vault, leaf, str], templateResult, fail),
  'control:plannerMdDeleteTemplate': op(vault, leaf),
  'control:plannerMdToggleTask': endpoint([vault, date, index, bool], m.applyTemplateResult, fail),
  'control:plannerMdUpdateTaskTitle': endpoint([vault, date, index, line], m.applyTemplateResult, fail),
  'control:plannerMdOpenFile': op(localPath),
  'control:plannerMdReadTemplate': endpoint([vault, leaf], shape({ success: bool, error: optional(str), content: optional(str) }), fail),
  'control:plannerMdUpdateDaySchedule': endpoint([vault, date, str], shape({ success: bool, error: optional(str), path: optional(localPath) }), fail),
  'control:autoExec:getStatus': endpoint([optional(date)], m.autoExecStatus, () => ({
    enabled: false, notifyLeadMinutes: 0, notificationsSupported: false, now: new Date().toISOString(), occurrences: [],
  })),
  'control:autoExec:notifyStatus': endpoint([], shape({ supported: bool }), () => ({ supported: false })),
  'control:autoExec:startResult': flag(m.autoExecStartResult, id),
  'control:autoExec:endResult': flag(m.autoExecEndResult, id),
  'control:account:getStatus': endpoint([], m.controlAccountStatus, accountFailure),
  'control:account:signIn': endpoint([], m.controlAccountStatus, accountFailure),
  'control:account:cancelSignIn': flag(),
  'control:account:signOut': endpoint([], m.controlAccountStatus, accountFailure),
  'control:legal:open': flag(legalDocument),
  'control:openLink': flag(webLink),
  'control:google:getStatus': endpoint([], m.googleSyncStatus, googleFailure),
  'control:google:getClientState': endpoint([], clientState, () => ({ configured: false })),
  'control:google:configure': op(id, shape({ calendarEnabled: optional(bool), tasksEnabled: optional(bool), selectedListIds: optional(list(calendarId)) })),
  'control:google:connect': endpoint([optional(bool)], m.googleConnectResult, fail),
  'control:google:disconnect': endpoint([], m.googleDisconnectResult, fail),
  'control:google:removeLocalData': endpoint([], m.googleDisconnectResult, fail),
  'control:google:listCalendars': endpoint([], m.googleListCalendarsResult, error => ({ ...fail(error), calendars: [] })),
  'control:google:selectCalendar': op(calendarId),
  'control:google:syncNow': endpoint([optional(shape({ full: optional(bool) }))], m.googleSyncNowResult, fail),
  'control:google:resendTask': action(id),
  'control:google:resolveRemovals': action(bool),
  'control:google:saveApplied': flag(workspaceInput, id),
  'control:google:applyChanges': flag(m.googleApplyResult, id),
  'control:google:notifyOnline': flag(),
  'control:google:getDiagnostics': endpoint([], diagnostics, error => ({
    generatedAt: new Date().toISOString(), client: { configured: false }, status: googleFailure(error), log: '',
  })),
  'control:feedback:installationId': endpoint([], installationIdReply, () => ''),
  'control:feedback:submit': endpoint([m.feedbackSubmitRequest], m.feedbackSubmitResult, error => feedbackFailure(error)),
  'control:telemetry:submit': endpoint([m.telemetrySubmitRequest], m.telemetrySubmitResult, telemetryFailure),
};

export type Channel = keyof typeof contracts;
export type Args<C extends Channel> = typeof contracts[C]['accepts'] extends (v: unknown[]) => v is (infer A extends unknown[]) ? A : never;
export type Reply<C extends Channel> = typeof contracts[C]['output'] extends Guard<infer R> ? R : never;
