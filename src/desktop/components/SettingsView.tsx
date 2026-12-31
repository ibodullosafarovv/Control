import { language, setLanguage, tr } from '../language';
import { clockStyle, weekStartDay } from '../services/timeStyle';
import { motionOff } from '../hooks/motionOff';
import { formatDayTime } from '../services/formatDate';
import SoftwareUpdates from './SoftwareUpdates';
import { TemporaryNotification } from './TemporaryNotification';
import React, { useState, useEffect, useRef } from 'react';
import './SettingsView.css';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';
import googleCalendarLogo from '../assets/integrations/googlecalendar.svg';
import googleTasksLogo from '../assets/integrations/googletasks.svg';
import obsidianLogo from '../assets/integrations/obsidian.svg';
import { ArrowLeft, Download, Upload, FolderOpen, RefreshCw, AlertCircle, ExternalLink, Trash2 } from 'lucide-react';
import {
  UserSettings, ThemeId, StudyMode, ControlAppData, TaskItem, ObsidianConfig,
  GoogleCalendarConfig, GoogleCalendarOption, AutoExecuteConfig,
} from '../types';
import { THEMES } from '../styles/themes';
import { obsidianService, resolveTasksFolder } from '../services/obsidian';
import { googleSyncMessage, useGoogleSyncStatus } from '../services/googleSync';
import { UnsentGoogleTasks } from './UnsentGoogleTasks';
import { vaultFolderProblem } from '../services/limits';
import { IS_WINDOWS, PLATFORM_NAME } from '../services/platform';
import { StoreCopies } from './StoreCopies';
import './StorageRecovery.css';
import { WebsiteBlockingSetup } from './WebsiteBlockingSetup';
import { useTemporaryMessage } from '../hooks/useTemporaryMessage';
import { GoogleSyncDisclosure, LegalLinks } from './GoogleDisclosure';

export type SettingsGroup = 'general' | 'accessibility' | 'blocking' | 'automation' | 'calendar' | 'obsidian' | 'privacy' | 'backup';

interface SettingsViewProps {
  settings: UserSettings;
  modes: StudyMode[];
  tasks?: TaskItem[];
  onSaveSettings: (settings: UserSettings) => void;
  /** The workspace was replaced by an automatic copy and must be read again. */
  onCopyRestored: () => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => Promise<void>;
  onBack: () => void;
  onEnableTelemetry: (enabled: boolean) => void;
  theme: ThemeId;
  /** The part to open on. The top when missing. */
  group?: SettingsGroup;
  focusSessionActive?: boolean;
  blockingLocked?: boolean;
}

