import { localPath } from './safeFiles';
import type * as T from '../../src/desktop/types';
import type * as H from '../../src/desktop/types/storeHealth';
import { isVaultTasksFolder } from '../../src/desktop/services/limits';
import { allowedApps, apps, bool, calendarId, date, dictionary, domains, endTime, id, integer, line, list, literal, nullable, num, optional, shape, str, stringOf, time } from './validation';

export const restrictionMode = literal('blocklist', 'allowlist');

export const controlAccount = shape<T.ControlAccount>({
  provider: literal('google'),
  subject: stringOf(255, /^[!-~]+$/),
  email: line,
});

export const controlAccountStatus = shape<T.ControlAccountStatus>({
  configured: bool,
  signingIn: bool,
  account: nullable(controlAccount),
  error: optional(line),
});

export const blockingStrategy = literal('dynamic_hosts', 'selfcontrol', 'none');
const installationIdValue = stringOf(36, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
/** Settings store the empty string until a random ID is generated. */
const installationIdSetting = (v: unknown): v is string => v === '' || installationIdValue(v);
/** Empty means the consenting install has not pinged yet. */
const telemetryDay = (v: unknown): v is string => v === '' || date(v);

export const studyMode = shape<T.StudyMode>({
  id,
  name: str,
  blocklist: domains,
  blockedApps: apps,
  allowlist: domains,
  allowedApps: optional(allowedApps),
  websiteRestrictionMode: optional(restrictionMode),
  appRestrictionMode: optional(restrictionMode),
  blockingStrategy,
  folderId: optional(str),
  isDefault: optional(bool),
  order: num,
  createdAt: str,
  icon: optional(str),
  color: optional(str),
  description: optional(str),
  workDuration: optional(num),
  breakDuration: optional(num),
  cycles: optional(num),
  longBreakDuration: optional(num),
  longBreakInterval: optional(num),
  allowBreakWebsites: optional(bool),
  countTowardStats: optional(bool),
  isChillMode: optional(bool),
});

export const modeFolder = shape<T.ModeFolder>({
  id,
  name: str,
  createdAt: str,
  color: optional(str),
  icon: optional(str),
});

export const activitySample = shape<T.ActivitySample>({
  t: num,
  app: str,
});

export const distractionEvent = shape<T.DistractionEvent>({
  t: num,
  kind: literal('app', 'site'),
  name: str,
  modeId: optional(str),
  modeName: optional(str),
});

export const note = shape<T.Note>({
  id,
  content: str,
  taskId: optional(str),
  taskTitle: optional(str),
  modeId: optional(str),
  modeName: optional(str),
  folderId: optional(str),
  pinned: optional(bool),
  createdAt: str,
  updatedAt: str,
});

export const noteFolder = shape<T.NoteFolder>({
  id,
  name: str,
  modeId: optional(str),
  createdAt: str,
  color: optional(str),
  icon: optional(str),
});

export const controlSession = shape<T.ControlSession>({
  id,
  modeId: str,
  modeName: str,
  modeIcon: str,
  isChillMode: bool,
  startTime: line,
  endTime: line,
  plannedWorkMinutes: num,
  actualWorkMinutes: num,
  actualWorkSeconds: optional(num),
  daySeconds: optional(dictionary(num, date)),
  taskMinutes: optional(dictionary(num)),
  extraCycles: optional(dictionary(num)),
  plannedCycles: num,
  completedCycles: num,
  status: literal('completed', 'cancelled', 'paused'),
  notes: optional(str),
  countTowardStats: bool,
  tasksTotal: optional(num),
  tasksCompleted: optional(num),
  taskTitles: optional(list(str)),
  completedTaskTitles: optional(list(str)),
  taskIds: optional(list(str)),
  wallMinutes: optional(num),
  pauseMinutes: optional(num),
  skippedPhases: optional(num),
  finishedEarly: optional(bool),
  skipReason: optional(str),
});

export const taskReviewState = shape<T.TaskReviewState>({
  intervalDays: num,
  dueDay: str,
  reps: num,
});

const googleTaskFields = shape<T.GoogleTaskFields>({
  title: str, description: str, scheduledDate: nullable(date), completed: bool, parentId: nullable(calendarId),
});

const googleTaskLink = shape<T.GoogleTaskLink>({
  accountId: id, listId: calendarId, remoteId: optional(calendarId),
  baseline: optional(googleTaskFields), createAttempted: optional(bool),
  timing: optional(shape<NonNullable<T.GoogleTaskLink['timing']>>({
    id: stringOf(512, /^[!-~]+$/), date, time: nullable(time),
  })),
});

export const googleTaskCalendarDeletion = shape<T.GoogleTaskCalendarDeletion>({
  accountId: id, blockId: id, eventId: optional(calendarId), calendarId: optional(calendarId),
});
export const googleTaskDeletion = shape<T.GoogleTaskDeletion>({ localId: id, link: googleTaskLink });
export const googleTaskListOption = shape<T.GoogleTaskListOption>({ id: calendarId, title: str });

export const taskItem = shape<T.TaskItem>({
  priority: optional(literal('high', 'medium', 'low', 'none')),
  description: optional(str),
  scheduledDate: optional(date),
  scheduledTime: optional(time),
  parentTaskId: optional(id),
  googleTask: optional(googleTaskLink),
  spazioProjectId: optional(stringOf(36, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)),
  id,
  title: str,
  completed: bool,
  order: num,
  modeId: optional(str),
  sessionId: optional(str),
  createdAt: str,
  completedAt: optional(str),
  cycles: optional(num),
  cyclesCompleted: optional(num),
  estimateMinutes: optional(num),
  workMinutes: optional(num),
  breakMinutes: optional(num),
  controlMinutes: optional(num),
  targetCount: optional(num),
  targetCountLabel: optional(str),
  doneCount: optional(num),
  review: optional(taskReviewState),
  source: optional(literal('calendar', 'manual')),
  sourceId: optional(str),
});

export const sessionPhase = literal('work', 'short_break', 'long_break', 'chill', 'idle', 'completed');

const focusStrictness = literal('locked', 'guarded', 'open');
export const activeSessionState = shape<T.ActiveSessionState>({
  strictness: optional(focusStrictness),
  id,
  modeId: str,
  modeName: str,
  modeIcon: str,
  modeColor: str,
  isChillMode: bool,
  workDurationMins: integer(0, 1440),
  breakDurationMins: integer(0, 1440),
  totalCycles: integer(1, 10000),
  currentCycle: integer(1, 10000),
  phase: sessionPhase,
  phaseStartTime: integer(0, Number.MAX_SAFE_INTEGER),
  phaseDurationSeconds: integer(0, 86400),
  accumulatedWorkSeconds: num,
  completedCyclesCount: num,
  extraCycles: optional(dictionary(num)),
  skippedPhases: optional(integer(0, Number.MAX_SAFE_INTEGER)),
  isPaused: bool,
  pauseStartedAt: nullable(num),
  totalPauseSecondsThisPhase: num,
  totalPauseSecondsAllPhases: optional(num),
  transitioning: optional(bool),
  taskIds: list(str),
  activeTaskId: nullable(str),
  completedTaskIds: list(str),
  blocklist: domains,
  blockedApps: apps,
  allowlist: optional(domains),
  allowedApps: optional(allowedApps),
  websiteRestrictionMode: optional(restrictionMode),
  appRestrictionMode: optional(restrictionMode),
  blockingStrategy,
  blockingOverride: optional(bool),
  countTowardStats: bool,
  allowBreakWebsites: optional(bool),
  startedAt: str,
  longBreakDurationMins: optional(num),
  longBreakInterval: optional(num),
  taskDwellSeconds: optional(dictionary(num)),
  dwellAtCycleStart: optional(dictionary(num)),
  daySeconds: optional(dictionary(num, date)),
  lastActiveAt: optional(num),
  taskCycleOffsets: optional(dictionary(num)),
  sourceBlockId: optional(str),
  sourceBlockDate: optional(str),
  scheduledEndAt: optional(num),
});

export const themeId = literal('light', 'dark');

export const googleCalendarConfig = shape<T.GoogleCalendarConfig>({
  connected: bool,
  calendarId,
  clientId: optional(stringOf(256, /^(?:[\w.-]+\.apps\.googleusercontent\.com)?$/)),
  clientSecret: (v): v is undefined => v === undefined,
  userEmail: optional(str),
  autoColorEvents: bool,
  defaultReminderMinutes: integer(0, 40320),
  lastSyncedAt: optional(str),
  autoSync: optional(bool),
});

export const obsidianSyncFormat = literal('individual', 'consolidated', 'both');

export const obsidianConfig = shape<T.ObsidianConfig>({
  enabled: bool,
  vaultPath: (v): v is string => v === '' || localPath(v),
  folderName: isVaultTasksFolder,
  syncFormat: obsidianSyncFormat,
  autoSync: bool,
  includeCompleted: bool,
  lastSyncedAt: optional(str),
});

export const autoExecuteConfig = shape<T.AutoExecuteConfig>({
  enabled: bool,
  reminders: optional(bool),
  notifyLeadMinutes: integer(0, 1440),
});

export const userSettings = shape<T.UserSettings>({
  todayPriority: optional(shape({ date: date, taskId: str })),
  userName: optional(str),
  setupCompleted: optional(bool),
  theme: themeId,
  followSystemTheme: optional(bool),
  clock: optional(literal('12', '24')),
  weekStart: optional(literal('monday', 'sunday')),
  soundEnabled: bool,
  soundVolume: num,
  launchAtLogin: bool,
  autoStartBreaks: bool,
  autoStartWork: bool,
  defaultModeId: str,
  quickFocusMinutes: optional(integer(1, 1440)),
  quickFocusBlocking: optional(bool),
  sessionStrictness: optional(focusStrictness),
  blockingEnabled: bool,
  blockingStrategy,
  dailyGoalMinutes: num,
  activityTracking: optional(shape({ enabled: bool })),
  googleCalendar: googleCalendarConfig,
  obsidian: optional(obsidianConfig),
  minimalModeOnControl: bool,
  reducedMotion: optional(bool),
  dyslexicFont: optional(bool),
  autoExecute: optional(autoExecuteConfig),
  feedbackTelemetryConsent: optional(bool),
  installationId: optional(installationIdSetting),
  lastTelemetryDate: optional(telemetryDay),
});

export const planGoal = shape<T.PlanGoal>({
  modeId: str,
  targetMinutes: num,
});

export const timeWindow = shape<T.TimeWindow>({
  start: time,
  end: endTime,
});

export const scheduleBlockKind = literal('task', 'event', 'reminder');

export const scheduleBlock = shape<T.ScheduleBlock>({
  id,
  date,
  startTime: time,
  endTime,
  kind: optional(scheduleBlockKind),
  modeId: str,
  modeName: str,
  modeIcon: str,
  modeColor: str,
  workDuration: num,
  breakDuration: num,
  cycles: num,
  status: literal('proposed', 'approved', 'synced', 'completed'),
  googleCalendarEventId: optional(calendarId),
  googleCalendarSyncedAt: optional(str),
  allDay: optional(bool),
  location: optional(str),
  description: optional(str),
  source: optional(literal('control', 'google')),
  googleCalendarId: optional(calendarId),
  googleEventETag: optional(str),
  googleRecurringEventId: optional(str),
  googleStart: optional(str),
  googleEnd: optional(str),
  googleStatus: optional(str),
  googleRaw: optional(str),
  recurrence: optional(list(str)),
  originTemplate: optional(str),
  originTemplateAppliedAt: optional(str),
  timerEnabled: optional(bool),
  controlMode: optional(bool),
  taskId: optional(str),
  taskTitle: optional(str),
  cycleIndex: optional(num),
  cyclesTotal: optional(num),
  importWarning: optional(str),
  createdAt: optional(str),
  updatedAt: optional(str),
});

export const dayPlan = shape<T.DayPlan>({
  date,
  goals: list(planGoal),
  timeWindows: list(timeWindow),
  blocks: list(scheduleBlock),
  isApproved: bool,
  updatedAt: str,
});

export const controlAppData = shape<T.ControlAppData>({
  modes: list(studyMode),
  modeFolders: optional(list(modeFolder)),
  activitySamples: optional(list(activitySample)),
  distractions: optional(list(distractionEvent)),
  notes: optional(list(note)),
  noteFolders: optional(list(noteFolder)),
  sessions: list(controlSession),
  tasks: list(taskItem),
  googleTaskDeletions: optional(list(googleTaskDeletion)),
  googleTaskCalendarDeletions: optional(list(googleTaskCalendarDeletion)),
  obsidianNoteArchive: optional(list(id)),
  activeSession: nullable(activeSessionState),
  settings: userSettings,
  plans: dictionary(dayPlan, date),
});

export const sessionBlockingRequest = shape<T.SessionBlockingRequest>({
  active: bool,
  sessionId: optional(str),
  globalBlockingEnabled: bool,
  blockingOverride: optional(bool),
  isChillMode: bool,
  phase: sessionPhase,
  allowBreakWebsites: optional(bool),
  blocklist: domains,
  blockedApps: apps,
  allowlist: optional(domains),
  allowedApps: optional(allowedApps),
  websiteRestrictionMode: optional(restrictionMode),
  appRestrictionMode: optional(restrictionMode),
  strategy: blockingStrategy,
  durationMinutes: optional(integer(1, 1440)),
});

export const traySessionInfo = shape<T.TraySessionInfo>({
  isActive: bool,
  timeRemainingStr: str,
  currentTaskTitle: optional(str),
  remainingTasksCount: optional(num),
  isPaused: bool,
  modeName: optional(str),
  progress: optional(num),
});

export const autoExecStartResult = shape<T.AutoExecStartResult>({
  success: bool,
  started: optional(bool),
  reason: optional(str),
  error: optional(str),
  blockingEnforced: optional(bool),
  blockingError: optional(str),
});

export const autoExecEndResult = shape<T.AutoExecEndResult>({
  success: bool,
  ended: optional(bool),
  reason: optional(str),
  error: optional(str),
});

export const googleApplyResult = shape<T.GoogleApplyResult>({
  success: bool,
  applied: optional(integer(0, 100_000)),
  error: optional(str),
});

export const blockerStatus = shape<T.BlockerStatus>({
  isActive: bool,
  strategy: blockingStrategy,
  blockedCount: num,
  blockedDomains: list(line),
  lastError: optional(str),
  selfControlAvailable: bool,
  hostsManageable: bool,
  verified: optional(bool),
  lastVerifiedAt: optional(num),
  helperInstalled: optional(bool),
  helperReady: optional(bool),
});

export const appBlockerStatus = shape<T.AppBlockerStatus>({
  isActive: bool,
  blockedApps: list(line),
  blockedCount: num,
  restrictionMode: optional(restrictionMode),
  allowedApps: optional(list(line)),
  allowedSafariDomains: optional(list(str)),
});

export const sessionBlockingResult = shape<T.SessionBlockingResult>({
  success: bool,
  active: bool,
  changed: bool,
  error: optional(str),
  blocker: blockerStatus,
  appBlocker: appBlockerStatus,
});

export const blockerHelperStatus = shape<T.BlockerHelperStatus>({
  installed: bool,
  outdated: optional(bool),
  ready: bool,
  path: str,
});

export const installedAppInfo = shape<T.InstalledAppInfo>({
  name: str,
  path: str,
  bundleId: optional(str),
  executable: optional(str),
});

export const googleSyncPhase = literal('unavailable', 'unconfigured', 'disconnected', 'connecting', 'syncing', 'idle', 'offline', 'auth_required', 'error');

export const googleSyncStatus = shape<T.GoogleSyncStatus>({
  calendarAccountId: optional(id),
  calendarEnabled: optional(bool),
  tasks: optional(shape<T.GoogleTaskSyncStatus>({
    accountId: id, authorized: bool, enabled: bool, lists: list(googleTaskListOption),
    selectedListIds: list(calendarId), error: optional(str), lastSyncedAt: optional(str),
    unconfirmed: optional(list(shape({ id, title: str }), 20)),
  })),
  available: bool,
  configured: bool,
  configSource: optional(str),
  connected: bool,
  needsReauth: bool,
  userEmail: optional(str),
  calendarId: optional(calendarId),
  phase: googleSyncPhase,
  syncing: bool,
  pendingOps: num,
  lastSyncedAt: optional(str),
  lastFullSyncAt: optional(str),
  lastError: optional(str),
  lastErrorCode: optional(str),
  conflictCount: num,
  insecureStorage: bool,
  localData: optional(literal('present', 'locked', 'unreadable')),
  importedCount: num,
  pushedCount: num,
});

export const googleCalendarOption = shape<T.GoogleCalendarOption>({
  id,
  summary: str,
  description: optional(str),
  primary: optional(bool),
  selected: optional(bool),
  accessRole: optional(str),
  backgroundColor: optional(str),
  foregroundColor: optional(str),
});

export const googleListCalendarsResult = shape<T.GoogleListCalendarsResult>({
  success: bool,
  calendars: list(googleCalendarOption),
  error: optional(str),
});

export const autoExecOccState = literal('pending', 'notified', 'starting', 'running', 'completed', 'skipped', 'failed');

export const autoExecOccurrence = shape<T.AutoExecOccurrence>({
  key: str,
  blockId: str,
  date,
  title: str,
  startTime: time,
  endTime,
  modeId: str,
  kind: optional(scheduleBlockKind),
  state: autoExecOccState,
  notifiedAt: optional(str),
  startedAt: optional(str),
  endedAt: optional(str),
  skippedAt: optional(str),
  skipReason: optional(str),
  error: optional(str),
  blockingEnforced: optional(bool),
  blockingError: optional(str),
});

export const autoExecStatus = shape<T.AutoExecStatus>({
  enabled: bool,
  notifyLeadMinutes: integer(0, 1440),
  notificationsSupported: bool,
  now: str,
  occurrences: list(autoExecOccurrence),
});

export const dayMdTask = shape<T.DayMdTask>({
  index: num,
  title: str,
  completed: bool,
  durationMinutes: optional(integer(1, 1440)),
  section: str,
  order: num,
});

export const dayMdSection = shape<T.DayMdSection>({
  title: str,
  tasks: list(dayMdTask),
});

export const dayMarkdownPlan = shape<T.DayMarkdownPlan>({
  date,
  exists: bool,
  path: str,
  title: str,
  templateName: optional(str),
  sections: list(dayMdSection),
  totalTasks: num,
  completedTasks: num,
  raw: str,
});

export const plannerTemplate = shape<T.PlannerTemplate>({
  name: str,
  path: str,
  title: str,
  variables: list(str),
  taskCount: num,
  sectionCount: num,
  updatedAt: str,
});

export const plannerMdStatus = shape<T.PlannerMdStatus>({
  enabled: bool,
  rootPath: str,
  daysDir: str,
  templatesDir: str,
  error: optional(str),
});

export const plannerMdOpResult = shape<T.PlannerMdOpResult>({
  success: bool,
  error: optional(str),
});

export const applyTemplateResult = shape<T.ApplyTemplateResult>({
  success: bool,
  error: optional(str),
  plan: optional(dayMarkdownPlan),
  replaced: optional(bool),
});

export const obsidianSyncResult = shape<T.ObsidianSyncResult>({
  success: bool,
  syncedCount: num,
  createdCount: num,
  updatedCount: num,
  folder: str,
  error: optional(str),
  fileIds: optional(list(str)),
  archivedIds: optional(list(id)),
});

export const obsidianTaskFile = shape<T.ObsidianTaskFile>({
  id: optional(id),
  fileName: str,
  unchanged: optional(bool),
  title: str,
  completed: bool,
  order: optional(num),
  modeName: optional(str),
  createdAt: optional(str),
  completedAt: optional(str),
});

export const tasksMdReadResult = shape<T.TasksMdReadResult>({
  success: bool,
  folder: str,
  tasks: list(obsidianTaskFile),
  incomplete: optional(bool),
  error: optional(str),
});

export const purposeSessionRequest = shape<T.PurposeSessionRequest>({
  version: literal(2),
  id,
  createdAt: (v): v is string => line(v) && v.length <= 40 && Number.isFinite(Date.parse(v)),
  modeId: stringOf(160, /^[^\x00-\x1f]*$/),
  purpose: stringOf(4096),
});

export const googleSyncNowResult = shape<T.GoogleSyncNowResult>({
  success: bool,
  error: optional(str),
  code: optional(literal('not_connected', 'sync_in_progress', 'offline', 'auth_required', 'unavailable')),
  created: optional(num),
  updated: optional(num),
  deleted: optional(num),
  imported: optional(num),
});

export const googleConnectResult = shape<T.GoogleConnectResult>({
  success: bool,
  error: optional(str),
  code: optional(literal('not_configured', 'already_connected', 'connection_in_progress', 'auth_failed', 'auth_denied', 'auth_cancelled', 'auth_timeout', 'unavailable')),
});

export const googleDisconnectResult = shape<T.GoogleDisconnectResult>({
  success: bool,
  error: optional(str),
});

export const googleApplyMutations = shape<T.GoogleApplyMutations>({
  requestId: id,
  taskChanges: optional(list(shape({ localId: id, expected: nullable(taskItem), task: nullable(taskItem), mergeEdits: optional(bool) }), 100)),
  acknowledgedTaskDeletions: optional(list(googleTaskDeletion, 100)),
  acknowledgedTaskCalendarDeletions: optional(list(googleTaskCalendarDeletion, 100)),
  upserts: list(shape({ localId: id, date, block: scheduleBlock, expectedExisting: optional(bool), expected: optional(scheduleBlock) })),
  removals: list(shape({ localId: id, date: optional(date) })),
});

const feedbackType = literal('bug', 'feature', 'general');

const feedbackSubmitShape = shape<T.FeedbackSubmitRequest>({
  type: feedbackType,
  subject: stringOf(120),
  description: stringOf(10_000),
  contactEmail: stringOf(254),
  includeDiagnostics: bool,
  theme: stringOf(20),
  // An empty ID is allowed only when diagnostics are not requested; the
  // renderer must not create an identifier just to open a report.
  installationId: installationIdSetting,
  screenshotBase64: optional(stringOf(7_000_000, /^[A-Za-z0-9+/=\s]*$/)),
  screenshotMimeType: optional(literal('image/png', 'image/jpeg', 'image/webp')),
  screenshotName: optional(stringOf(120)),
});

export const feedbackSubmitRequest = (value: unknown): value is T.FeedbackSubmitRequest =>
  feedbackSubmitShape(value) && (!value.includeDiagnostics || installationIdValue(value.installationId));

export const feedbackSubmitResult = shape<T.FeedbackSubmitResult>({
  success: bool,
  id: optional(stringOf(80)),
  error: optional(stringOf(500)),
  rateLimited: optional(bool),
});

export const telemetrySubmitRequest = shape<T.TelemetrySubmitRequest>({
  installationId: installationIdValue,
  eventType: literal('active', 'session_start', 'session_end'),
});

export const telemetrySubmitResult = shape<T.TelemetrySubmitResult>({
  success: bool,
  error: optional(stringOf(500)),
});

const affectedRecord = shape<H.AffectedRecord>({ kind: line, label: optional(str) });
export const saveProblem = shape<H.SaveProblem>({
  reason: literal('invalid', 'full', 'denied', 'disk', 'size', 'blocked'),
  records: optional(list(affectedRecord)),
});
export const recoveryNotice = shape<H.RecoveryNotice>({
  at: line, reason: literal('repaired', 'restored', 'empty'), count: integer(0, Number.MAX_SAFE_INTEGER),
  records: list(affectedRecord), from: optional(line),
});
export const storeHealth = shape<H.StoreHealth>({
  outcome: literal('fresh', 'ok', 'repaired', 'restored', 'failed'),
  failure: optional(literal('damaged', 'unreadable', 'newer', 'missing')),
  recovery: optional(recoveryNotice), earlierFile: bool, problem: optional(saveProblem),
});
export const storeCopy = shape<H.StoreCopy>({
  id: line, kind: literal('automatic', 'previous', 'before-update', 'before-restore', 'set-aside', 'current'), savedAt: line,
  tasks: num, sessions: num, plannerItems: num, notes: num, modes: num, damaged: num,
});
export const saveReply = shape<H.SaveReply>({
  status: literal('written', 'queued', 'failed'), problem: optional(saveProblem),
});