function Group({ id, title, logo, action, children }: { id: SettingsGroup; title: string; logo?: string[]; action?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section id={`settings-${id}`} data-group={id} className="settings-group" aria-labelledby={`settings-${id}-title`}>
      <header>
        <h2 id={`settings-${id}-title`} tabIndex={-1}>{logo?.map(src => <img key={src} src={src} alt="" />)}{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

function Row({ name, hint, children }: { name: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode }) {
  return <div className="settings-row"><span><strong>{name}</strong>{hint && <small>{hint}</small>}</span>{children}</div>;
}

function SwitchRow({ name, hint, ...input }: { name: string; hint?: React.ReactNode } & Pick<React.ComponentProps<'input'>, 'checked' | 'disabled' | 'onChange'>) {
  return (
    <label className="settings-row">
      <span><strong>{name}</strong>{hint && <small>{hint}</small>}</span>
      <input type="checkbox" role="switch" className="settings-switch" aria-label={name} {...input} />
    </label>
  );
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  modes,
  tasks = [],
  onSaveSettings,
  onCopyRestored,
  onExportBackup,
  onImportBackup,
  onBack,
  onEnableTelemetry,
  theme,
  group,
  blockingLocked = false,
  focusSessionActive = false,
}) => {
  const root = useRef<HTMLDivElement>(null);
  const jump = (id: SettingsGroup, smooth = true) => {
    const target = root.current?.querySelector<HTMLElement>(`#settings-${id}`);
    target?.scrollIntoView({ block: 'start', behavior: smooth && !motionOff() ? 'smooth' : 'auto' });
    target?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  };
  useEffect(() => { if (group) jump(group, false); }, [group]);
  const { isDark } = THEMES[theme];

  const [isSyncingObsidian, setIsSyncingObsidian] = useState(false);
  const [startupError, setStartupError] = useState(false);
  const [obsidianFeedback, setObsidianFeedback] = useTemporaryMessage();

  const obsidianConfig: ObsidianConfig = settings.obsidian || {
    enabled: false,
    vaultPath: '',
    folderName: 'Tasks',
    syncFormat: 'both',
    autoSync: true,
    includeCompleted: true,
  };

  const [vaultLost, setVaultLost] = useState(false);
  useEffect(() => {
    let current = true;
    if (!obsidianConfig.enabled || !obsidianConfig.vaultPath) setVaultLost(false);
    else void obsidianService.vaultReady(obsidianConfig.vaultPath).then(ready => { if (current) setVaultLost(!ready); });
    return () => { current = false; };
  }, [obsidianConfig.enabled, obsidianConfig.vaultPath]);

  const [folderDraft, setFolderDraft] = useState<string | null>(null);
  const folderProblem = folderDraft === null ? undefined : vaultFolderProblem(folderDraft);
  const handleUpdateObsidian = (updates: Partial<ObsidianConfig>) => {
    const updated: ObsidianConfig = {
      ...obsidianConfig,
      ...updates,
    };
    handleUpdate({ obsidian: updated });
  };

  const handleChooseObsidianFolder = async () => {
    const res = await obsidianService.selectDirectory();
    if (!res.canceled && res.filePaths.length > 0) {
      handleUpdateObsidian({ vaultPath: res.filePaths[0] });
      setVaultLost(false);
      obsidianService.announceFolder();
      setObsidianFeedback({
        type: 'success',
        message: language === 'ru' ? `Выбрана папка: ${res.filePaths[0]}` : `Selected folder: ${res.filePaths[0]}`,
      });
    }
  };

  const handleManualSyncObsidian = async () => {
    if (!obsidianConfig.vaultPath) {
      setObsidianFeedback({
        type: 'error',
        message: tr("Please select an Obsidian folder first."),
      });
      return;
    }
    setIsSyncingObsidian(true);
    setObsidianFeedback(null);
    try {
      const res = await obsidianService.syncTasks(tasks, modes, obsidianConfig);
      if (res.success) {
        handleUpdateObsidian({ lastSyncedAt: new Date().toISOString() });
        setObsidianFeedback({
          type: 'success',
          message: language === 'ru' ? `Синхронизировано задач: ${res.syncedCount}. Создано: ${res.createdCount}, обновлено: ${res.updatedCount}. Папка «${res.folder}».` : `Synced ${res.syncedCount} tasks (${res.createdCount} new, ${res.updatedCount} updated) to "${res.folder}"`,
        });
      } else {
        setObsidianFeedback({
          type: 'error',
          message: res.error || tr("Failed to sync with Obsidian."),
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setObsidianFeedback({ type: 'error', message: msg });
    } finally {
      setIsSyncingObsidian(false);
    }
  };

  const handleRevealObsidianFolder = async () => {
    const target = resolveTasksFolder(obsidianConfig) || obsidianConfig.vaultPath;
    await obsidianService.openFolder(target || obsidianConfig.vaultPath);
  };

  const handleUpdate = (updates: Partial<UserSettings>) => {
    onSaveSettings({ ...settings, ...updates });
  };

  // ── Automatic study-day execution ────────────────────────────────────────
  // Mirrors `getAutoExecSettings` (autoExecPolicy): ON unless explicitly
  // turned off — the day planner starts timers + blocking on its own.
  const savedAutoExecute = settings.autoExecute ?? { enabled: true, notifyLeadMinutes: 5 };
  // Reminders used to follow automatic starts, so older settings keep that choice.
  const autoExecute = { ...savedAutoExecute, reminders: savedAutoExecute.reminders ?? savedAutoExecute.enabled };
  const [notificationsSupported, setNotificationsSupported] = useState<boolean | null>(null);
  useEffect(() => {
    if (!autoExecute.reminders || !window.controlAPI?.autoExecNotifyStatus) return;
    let cancelled = false;
    window.controlAPI.autoExecNotifyStatus().then(({ supported }) => {
      if (!cancelled) setNotificationsSupported(supported);
    }).catch(() => {
      if (!cancelled) setNotificationsSupported(null);
    });
    return () => { cancelled = true; };
  }, [autoExecute.reminders]);

  const handleUpdateAutoExecute = (updates: Partial<AutoExecuteConfig>) => {
    handleUpdate({ autoExecute: { ...autoExecute, ...updates } });
  };

  // ── Google Calendar sync controls ────────────────────────────────────────
  const gcalApi = typeof window !== 'undefined' ? window.controlAPI?.googleCalendar : undefined;
  const googleStatus = useGoogleSyncStatus();
  const taskSync = googleStatus.tasks;
  const googleCalendarConfig: GoogleCalendarConfig = settings.googleCalendar || {
    connected: false,
    calendarId: 'primary',
    autoColorEvents: false,
    defaultReminderMinutes: 10,
  };

  const [gcalCalendars, setGcalCalendars] = useState<GoogleCalendarOption[]>([]);
  const [gcalBusy, setGcalBusy] = useState<
    'connect' | 'sync' | 'full' | 'disconnect' | 'remove' | 'list' | null
  >(null);
  const [gcalFeedback, setGcalFeedback] = useTemporaryMessage();
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  React.useEffect(() => {
    if (!gcalApi || !googleStatus.connected) {
      setGcalCalendars([]);
      return;
    }
    let cancelled = false;
    gcalApi
      .listCalendars()
      .then((res) => {
        if (!cancelled && res.success) setGcalCalendars(res.calendars);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [gcalApi, googleStatus.connected, taskSync?.accountId]);

  const handleGcalFeedback = (type: 'success' | 'error', message: string) => {
    setGcalFeedback({ type, message });
  };

  const handleGcalConnect = async () => {
    if (!gcalApi) return;
    setGcalBusy('connect');
    setGcalFeedback(null);
    try {
      const res = await gcalApi.connect();
      if (res.success) {
        handleGcalFeedback('success', googleStatus.connected ? tr("Google permissions updated.") : tr("Connected. Initial sync has started."));
      } else if (res.code !== 'auth_cancelled') {
        handleGcalFeedback('error', res.error || tr("Could not connect to Google."));
      }
    } catch (err) {
      handleGcalFeedback('error', err instanceof Error ? err.message : String(err));
    } finally {
      setGcalBusy(null);
      setConfirmDisconnect(false);
    }
  };

  const handleGcalDisconnect = async (removeLocalData = false) => {
    if (!gcalApi) return;
    setGcalBusy(removeLocalData ? 'remove' : 'disconnect');
    setGcalFeedback(null);
    try {
      const res = removeLocalData ? await gcalApi.removeLocalData() : await gcalApi.disconnect();
      if (res.success) {
        handleGcalFeedback('success', removeLocalData
          ? tr("Disconnected and removed Google data from this device. Nothing was deleted in your Google account.")
          : tr("Disconnected from Google. Synced events and tasks stay on this device."));
      } else {
        handleGcalFeedback('error', res.error || tr("Could not disconnect."));
      }
    } catch (err) {
      handleGcalFeedback('error', err instanceof Error ? err.message : String(err));
    } finally {
      setGcalBusy(null);
      setConfirmDisconnect(false);
    }
  };

  const handleGcalSync = async (full: boolean) => {
    if (!gcalApi) return;
    setGcalBusy(full ? 'full' : 'sync');
    setGcalFeedback(null);
    try {
      const res = await gcalApi.syncNow({ full });
      handleGcalFeedback(res.success ? 'success' : 'error', googleSyncMessage(res));
    } catch (err) {
      handleGcalFeedback('error', err instanceof Error ? err.message : String(err));
    } finally {
      setGcalBusy(null);
    }
  };

  const handleSelectGcalCalendar = async (calendarId: string) => {
    if (!gcalApi || !calendarId) return;
    const res = await gcalApi.selectCalendar(calendarId).catch(() => ({ success: false, error: tr("Failed to select calendar.") }));
    if (res.success) {
      handleGcalFeedback('success', tr("Target calendar updated — syncing."));
      setGcalCalendars((prev) => prev.map((c) => ({ ...c, selected: c.id === calendarId })));
    } else {
      handleGcalFeedback('error', res.error || tr("Failed to select calendar."));
    }
  };

  const configureGoogle = async (config: { calendarEnabled?: boolean; tasksEnabled?: boolean; selectedListIds?: string[] }) => {
    if (!gcalApi || !taskSync) return;
    const result = await gcalApi.configure(taskSync.accountId, config).catch(() => ({ success: false, error: tr("Could not save Google sync settings.") }));
    if (!result.success) handleGcalFeedback('error', result.error || tr("Could not save Google sync settings."));
  };

  const handleToggleAutoSync = (enabled: boolean) => {
    handleUpdate({
      googleCalendar: { ...googleCalendarConfig, autoSync: enabled },
    });
  };

  const handleCopyDiagnostics = async () => {
    if (!gcalApi) return;
    try {
      const d = await gcalApi.getDiagnostics();
      const text = [
        `Control Google Sync diagnostics (${d.generatedAt})`,
        `client: configured=${d.client.configured} source=${d.client.source || '-'} hasSecret=${!!d.client.hasSecret}`,
        `status: phase=${d.status.phase} connected=${d.status.connected} needsReauth=${d.status.needsReauth} pendingOps=${d.status.pendingOps} lastError=${d.status.lastError || '-'} lastErrorCode=${d.status.lastErrorCode || '-'}`,
        '--- log ---',
        d.log,
      ].join('\n');
      await navigator.clipboard.writeText(text);
      handleGcalFeedback('success', tr("Diagnostics copied — paste them into chat."));
    } catch (err) {
      handleGcalFeedback('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // The same file can be chosen again.
    if (file) void onImportBackup(file);
  };

  const connecting = gcalBusy === 'connect' || googleStatus.phase === 'connecting';
  const reconnect = googleStatus.needsReauth || googleStatus.phase === 'auth_required';
  const leaving = gcalBusy === 'disconnect' || gcalBusy === 'remove';
  const jumps: [SettingsGroup, string][] = [
    ['general', tr("General")], ['accessibility', tr("Accessibility")], ['blocking', tr("Blocking")], ['automation', tr("Automation")],
    ['calendar', 'Google'], ['obsidian', 'Obsidian'], ['privacy', tr("Privacy")], ['backup', tr("Backup")],
  ];

  return (
    <div ref={root} className="settings-page control-page-flow">
      <header className="settings-header window-drag-region">
        <button type="button" onClick={onBack} className="control-icon-button" aria-label={tr("Close settings")} title={tr("Close settings")}>
          <ArrowLeft size={17} aria-hidden="true" />
        </button>
        <h1 className="control-page-title">{tr("Settings")}</h1>
      </header>
      <nav className="settings-jumps" aria-label={tr("Settings sections")}>
        {jumps.map(([id, label]) => <button key={id} type="button" data-group={id} onClick={() => jump(id)}>{label}</button>)}
      </nav>

      <Group id="general" title={tr("General")}>
        <Row name={tr("Appearance")}>
          <LiquidSegmentedControl aria-label={tr("Appearance")} value={settings.followSystemTheme ? 'auto' : settings.theme}
            onChange={value => handleUpdate(value === 'auto' ? { followSystemTheme: true } : { theme: value, followSystemTheme: false })}
            segments={([['auto', tr("Automatic")], ['light', tr("Light")], ['dark', tr("Dark")]] as const).map(([value, label]) => ({ value, label, color: 'var(--c)' }))} />
        </Row>
        <label className="settings-row">
          <span><strong>{language === 'ru' ? 'Язык' : 'Language'}</strong></span>
          <select className="settings-select" value={language} onChange={event => setLanguage(event.target.value === 'ru' ? 'ru' : 'en')}>
            <option value="en" lang="en">English</option>
            <option value="ru" lang="ru">Русский</option>
          </select>
        </label>
        <Row name={tr("Clock")}>
          <LiquidSegmentedControl aria-label={tr("Clock")} value={clockStyle()} onChange={clock => handleUpdate({ clock })}
            segments={[{ value: '24', label: '14:00', color: 'var(--c)' }, { value: '12', label: '2 PM', color: 'var(--c)' }]} />
        </Row>
        <Row name={tr("Week starts on")}>
          <LiquidSegmentedControl aria-label={tr("Week starts on")} value={weekStartDay()} onChange={weekStart => handleUpdate({ weekStart })}
            segments={[{ value: 'monday', label: tr("Monday"), color: 'var(--c)' }, { value: 'sunday', label: tr("Sunday"), color: 'var(--c)' }]} />
        </Row>
        {typeof window !== 'undefined' && window.controlAPI?.isPortable ? (
          <Row name={tr("Portable edition")} hint={tr("Install Control to enable launch at Windows sign-in and control:// links.")}>{null}</Row>
        ) : (
          <SwitchRow name={language === 'ru' ? `Запускать при входе в ${PLATFORM_NAME}` : `Launch at ${PLATFORM_NAME} login`} checked={settings.launchAtLogin}
            onChange={async (event) => {
              const enabled = event.target.checked;
              const saved = await window.controlAPI?.setLaunchAtLogin(enabled).catch(() => false);
              setStartupError(!saved);
              if (saved) handleUpdate({ launchAtLogin: enabled });
            }} />
        )}
        {startupError && <p className="settings-warning" role="alert">{tr("Could not update the startup setting. Check your system settings and try again.")}</p>}
        <SoftwareUpdates focusSessionActive={focusSessionActive} />
      </Group>

      <Group id="accessibility" title={tr("Accessibility")}>
        <SwitchRow name={tr("Reduce Animations & Motion")} checked={!!settings.reducedMotion}
          onChange={event => handleUpdate({ reducedMotion: event.target.checked })} />
        <SwitchRow name={tr("Dyslexia-Friendly Typography")} checked={!!settings.dyslexicFont}
          onChange={event => handleUpdate({ dyslexicFont: event.target.checked })} />
      </Group>

      <Group id="blocking" title={tr("Blocking")}>
        <SwitchRow name={tr("Enable blocking")} checked={settings.blockingEnabled !== false} disabled={blockingLocked}
          hint={blockingLocked ? tr("Blocking stays enabled during this protected session.") : undefined}
          onChange={event => handleUpdate({ blockingEnabled: event.target.checked })} />
        <div className="settings-row settings-blocking-setup"><WebsiteBlockingSetup /></div>
      </Group>

      <Group id="automation" title={tr("Automation")}>
        <SwitchRow name={tr("Start planned sessions automatically")} checked={autoExecute.enabled}
          hint={autoExecute.enabled ? tr("Runs while Control is open, even minimized. Manual sessions take priority; starts more than 10 minutes late are skipped. Quitting stops execution.") : undefined}
          onChange={event => handleUpdateAutoExecute({ enabled: event.target.checked })} />
        <SwitchRow name={tr("Remind me before planned sessions")} checked={autoExecute.reminders}
          onChange={event => handleUpdateAutoExecute({ reminders: event.target.checked })} />
        {autoExecute.reminders && (
          <label className="settings-row">
            <span><strong>{tr("Minutes before")}</strong></span>
            <input type="number" min={1} max={120} value={autoExecute.notifyLeadMinutes} className="settings-field settings-number"
              onChange={(event) => {
                const minutes = parseInt(event.target.value, 10);
                if (Number.isFinite(minutes)) handleUpdateAutoExecute({ notifyLeadMinutes: Math.max(1, Math.min(120, minutes)) });
              }} />
          </label>
        )}
        {autoExecute.reminders && notificationsSupported === false && (
          <p className="settings-warning">
            <AlertCircle size={15} aria-hidden="true" />
            <span>
              {tr("Native notifications are unavailable here — reminders can't be delivered.")}
              {IS_WINDOWS
                ? tr(" On Windows, enable them in Settings → System → Notifications → Control.")
                : tr(" On macOS, enable them in System Settings → Notifications → Control.")}
            </span>
          </p>
        )}
        <SwitchRow name={tr("Continue after a break")} hint={tr("Start the next focus block by itself. When off, the timer waits for you.")} checked={settings.autoStartWork}
          onChange={event => handleUpdate({ autoStartWork: event.target.checked })} />
      </Group>

      <Group id="calendar" title={tr("Google Calendar & Tasks")} logo={[googleCalendarLogo, googleTasksLogo]}
        action={!gcalApi ? <span className="settings-status">{tr("Not available in this build")}</span>
          : !googleStatus.connected ? (
            <button type="button" className="task-primary-button" onClick={() => void handleGcalConnect()} disabled={connecting}>
              <RefreshCw size={14} aria-hidden="true" className={gcalBusy === 'connect' ? 'animate-spin' : ''} />
              {gcalBusy === 'connect' ? tr("Waiting for Google…") : tr("Connect Google")}
            </button>
          ) : !confirmDisconnect && (
            <button type="button" className="control-quiet-button" onClick={() => setConfirmDisconnect(true)}>{tr("Disconnect")}</button>
          )}>
        {!gcalApi && <p>{tr("Google Calendar sync requires the desktop app. Open Control in Electron to connect.")}</p>}

        {/* Disclosure before consent */}
        {gcalApi && !googleStatus.connected && <GoogleSyncDisclosure />}

        {gcalApi && googleStatus.connected && confirmDisconnect && (
          <div className="settings-block">
            <strong>{tr("Disconnect Google?")}</strong>
            <p>
              {tr("Both options stop syncing and revoke Control’s access.")} <strong>{tr("Disconnect")}</strong> {tr("keeps synced events and tasks on this device.")} <strong>{tr("Disconnect and remove local data")}</strong> {tr("also removes events and tasks that came from Google and the Google links on your own items from this device. Nothing is deleted in your Google account.")}
            </p>
            <div className="settings-actions">
              <button type="button" className="control-quiet-button settings-danger" onClick={() => void handleGcalDisconnect(false)} disabled={leaving}>
                {gcalBusy === 'disconnect' ? tr("Disconnecting…") : tr("Disconnect")}
              </button>
              <button type="button" className="control-quiet-button settings-danger" onClick={() => void handleGcalDisconnect(true)} disabled={leaving}>
                {gcalBusy === 'remove' ? tr("Removing…") : tr("Disconnect and remove local data")}
              </button>
              <button type="button" className="control-quiet-button" onClick={() => setConfirmDisconnect(false)}>{tr("Cancel")}</button>
            </div>
          </div>
        )}

        {/* Google data left on this device after an ordinary disconnect */}
        {gcalApi && !googleStatus.connected && googleStatus.localData && (
          <div className="settings-block" data-google-local-data={googleStatus.localData}>
            <p>
              {googleStatus.localData === 'present'
                ? tr("Events and tasks synced from Google are still on this device.")
                : tr("Google data on this device cannot be decrypted, so Google sync is paused.")}
              {' '}{tr("Removing it does not delete anything in your Google account.")}
            </p>
            <div className="settings-actions">
              <button type="button" onClick={() => void handleGcalDisconnect(true)} disabled={gcalBusy === 'remove'} className="control-quiet-button">
                <Trash2 size={14} aria-hidden="true" /> {gcalBusy === 'remove' ? tr("Removing…") : tr("Remove Google data from this device")}
              </button>
            </div>
          </div>
        )}

        {gcalApi && googleStatus.connected && !confirmDisconnect && <>
          <Row name={googleStatus.userEmail || tr("Connected")} hint={<>
            <span role="status">{googleStatus.syncing ? tr("Syncing…")
              : googleStatus.phase === 'auth_required' ? tr("Authorization expired — reconnect")
              : googleStatus.phase === 'offline' ? tr("Offline (will sync when back online)")
              : googleStatus.phase === 'error' ? googleStatus.lastError || tr("Error")
              : googleStatus.lastSyncedAt ? `${tr("Calendar last synced")} ${formatDayTime(googleStatus.lastSyncedAt)}` : tr("Connected")}</span>
            {googleStatus.pendingOps > 0 && ` · ${googleStatus.pendingOps} ${language === 'ru' ? 'в очереди' : 'pending'}`}
            {(googleStatus.conflictCount || 0) > 0 && ` · ${googleStatus.conflictCount} ${language === 'ru' ? 'конфликтов' : 'conflicts'}`}
          </>}>
            <span className="settings-actions">
              <button type="button" className="control-quiet-button" onClick={() => void handleGcalSync(false)} disabled={gcalBusy !== null}>
                <RefreshCw size={14} aria-hidden="true" className={gcalBusy === 'sync' ? 'animate-spin' : ''} /> {tr("Sync Now")}
              </button>
              <button type="button" className="control-quiet-button" onClick={() => void handleGcalSync(true)} disabled={gcalBusy !== null}
                title={tr("Full re-sync from Google (rebuilds sync token, re-imports everything)")}>
                {tr("Full Resync")}
              </button>
            </span>
          </Row>

          {reconnect && (
            <Row name={tr("Authorization expired")} hint={tr("Reconnect to keep syncing. Your planner data and mappings are kept.")}>
              <button type="button" className="task-primary-button" onClick={() => void handleGcalConnect()} disabled={connecting}>
                {gcalBusy === 'connect' ? tr("Waiting for Google…") : tr("Reconnect")}
              </button>
            </Row>
          )}
          {googleStatus.insecureStorage && (
            <p className="settings-warning"><AlertCircle size={15} aria-hidden="true" /><span>{tr("Google sign-in tokens are stored without encryption from your operating system.")}</span></p>
          )}
          {googleStatus.lastError && googleStatus.phase !== 'auth_required' && googleStatus.phase !== 'error' && <p className="settings-warning">{googleStatus.lastError}</p>}

          {taskSync && (
            <fieldset disabled={googleStatus.syncing || gcalBusy !== null || googleStatus.phase === 'connecting'}>
              <legend className="sr-only">{tr("Google sync options")}</legend>
              <SwitchRow name={tr("Sync calendar events")} checked={googleStatus.calendarEnabled !== false}
                onChange={event => void configureGoogle({ calendarEnabled: event.target.checked })} />
              <SwitchRow name={tr("Sync tasks")} checked={taskSync.enabled} disabled={!taskSync.authorized}
                hint={taskSync.lastSyncedAt && !taskSync.error ? `${tr("Tasks last synced")} ${formatDayTime(taskSync.lastSyncedAt)}` : undefined}
                onChange={event => void configureGoogle({ tasksEnabled: event.target.checked })} />
              {(!taskSync.authorized || taskSync.error?.includes(tr("access was denied"))) && (
                <div className="settings-block">
                  <GoogleSyncDisclosure />
                  <button type="button" className="control-quiet-button" onClick={() => void handleGcalConnect()}>{tr("Authorize Google Tasks")}</button>
                </div>
              )}
              {taskSync.authorized && taskSync.enabled && (
                <div className="settings-block">
                  <p>{tr("Choose task lists to sync. To send a Control task to Google, choose a list when adding or editing it in Tasks or Planner.")}</p>
                  {taskSync.lists.map(list => (
                    <label key={list.id} className="settings-check">
                      <input type="checkbox" checked={taskSync.selectedListIds.includes(list.id)}
                        onChange={event => void configureGoogle({ selectedListIds: event.target.checked
                          ? [...taskSync.selectedListIds, list.id] : taskSync.selectedListIds.filter(id => id !== list.id) })} />
                      {list.title}
                    </label>
                  ))}
                  {!taskSync.lists.length && <p>{tr("No Google task lists available.")}</p>}
                </div>
              )}
              {taskSync.error && <p className="settings-warning" role="status">{taskSync.error}</p>}
              <UnsentGoogleTasks status={taskSync} />
            </fieldset>
          )}

          <label className="settings-row">
            <span><strong>{tr("Calendar for new events")}</strong></span>
            <select className="settings-select" value={googleStatus.calendarId || 'primary'} onChange={event => void handleSelectGcalCalendar(event.target.value)}
              disabled={gcalBusy === 'list' || googleStatus.syncing || googleStatus.calendarEnabled === false}>
              {gcalCalendars.length === 0 && <option value={googleStatus.calendarId || 'primary'}>{googleStatus.calendarId || 'primary'}</option>}
              {gcalCalendars.map(calendar => (
                <option key={calendar.id} value={calendar.id}>
                  {calendar.summary}
                  {calendar.primary ? tr(" (primary)") : ''}
                  {calendar.accessRole === 'reader' || calendar.accessRole === 'freeBusyReader' ? tr(" — read only") : ''}
                </option>
              ))}
            </select>
          </label>
          <SwitchRow name={tr("Background Calendar sync")} checked={googleCalendarConfig.autoSync !== false} onChange={event => handleToggleAutoSync(event.target.checked)} />
        </>}

        {gcalApi && (
          <details className="settings-details">
            <summary>{tr("Troubleshooting")}</summary>
            <button type="button" onClick={() => void handleCopyDiagnostics()} className="control-quiet-button"
              title={tr("Copy sanitized sync diagnostics (no tokens or secrets) for troubleshooting")}>
              {tr("Copy diagnostics")}
            </button>
          </details>
        )}
        <TemporaryNotification feedback={gcalFeedback} onDismiss={() => setGcalFeedback(null)} isDark={isDark} />
      </Group>

      <Group id="obsidian" title="Obsidian" logo={[obsidianLogo]}>
        <SwitchRow name={tr("Enable Obsidian sync")} checked={obsidianConfig.enabled}
          hint={!obsidianConfig.enabled ? tr("Sync tasks as Markdown in your vault.") : !obsidianConfig.vaultPath ? tr("Not connected") : vaultLost ? tr("Choose the vault again") : undefined}
          onChange={event => handleUpdateObsidian({ enabled: event.target.checked })} />
        {obsidianConfig.enabled && <>
          <Row name={tr("Vault")} hint={<span className="settings-path">{obsidianConfig.vaultPath || tr("No vault selected.")}</span>}>
            <span className="settings-actions">
              {obsidianConfig.vaultPath && (
                <button type="button" className="control-quiet-button" onClick={() => void handleRevealObsidianFolder()}>
                  <ExternalLink size={14} aria-hidden="true" /> {IS_WINDOWS ? tr("Reveal in Explorer") : tr("Reveal in Finder")}
                </button>
              )}
              <button type="button" className={obsidianConfig.vaultPath ? 'control-quiet-button' : 'task-primary-button'} onClick={() => void handleChooseObsidianFolder()}>
                <FolderOpen size={14} aria-hidden="true" /> {obsidianConfig.vaultPath ? tr("Change Folder...") : tr("Choose Folder...")}
              </button>
            </span>
          </Row>
          {vaultLost && <p role="alert" className="settings-warning">{tr("Control can’t open this folder, so nothing is syncing. If it’s on another disk, connect the disk. Otherwise choose the folder again.")}</p>}
          <label className="settings-row">
            <span><strong>{tr("Tasks subfolder within Control/ (optional)")}</strong></span>
            <input type="text" className="settings-field" placeholder={tr("e.g. Tasks")} value={folderDraft ?? (obsidianConfig.folderName || '')}
              aria-invalid={!!folderProblem} aria-describedby={folderProblem ? 'vault-folder-problem' : undefined}
              onChange={(event) => {
                const folderName = event.target.value;
                // Keep an unusable name on screen, but never send it to the store.
                if (vaultFolderProblem(folderName)) return setFolderDraft(folderName);
                setFolderDraft(null);
                handleUpdateObsidian({ folderName });
              }} />
          </label>
          {folderProblem && <p id="vault-folder-problem" role="alert" className="settings-warning">{folderProblem} {tr("Until then, Control keeps using “")}{obsidianConfig.folderName || 'Tasks'}”.</p>}
          <Row name={tr("Task files")} hint={obsidianConfig.syncFormat === 'both' ? tr("One note per task and a shared task list.") : obsidianConfig.syncFormat === 'individual' ? tr("One note for each task.") : tr("All tasks in one note.")}>
            <LiquidSegmentedControl aria-label={tr("Task files")} value={obsidianConfig.syncFormat} onChange={syncFormat => handleUpdateObsidian({ syncFormat })}
              segments={([['both', tr("Both")], ['individual', tr("Individual Notes")], ['consolidated', tr("Single Backlog")]] as const).map(([value, label]) => ({ value, label, color: 'var(--c)' }))} />
          </Row>
          <SwitchRow name={tr("Automatic sync")} hint={tr("Sync when tasks are added, edited, or completed.")} checked={obsidianConfig.autoSync}
            onChange={event => handleUpdateObsidian({ autoSync: event.target.checked })} />
          <SwitchRow name={tr("Include completed tasks")} checked={obsidianConfig.includeCompleted}
            onChange={event => handleUpdateObsidian({ includeCompleted: event.target.checked })} />
          <Row name={tr("Sync now")} hint={obsidianConfig.lastSyncedAt && `${tr("Last synced:")} ${formatDayTime(obsidianConfig.lastSyncedAt)}`}>
            <button type="button" className="control-quiet-button" onClick={() => void handleManualSyncObsidian()} disabled={isSyncingObsidian || !obsidianConfig.vaultPath}>
              <RefreshCw size={14} aria-hidden="true" className={isSyncingObsidian ? 'animate-spin' : ''} /> {isSyncingObsidian ? tr("Syncing to Obsidian...") : tr("Sync now")}
            </button>
          </Row>
        </>}
        <TemporaryNotification feedback={obsidianFeedback} onDismiss={() => setObsidianFeedback(null)} isDark={isDark} />
      </Group>

      <Group id="privacy" title={tr("Privacy")}>
        <SwitchRow name={tr("App activity")} checked={settings.activityTracking?.enabled !== false}
          hint={tr("Records which app is in front, so Stats can show where your time went. It stays on this computer. Turning it off keeps what was already recorded.")}
          onChange={event => handleUpdate({ activityTracking: { enabled: event.target.checked } })} />
        <SwitchRow name={tr("Anonymous usage telemetry")} checked={settings.feedbackTelemetryConsent === true}
          hint={<>{tr("Off by default. Sends one anonymous “app opened” event per UTC day. A random install ID is generated in Control and shared with that event — it is never derived from your machine.")} {tr("Telemetry never includes task names, notes, browsing history, blocked sites, or calendar contents. Turning this off stops future events immediately.")}</>}
          onChange={event => onEnableTelemetry(event.target.checked)} />
        <LegalLinks />
      </Group>

      <Group id="backup" title={tr("Backup and restore")}>
        <p>{tr("Backups are not encrypted and include events and tasks synced from Google. Store them somewhere you trust.")}</p>
        <div className="settings-actions">
          <button type="button" className="control-quiet-button" onClick={onExportBackup}><Download size={15} aria-hidden="true" /> {tr("Export backup")}</button>
          <label className="control-quiet-button"><Upload size={15} aria-hidden="true" /> {tr("Restore backup")}<input type="file" accept=".json" onChange={handleFileUpload} className="sr-only" /></label>
          {typeof window !== 'undefined' && window.controlAPI?.openBackupFolder && (
            <button type="button" className="control-quiet-button" onClick={() => void window.controlAPI?.openBackupFolder()}>{tr("Show safety copies")}</button>
          )}
        </div>
        <p>{tr("Restoring replaces your current data. Control asks first and saves a safety copy, without items synced from Google.")}</p>
        {typeof window !== 'undefined' && window.controlAPI?.storeCopies && (
          <details className="settings-details">
            <summary>{tr("Automatic copies")}</summary>
            <p>{tr("Control keeps one copy a day for 7 days and one before each new version. Restoring keeps your current data as another copy.")}</p>
            <StoreCopies onRestored={onCopyRestored} disabled={focusSessionActive} />
          </details>
        )}
      </Group>
    </div>
  );
};
