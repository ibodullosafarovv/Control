import { language, setLanguage, tr } from '../language';
import { formatDayTime } from '../services/formatDate';
import SoftwareUpdates from './SoftwareUpdates';
import { TemporaryNotification } from './TemporaryNotification';
import React, { useState, useEffect } from 'react';
import './SettingsView.css';
import './SettingsPalette.css';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';
import googleCalendarLogo from '../assets/integrations/googlecalendar.svg';
import googleTasksLogo from '../assets/integrations/googletasks.svg';
import obsidianLogo from '../assets/integrations/obsidian.svg';
import { 
  ArrowLeft, Download, Upload,
  FolderOpen, RefreshCw, FileText, AlertCircle, ExternalLink,
  Layers, CalendarCheck, Trash2, Link2Off, Zap, Bell, SlidersHorizontal, Plug, Accessibility
} from 'lucide-react';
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

interface SettingsViewProps {
  settings: UserSettings;
  modes: StudyMode[];
  tasks?: TaskItem[];
  onSaveSettings: (settings: UserSettings) => void;
  /** The workspace was replaced by an automatic copy and must be read again. */
  onCopyRestored: () => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => Promise<void>;
  onBackToTasks: () => void;
  onEnableTelemetry: (enabled: boolean) => void;
  theme: ThemeId;
  section?: 'settings' | 'obsidian' | 'calendar';
  focusSessionActive?: boolean;
  blockingLocked?: boolean;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  modes,
  tasks = [],
  onSaveSettings,
  onCopyRestored,
  onExportBackup,
  onImportBackup,
  onBackToTasks,
  onEnableTelemetry,
  theme,
  section = 'settings',
  blockingLocked = false,
  focusSessionActive = false,
}) => {
  const [settingsTab, setSettingsTab] = useState<'general' | 'accessibility' | 'integrations' | 'automation'>(section === 'obsidian' || section === 'calendar' ? 'integrations' : 'general');
  const [integrationTab, setIntegrationTab] = useState<'calendar' | 'obsidian'>(section === 'obsidian' ? 'obsidian' : 'calendar');
  const currentTheme = THEMES[theme];
  const isDark = currentTheme.isDark;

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
        message: `Selected folder: ${res.filePaths[0]}`,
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
    if (settingsTab !== 'automation' || !autoExecute.reminders || !window.controlAPI?.autoExecNotifyStatus) return;
    let cancelled = false;
    window.controlAPI.autoExecNotifyStatus().then(({ supported }) => {
      if (!cancelled) setNotificationsSupported(supported);
    }).catch(() => {
      if (!cancelled) setNotificationsSupported(null);
    });
    return () => { cancelled = true; };
  }, [settingsTab, autoExecute.reminders]);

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

  return (
    <div className="flex-1 flex flex-col p-6 sm:p-8 max-w-5xl mx-auto w-full select-none overflow-y-auto space-y-6">
      {/* Header */}
      <div 
        className="window-drag-region flex items-center justify-between pb-6 border-b"
        style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
      >
        <div className="flex items-center space-x-3">
          <button
            onClick={onBackToTasks}
            className="p-2 ui-radius-control liquid-glass border cursor-pointer"
            style={{ color: currentTheme.textSecondary }}
            aria-label={tr("Close settings")} title={tr("Close settings")}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 
              className="text-2xl font-bold tracking-tight"
              style={{ color: currentTheme.textPrimary }}
            >
              {tr("Settings")}
            </h1>
          </div>
        </div>
      </div>

      <div className="control-preferences-layout">
      <LiquidSegmentedControl
        navigation
        className="settings-navigation"
        aria-label={tr("Settings sections")}
        value={settingsTab}
        onChange={setSettingsTab}
        segments={([
          ['general', tr("General"), SlidersHorizontal, 'var(--settings-blue)'],
          ['accessibility', tr("Accessibility"), Accessibility, 'var(--settings-violet)'],
          ['integrations', tr("Integrations"), Plug, 'var(--settings-green)'],
          ['automation', tr("Automation"), Zap, 'var(--settings-amber)'],
        ] as const).map(([value, label, Icon, color]) => ({ value, label, color, icon: <Icon size={16} /> }))}
      />
      <div key={settingsTab} data-settings-section={settingsTab} className="space-y-6 control-preferences-content settings-content">
        <header className="settings-section-heading">
          <h2>{({ general: tr("General"), accessibility: tr("Accessibility"), integrations: tr("Integrations"), automation: tr("Automation") })[settingsTab]}</h2>
          <p>{({ general: tr("Manage startup and keep your data safe."), accessibility: tr("Adjust motion and typography."), integrations: tr("Connect Control with the tools you use."), automation: tr("Choose how your planned sessions start.") })[settingsTab]}</p>
        </header>
        {settingsTab === 'integrations' && <LiquidSegmentedControl
          navigation
          className="settings-integration-navigation"
          aria-label={tr("Integrations")}
          value={integrationTab}
          onChange={setIntegrationTab}
          segments={[
            { value: 'calendar', label: tr("Google Calendar & Tasks"), color: '#4285f4', icon: <span className="integration-tab-logos"><img src={googleCalendarLogo} alt="" /><img src={googleTasksLogo} alt="" /></span> },
            { value: 'obsidian', label: 'Obsidian', color: '#7c3aed', icon: <img className="integration-tab-logo" src={obsidianLogo} alt="" /> },
          ]}
        />}
        {settingsTab === 'accessibility' && <div className="p-6 ui-radius-panel liquid-glass border space-y-4">
          <div className="settings-rows">
            <div
              className="settings-row"
              
            >
              <div>
                <span 
                  className="font-bold text-xs block"
                  style={{ color: currentTheme.textPrimary }}
                >
                  {tr("Reduce Animations & Motion")}
                </span>
                <span 
                  className="text-[11px]"
                  style={{ color: currentTheme.textSecondary }}
                >
                  {tr("Instantly reveal states and disable motion blur effects")}
                </span>
              </div>
              <input
                type="checkbox"
                checked={!!settings.reducedMotion}
                onChange={(e) => handleUpdate({ reducedMotion: e.target.checked })}
                aria-label={tr("Reduce animations and motion")}
                role="switch" className="settings-switch"
              />
            </div>

            <div
              className="settings-row"
              
            >
              <div>
                <span 
                  className="font-bold text-xs block"
                  style={{ color: currentTheme.textPrimary }}
                >
                  {tr("Dyslexia-Friendly Typography")}
                </span>
                <span 
                  className="text-[11px]"
                  style={{ color: currentTheme.textSecondary }}
                >
                  {tr("Switches to a high-legibility typeface designed for easier reading")}
                </span>
              </div>
              <input
                type="checkbox"
                checked={!!settings.dyslexicFont}
                onChange={(e) => handleUpdate({ dyslexicFont: e.target.checked })}
                aria-label={tr("Dyslexia-friendly typography")}
                role="switch" className="settings-switch"
              />
            </div>
          </div>
        </div>

        }
        {settingsTab === 'integrations' && integrationTab === 'obsidian' && <>
        {/* Section 4: Obsidian */}
        <div className="p-6 ui-radius-panel liquid-glass border space-y-5 integration-panel">
          <div className="flex items-center justify-between integration-header">
            <div className="flex items-center space-x-2.5">
              <img className="integration-logo" src={obsidianLogo} alt="" />
              <div>
                <div className="flex items-center space-x-2">
                  <span 
                    className="font-bold text-sm"
                    style={{ color: currentTheme.textPrimary }}
                  >
                    Obsidian
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-400 font-bold border border-purple-500/30">
                    {!obsidianConfig.enabled || !obsidianConfig.vaultPath ? tr("Not connected") : vaultLost ? tr("Choose the vault again") : tr("Enabled")}
                  </span>
                </div>
                <p 
                  className="text-xs font-medium mt-0.5"
                  style={{ color: currentTheme.textSecondary }}
                >
                  {tr("Sync tasks as Markdown in your vault.")}
                </p>
              </div>
            </div>

            {/* Main Enable Switch */}
            <label className="settings-primary-toggle">
              <input type="checkbox" role="switch" className="settings-switch"
                checked={obsidianConfig.enabled} aria-label={tr("Enable Obsidian sync")}
                onChange={(e) => handleUpdateObsidian({ enabled: e.target.checked })} />
            </label>
          </div>

          {obsidianConfig.enabled && (
            <div className="space-y-4 pt-2 border-t border-white/5 animate-modal-in">
              {/* Folder Picker Card */}
              <div className="p-4 ui-radius-panel liquid-glass-card border space-y-3">
                <div className="flex items-center justify-between">
                  <label 
                    className="text-xs font-bold flex items-center space-x-1.5"
                    style={{ color: currentTheme.textPrimary }}
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-purple-400" />
                    <span>{tr("Vault")}</span>
                  </label>
                  <div className="flex items-center space-x-2">
                    {obsidianConfig.vaultPath && (
                      <button
                        onClick={handleRevealObsidianFolder}
                        className="px-2.5 py-1 ui-radius-control liquid-glass border text-[11px] font-medium flex items-center space-x-1 cursor-pointer"
                        style={{ color: currentTheme.textSecondary }}
                        title={IS_WINDOWS ? tr("Reveal in File Explorer") : tr("Reveal in Finder")}
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>{IS_WINDOWS ? tr("Reveal in Explorer") : tr("Reveal in Finder")}</span>
                      </button>
                    )}
                    <button
                      onClick={handleChooseObsidianFolder}
                      className="px-3 py-1.5 ui-radius-control bg-purple-600 text-white text-xs font-bold shadow-sm cursor-pointer flex items-center space-x-1.5"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>{obsidianConfig.vaultPath ? tr("Change Folder...") : tr("Choose Folder...")}</span>
                    </button>
                  </div>
                </div>

                <div 
                  className="px-3.5 py-2.5 ui-radius-control font-mono text-xs break-all border"
                  style={{
                    backgroundColor: isDark ? 'rgba(0,0,0,0.3)' : 'rgba(0,0,0,0.04)',
                    borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
                    color: obsidianConfig.vaultPath ? currentTheme.textPrimary : currentTheme.textMuted,
                  }}
                >
                  {obsidianConfig.vaultPath || tr("No vault selected.")}
                </div>

                {vaultLost && <p role="alert" className="text-xs font-semibold text-amber-500">{tr("Control can’t open this folder, so nothing is syncing. If it’s on another disk, connect the disk. Otherwise choose the folder again.")}</p>}

                {/* Subfolder Name Option */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label 
                      className="text-[11px] font-mono block mb-1"
                      style={{ color: currentTheme.textSecondary }}
                    >
                      {tr("Tasks subfolder within Control/ (optional)")}
                    </label>
                    <input
                      type="text"
                      value={folderDraft ?? (obsidianConfig.folderName || '')}
                      onChange={(e) => {
                        const folderName = e.target.value;
                        // Keep an unusable name on screen, but never send it to the store.
                        if (vaultFolderProblem(folderName)) return setFolderDraft(folderName);
                        setFolderDraft(null);
                        handleUpdateObsidian({ folderName });
                      }}
                      aria-invalid={!!folderProblem}
                      aria-describedby={folderProblem ? 'vault-folder-problem' : undefined}
                      placeholder={tr("e.g. Tasks")}
                      className="w-full px-3 py-1.5 ui-radius-control liquid-glass-input border text-xs font-mono outline-none"
                      style={{ color: currentTheme.textPrimary }}
                    />
                    {folderProblem && <p id="vault-folder-problem" role="alert" className="text-xs font-semibold text-amber-500 mt-1">{folderProblem} {tr("Until then, Control keeps using “")}{obsidianConfig.folderName || 'Tasks'}”.</p>}
                  </div>

                  <div className="flex flex-col justify-end">
                    <span 
                      className="text-[11px] leading-relaxed"
                      style={{ color: currentTheme.textSecondary }}
                    >
                      {tr("Task notes include properties, tags, and checkboxes.")}
                    </span>
                  </div>
                </div>
              </div>

              {/* Sync Format Selector */}
              <div className="p-4 ui-radius-panel liquid-glass-card border space-y-2.5">
                <label 
                  className="text-xs font-bold block"
                  style={{ color: currentTheme.textPrimary }}
                >
                  {tr("Task files")}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    aria-pressed={obsidianConfig.syncFormat === 'both'}
                    onClick={() => handleUpdateObsidian({ syncFormat: 'both' })}
                    className={`p-3 ui-radius-control border text-left cursor-pointer ${
                      obsidianConfig.syncFormat === 'both'
                        ? 'bg-purple-500/20 border-purple-500/60 shadow-sm'
                        : 'liquid-glass border'
                    }`}
                  >
                    <div className="flex items-center space-x-1.5">
                      <Layers className="w-3.5 h-3.5 text-purple-400" />
                      <span className="text-xs font-bold" style={{ color: currentTheme.textPrimary }}>{tr("Both")}</span>
                    </div>
                    <p className="text-[10px] mt-1 leading-normal" style={{ color: currentTheme.textSecondary }}>
                      {tr("One note per task and a shared task list.")}
                    </p>
                  </button>

                  <button
                    type="button"
                    aria-pressed={obsidianConfig.syncFormat === 'individual'}
                    onClick={() => handleUpdateObsidian({ syncFormat: 'individual' })}
                    className={`p-3 ui-radius-control border text-left cursor-pointer ${
                      obsidianConfig.syncFormat === 'individual'
                        ? 'bg-purple-500/20 border-purple-500/60 shadow-sm'
                        : 'liquid-glass border'
                    }`}
                  >
                    <div className="flex items-center space-x-1.5">
                      <FileText className="w-3.5 h-3.5 text-sky-400" />
                      <span className="text-xs font-bold" style={{ color: currentTheme.textPrimary }}>{tr("Individual Notes")}</span>
                    </div>
                    <p className="text-[10px] mt-1 leading-normal" style={{ color: currentTheme.textSecondary }}>
                      {tr("One note for each task.")}
                    </p>
                  </button>

                  <button
                    type="button"
                    aria-pressed={obsidianConfig.syncFormat === 'consolidated'}
                    onClick={() => handleUpdateObsidian({ syncFormat: 'consolidated' })}
                    className={`p-3 ui-radius-control border text-left cursor-pointer ${
                      obsidianConfig.syncFormat === 'consolidated'
                        ? 'bg-purple-500/20 border-purple-500/60 shadow-sm'
                        : 'liquid-glass border'
                    }`}
                  >
                    <div className="flex items-center space-x-1.5">
                      <FileText className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-xs font-bold" style={{ color: currentTheme.textPrimary }}>{tr("Single Backlog")}</span>
                    </div>
                    <p className="text-[10px] mt-1 leading-normal" style={{ color: currentTheme.textSecondary }}>
                      {tr("All tasks in one note.")}
                    </p>
                  </button>
                </div>
              </div>

              <div className="settings-options">
                <label className="settings-row">
                  <span><strong>{tr("Automatic sync")}</strong><small>{tr("Sync when tasks are added, edited, or completed.")}</small></span>
                  <input type="checkbox" role="switch" className="settings-switch" checked={obsidianConfig.autoSync}
                    onChange={(e) => handleUpdateObsidian({ autoSync: e.target.checked })} />
                </label>
                <label className="settings-row">
                  <span><strong>{tr("Include completed tasks")}</strong><small>{tr("Keep completed tasks in Obsidian.")}</small></span>
                  <input type="checkbox" role="switch" className="settings-switch" checked={obsidianConfig.includeCompleted}
                    onChange={(e) => handleUpdateObsidian({ includeCompleted: e.target.checked })} />
                </label>
              </div>

              {/* Sync Actions & Status */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div className="flex items-center space-x-2">
                  <button
                    onClick={handleManualSyncObsidian}
                    disabled={isSyncingObsidian || !obsidianConfig.vaultPath}
                    className={`px-4 py-2 ui-radius-control text-xs font-bold flex items-center space-x-2 shadow-sm cursor-pointer ${
                      !obsidianConfig.vaultPath
                        ? 'opacity-50 cursor-not-allowed bg-purple-600/50 text-white'
                        : 'bg-purple-600 text-white'
                    }`}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncingObsidian ? 'animate-spin' : ''}`} />
                    <span>{isSyncingObsidian ? tr("Syncing to Obsidian...") : tr("Sync now")}</span>
                  </button>

                  {obsidianConfig.lastSyncedAt && (
                    <span className="text-[11px] font-mono" style={{ color: currentTheme.textSecondary }}>
                      {tr("Last synced:")} {formatDayTime(obsidianConfig.lastSyncedAt)}
                    </span>
                  )}
                </div>

                <TemporaryNotification feedback={obsidianFeedback} onDismiss={() => setObsidianFeedback(null)} isDark={isDark} />
              </div>
            </div>
          )}
        </div>

        </>}
        {settingsTab === 'integrations' && integrationTab === 'calendar' && <>
        {/* Section 5: Google Calendar Two-Way Sync */}
        <div className="p-6 ui-radius-panel liquid-glass border space-y-5 integration-panel">
          <div className="flex items-center justify-between integration-header">
            <div className="flex items-center space-x-2.5">
              <div className="integration-logos"><img className="integration-logo" src={googleCalendarLogo} alt="" /><img className="integration-logo" src={googleTasksLogo} alt="" /></div>
              <div>
                <div className="flex items-center space-x-2">
                  <span
                    className="font-bold text-sm"
                    style={{ color: currentTheme.textPrimary }}
                  >
                    {tr("Google Calendar & Tasks")}
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 font-bold border border-sky-500/30">
                    {!gcalApi ? tr("Unavailable") : googleStatus.connected ? tr("Connected") : tr("Not connected")}
                  </span>
                </div>
                <p
                  className="text-xs font-medium mt-0.5"
                  style={{ color: currentTheme.textSecondary }}
                >
                  {tr("Sync calendar events and tasks with your Google account.")}
                </p>
              </div>
            </div>

            {/* Connect / Disconnect actions */}
            {!gcalApi ? (
              <span className="text-[11px] font-semibold" style={{ color: currentTheme.textSecondary }}>
                {tr("Not available in this build")}
              </span>
            ) : !googleStatus.connected ? (
              <button
                onClick={() => void handleGcalConnect()}
                disabled={gcalBusy === 'connect' || googleStatus.phase === 'connecting'}
                className="flex items-center space-x-1.5 px-4 py-2 ui-radius-control bg-sky-700 disabled:opacity-60 text-white text-xs font-bold shadow-sm cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${gcalBusy === 'connect' ? 'animate-spin' : ''}`} />
                <span>{gcalBusy === 'connect' ? tr("Waiting for Google…") : tr("Connect Google")}</span>
              </button>
            ) : confirmDisconnect ? (
              <div className="flex items-center space-x-2">
                <button
                  onClick={() => void handleGcalDisconnect(false)}
                  disabled={gcalBusy === 'disconnect' || gcalBusy === 'remove'}
                  className="flex items-center space-x-1.5 px-3 py-2 ui-radius-control bg-rose-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  <Link2Off className="w-3.5 h-3.5" />
                  <span>{gcalBusy === 'disconnect' ? tr("Disconnecting…") : tr("Disconnect")}</span>
                </button>
                <button
                  onClick={() => void handleGcalDisconnect(true)}
                  disabled={gcalBusy === 'disconnect' || gcalBusy === 'remove'}
                  className="flex items-center space-x-1.5 px-3 py-2 ui-radius-control bg-rose-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{gcalBusy === 'remove' ? tr("Removing…") : tr("Disconnect and remove local data")}</span>
                </button>
                <button
                  onClick={() => setConfirmDisconnect(false)}
                  className="px-3 py-2 ui-radius-control liquid-glass border text-xs font-bold cursor-pointer"
                  style={{ color: currentTheme.textSecondary }}
                >
                  {tr("Cancel")}
                </button>
              </div>
            ) : (
              <button
                onClick={() => setConfirmDisconnect(true)}
                className="flex items-center space-x-1.5 px-3 py-2 ui-radius-control liquid-glass border text-xs font-bold hover:text-rose-400 cursor-pointer"
                style={{ color: currentTheme.textSecondary }}
              >
                <Link2Off className="w-3.5 h-3.5" />
                <span>{tr("Disconnect")}</span>
              </button>
            )}
          </div>

          {/* Disclosure before consent */}
          {gcalApi && !googleStatus.connected && <GoogleSyncDisclosure />}

          {/* Disconnect confirmation */}
          {gcalApi && googleStatus.connected && confirmDisconnect && (
            <div className="p-4 ui-radius-control border border-rose-500/30 bg-rose-500/10 space-y-2.5 animate-modal-in">
              <span className="text-xs font-bold text-rose-400">
                {tr("Disconnect Google?")}
              </span>
              <p className="text-[11px]" style={{ color: currentTheme.textSecondary }}>
                {tr("Both options stop syncing and revoke Control’s access.")} <strong>{tr("Disconnect")}</strong> {tr("keeps synced events and tasks on this device.")} <strong>{tr("Disconnect and remove local data")}</strong> {tr("also removes events and tasks that came from Google and the Google links on your own items from this device. Nothing is deleted in your Google account.")}
              </p>
            </div>
          )}

          {/* Google data left on this device after an ordinary disconnect */}
          {gcalApi && !googleStatus.connected && googleStatus.localData && (
            <div className="p-4 ui-radius-control border space-y-2.5" data-google-local-data={googleStatus.localData}>
              <p className="text-[11px]" style={{ color: currentTheme.textSecondary }}>
                {googleStatus.localData === 'present'
                  ? tr("Events and tasks synced from Google are still on this device.")
                  : tr("Google data on this device cannot be decrypted, so Google sync is paused.")}
                {' '}{tr("Removing it does not delete anything in your Google account.")}
              </p>
              <button
                type="button"
                onClick={() => void handleGcalDisconnect(true)}
                disabled={gcalBusy === 'remove'}
                className="control-quiet-button"
              >
                <Trash2 className="w-3.5 h-3.5" /> {gcalBusy === 'remove' ? tr("Removing…") : tr("Remove Google data from this device")}
              </button>
            </div>
          )}

          {/* Status panel */}
          {gcalApi && googleStatus.connected && !confirmDisconnect && (
            <div className="p-4 ui-radius-panel liquid-glass-card border space-y-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
                <span className="font-semibold" style={{ color: currentTheme.textPrimary }}>
                  {googleStatus.userEmail || tr("Connected")}
                </span>
                <span className="flex items-center space-x-1.5" style={{ color: currentTheme.textSecondary }}>
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${googleStatus.syncing ? 'animate-pulse bg-sky-400' : googleStatus.phase === 'error' ? 'bg-rose-400' : googleStatus.phase === 'auth_required' ? 'bg-amber-400' : 'bg-emerald-400'}`}
                  />
                  <span>
                    {googleStatus.syncing
                      ? tr("Syncing…")
                      : googleStatus.phase === 'auth_required'
                        ? tr("Authorization expired — reconnect")
                        : googleStatus.phase === 'offline'
                          ? tr("Offline (will sync when back online)")
                          : googleStatus.phase === 'error'
                            ? googleStatus.lastError || tr("Error")
                            : tr("Idle")}
                  </span>
                </span>
                {googleStatus.lastSyncedAt && (
                  <span style={{ color: currentTheme.textSecondary }}>
                    {tr("Calendar last synced")} {formatDayTime(googleStatus.lastSyncedAt)}
                  </span>
                )}
                {googleStatus.pendingOps > 0 && <span style={{ color: currentTheme.textSecondary }}>{googleStatus.pendingOps} {language === 'ru' ? 'в очереди' : 'pending'}</span>}
                {(googleStatus.conflictCount || 0) > 0 && <span style={{ color: currentTheme.textSecondary }}>{googleStatus.conflictCount} {language === 'ru' ? 'конфликтов' : 'conflicts'}</span>}
              </div>

              {(googleStatus.needsReauth || googleStatus.phase === 'auth_required') && (
                <div className="p-4 ui-radius-control border border-amber-500/30 bg-amber-500/10 space-y-2.5 animate-modal-in">
                  <div className="flex items-center space-x-2 text-xs font-bold text-amber-500">
                    <AlertCircle className="w-4 h-4" />
                    <span>{tr("Authorization expired")}</span>
                  </div>
                  <p className="text-[11px] leading-relaxed" style={{ color: currentTheme.textSecondary }}>
                    {tr("Reconnect to keep syncing. Your planner data and mappings are kept.")}
                  </p>
                  <div className="flex items-center space-x-2 flex-wrap gap-y-2">
                    <button
                      onClick={() => void handleGcalConnect()}
                      disabled={gcalBusy === 'connect' || googleStatus.phase === 'connecting'}
                      className="flex items-center space-x-1.5 px-4 py-2 ui-radius-control bg-sky-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${gcalBusy === 'connect' ? 'animate-spin' : ''}`} />
                      <span>{gcalBusy === 'connect' ? tr("Waiting for Google…") : tr("Reconnect")}</span>
                    </button>
                  </div>
                </div>
              )}

              {googleStatus.insecureStorage && (
                <div className="flex items-start space-x-2 text-[11px] text-amber-500">
                  <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>
                    {tr("Google sign-in tokens are stored without encryption from your operating system.")}
                  </span>
                </div>
              )}

              {googleStatus.lastError && googleStatus.phase !== 'auth_required' && googleStatus.phase !== 'error' && (
                <div className="text-[11px] text-amber-500">{googleStatus.lastError}</div>
              )}

              {taskSync && (
                <fieldset disabled={googleStatus.syncing || gcalBusy !== null || googleStatus.phase === 'connecting'} className="space-y-2 text-xs">
                  <legend className="sr-only">{tr("Google sync options")}</legend>
                  <label className="settings-row settings-sync-row">
                    <span>{tr("Sync calendar events")}</span><input type="checkbox" role="switch" className="settings-switch" checked={googleStatus.calendarEnabled !== false}
                      onChange={event => void configureGoogle({ calendarEnabled: event.target.checked })} />
                  </label>
                  <label className="settings-row settings-sync-row">
                    <span>{tr("Sync tasks")}</span><input type="checkbox" role="switch" className="settings-switch" checked={taskSync.enabled} disabled={!taskSync.authorized}
                      onChange={event => void configureGoogle({ tasksEnabled: event.target.checked })} />
                  </label>
                  {(!taskSync.authorized || taskSync.error?.includes(tr("access was denied"))) && (
                    <>
                      <GoogleSyncDisclosure />
                      <button type="button" className="control-quiet-button" onClick={() => void handleGcalConnect()}>{tr("Authorize Google Tasks")}</button>
                    </>
                  )}
                  {taskSync.authorized && taskSync.enabled && (
                    <div className="space-y-1.5 pl-5">
                      <p>{tr("Choose task lists to sync. To send a Control task to Google, choose a list when adding or editing it in Tasks or Planner.")}</p>
                      {taskSync.lists.map(list => (
                        <label key={list.id} className="flex items-center gap-2">
                          <input type="checkbox" checked={taskSync.selectedListIds.includes(list.id)}
                            onChange={event => void configureGoogle({ selectedListIds: event.target.checked
                              ? [...taskSync.selectedListIds, list.id] : taskSync.selectedListIds.filter(id => id !== list.id) })} />
                          {list.title}
                        </label>
                      ))}
                      {!taskSync.lists.length && <p>{tr("No Google task lists available.")}</p>}
                    </div>
                  )}
                  {taskSync.lastSyncedAt && !taskSync.error && (
                    <p>{tr("Tasks last synced")} {formatDayTime(taskSync.lastSyncedAt)}</p>
                  )}
                  {taskSync.error && <p className="text-amber-500" role="status">{taskSync.error}</p>}
                  <UnsentGoogleTasks status={taskSync} />
                </fieldset>
              )}

              {/* Target calendar */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label
                    className="text-[11px] font-mono block mb-1"
                    style={{ color: currentTheme.textSecondary }}
                  >
                    {tr("Calendar for new events")}
                  </label>
                  <select
                    value={googleStatus.calendarId || 'primary'}
                    onChange={(e) => handleSelectGcalCalendar(e.target.value)}
                    disabled={gcalBusy === 'list' || googleStatus.syncing || googleStatus.calendarEnabled === false}
                    className="w-full px-3 py-1.5 ui-radius-control liquid-glass-input border text-xs font-mono outline-none cursor-pointer"
                    style={{ color: currentTheme.textPrimary }}
                  >
                    {gcalCalendars.length === 0 && (
                      <option value={googleStatus.calendarId || 'primary'}>
                        {googleStatus.calendarId || 'primary'}
                      </option>
                    )}
                    {gcalCalendars.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.summary}
                        {c.primary ? tr(" (primary)") : ''}
                        {c.accessRole === 'reader' || c.accessRole === 'freeBusyReader' ? tr(" — read only") : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-end">
                  <label className="flex items-center justify-between w-full px-1 pb-1.5 text-[11px] cursor-pointer" style={{ color: currentTheme.textPrimary }}>
                    <span>{tr("Background Calendar sync")}</span>
                    <input
                      type="checkbox"
                      checked={googleCalendarConfig.autoSync !== false}
                      onChange={(e) => handleToggleAutoSync(e.target.checked)}
                      role="switch" className="settings-switch"
                    />
                  </label>
                </div>
              </div>

              {/* Sync actions */}
              <div className="flex items-center space-x-2 pt-1">
                <button
                  onClick={() => handleGcalSync(false)}
                  disabled={gcalBusy !== null}
                  className="flex items-center space-x-1.5 px-3.5 py-1.5 ui-radius-control bg-sky-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${gcalBusy === 'sync' ? 'animate-spin' : ''}`} />
                  <span>{tr("Sync Now")}</span>
                </button>
                <button
                  onClick={() => handleGcalSync(true)}
                  disabled={gcalBusy !== null}
                  className="flex items-center space-x-1.5 px-3.5 py-1.5 ui-radius-control liquid-glass border disabled:opacity-60 text-xs font-bold cursor-pointer"
                  style={{ color: currentTheme.textPrimary }}
                  title={tr("Full re-sync from Google (rebuilds sync token, re-imports everything)")}
                >
                  <CalendarCheck className="w-3.5 h-3.5 text-sky-400" />
                  <span>{tr("Full Resync")}</span>
                </button>
              </div>
            </div>
          )}

          {!gcalApi && (
            <p className="text-[11px] pt-2 border-t border-white/5" style={{ color: currentTheme.textSecondary }}>
              {tr("Google Calendar sync requires the desktop app. Open Control in Electron to connect.")}
            </p>
          )}

          {gcalApi && (
            <details className="pt-2 border-t border-white/5">
              <summary className="cursor-pointer text-xs font-semibold control-bare-button">{tr("Troubleshooting")}</summary>
              <button
                onClick={handleCopyDiagnostics}
                className="mt-2 control-quiet-button"
                title={tr("Copy sanitized sync diagnostics (no tokens or secrets) for troubleshooting")}
              >
                {tr("Copy diagnostics")}
              </button>
            </details>
          )}

          <TemporaryNotification feedback={gcalFeedback} onDismiss={() => setGcalFeedback(null)} isDark={isDark} />

        </div>

        </>}
        {settingsTab === 'automation' && <>
        {/* Section 7: Start planned sessions automatically */}
        <div className="p-6 ui-radius-panel liquid-glass border space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2.5">
              <div className="w-7 h-7 ui-radius-control bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <Zap className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center space-x-2">
                  <span className="font-bold text-sm" style={{ color: currentTheme.textPrimary }}>
                    {tr("Start planned sessions automatically")}
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 font-bold border border-amber-500/30">
                    {tr("Scheduler")}
                  </span>
                </div>
                <p className="text-xs font-medium mt-0.5" style={{ color: currentTheme.textSecondary }}>
                  {tr("Starts planned blocks automatically when their time arrives")}
                </p>
              </div>
            </div>
            <label className="settings-primary-toggle">
              <span>{autoExecute.enabled ? tr("On") : tr("Off")}</span>
              <input type="checkbox" role="switch" className="settings-switch" checked={autoExecute.enabled}
                aria-label={tr("Start planned sessions automatically")}
                onChange={(e) => handleUpdateAutoExecute({ enabled: e.target.checked })} />
            </label>
          </div>

          {autoExecute.enabled && (
            <p className="text-[10px] leading-relaxed" style={{ color: currentTheme.textSecondary }}>
              {tr("Runs while Control is open, even minimized. Manual sessions take priority; starts more than 10 minutes late are skipped. Quitting stops execution.")}
            </p>
          )}
        </div>
        <section className="settings-panel liquid-glass ui-radius-panel border">
          <h3>{tr("Reminders")}</h3>
          <label className="settings-row">
            <span><strong>{tr("Remind me before planned sessions")}</strong><small>{tr("Works with or without automatic starts, while Control is open.")}</small></span>
            <input type="checkbox" role="switch" className="settings-switch" checked={autoExecute.reminders}
              onChange={(e) => handleUpdateAutoExecute({ reminders: e.target.checked })} />
          </label>
          {autoExecute.reminders && (
            <label className="settings-row">
              <span><strong>{tr("Minutes before")}</strong></span>
              <input type="number" min={1} max={120} value={autoExecute.notifyLeadMinutes}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  if (Number.isFinite(v)) handleUpdateAutoExecute({ notifyLeadMinutes: Math.max(1, Math.min(120, v)) });
                }}
                className="w-16 px-2 py-1 ui-radius-control liquid-glass-input border text-xs font-mono text-center outline-none" />
            </label>
          )}
          {autoExecute.reminders && notificationsSupported === false && (
            <div className="flex items-start space-x-2 text-[11px] text-amber-500">
              <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>
                {tr("Native notifications are unavailable here — reminders can't be delivered.")}
                {IS_WINDOWS
                  ? tr(" On Windows, enable them in Settings → System → Notifications → Control.")
                  : tr(" On macOS, enable them in System Settings → Notifications → Control.")}
              </span>
            </div>
          )}
        </section>
        <section className="settings-panel liquid-glass ui-radius-panel border">
          <h3>{tr("Breaks")}</h3>
          <label className="settings-row">
            <span><strong>{tr("Continue after a break")}</strong><small>{tr("Start the next focus block by itself. When off, the timer waits for you.")}</small></span>
            <input type="checkbox" role="switch" className="settings-switch" checked={settings.autoStartWork}
              onChange={(e) => handleUpdate({ autoStartWork: e.target.checked })} />
          </label>
        </section>
        </>}
        {settingsTab === 'general' && <>
        <section className="settings-panel liquid-glass ui-radius-panel border">
          <label className="settings-row">
            <strong>{language === 'ru' ? 'Язык' : 'Language'}</strong>
            <select className="settings-language" value={language}
              onChange={event => setLanguage(event.target.value === 'ru' ? 'ru' : 'en')}>
              <option value="en" lang="en">English</option>
              <option value="ru" lang="ru">Русский</option>
            </select>
          </label>
        </section>
        <SoftwareUpdates focusSessionActive={focusSessionActive} />
        <section className="settings-panel liquid-glass ui-radius-panel border">
          <h3>{tr("Blocking")}</h3>
          <label className="settings-row">
            <span><strong>{tr("Enable blocking")}</strong><small>{blockingLocked ? tr("Blocking stays enabled during this protected session.") : tr("Allow focus sessions to block the websites and apps in their mode.")}</small></span>
            <input type="checkbox" checked={settings.blockingEnabled !== false} disabled={blockingLocked}
              onChange={(event) => handleUpdate({ blockingEnabled: event.target.checked })} role="switch" className="settings-switch" />
          </label>
          <div className="settings-row settings-blocking-setup"><WebsiteBlockingSetup /></div>
        </section>
        <section className="settings-panel liquid-glass ui-radius-panel border">
          <h3>{tr("Startup")}</h3>
          {typeof window !== 'undefined' && window.controlAPI?.isPortable ? (
            <div className="settings-row">
              <span><strong>{tr("Portable edition")}</strong><small>{tr("Install Control to enable launch at Windows sign-in and control:// links.")}</small></span>
            </div>
          ) : (
            <label className="settings-row">
              <span><strong>{tr("Launch at")} {PLATFORM_NAME}{language === 'en' && ' login'}</strong><small>{tr("Open Control automatically when you sign in.")}</small></span>
              <input type="checkbox" checked={settings.launchAtLogin} onChange={async (e) => {
                const enabled = e.target.checked;
                const saved = await window.controlAPI?.setLaunchAtLogin(enabled).catch(() => false);
                setStartupError(!saved);
                if (saved) handleUpdate({ launchAtLogin: enabled });
              }} role="switch" className="settings-switch" />
            </label>
          )}
          {startupError && <p role="alert">{tr("Could not update the startup setting. Check your system settings and try again.")}</p>}
        </section>
        <section className="settings-panel liquid-glass ui-radius-panel border">
          <h3>{tr("Privacy")}</h3>
          <label className="settings-row">
            <span><strong>{tr("App activity")}</strong><small>{tr("Records which app is in front, so Stats can show where your time went. It stays on this computer. Turning it off keeps what was already recorded.")}</small></span>
            <input type="checkbox" checked={settings.activityTracking?.enabled !== false}
              onChange={(event) => handleUpdate({ activityTracking: { enabled: event.target.checked } })} role="switch" className="settings-switch" />
          </label>
          <label className="settings-row">
            <span>
              <strong>{tr("Anonymous usage telemetry")}</strong>
              <small>
                {tr("Off by default. Sends one anonymous “app opened” event per UTC day. A random install ID is generated in Control and shared with that event — it is never derived from your machine.")}
              </small>
            </span>
            <input
              type="checkbox"
              checked={settings.feedbackTelemetryConsent === true}
              onChange={(event) => onEnableTelemetry(event.target.checked)}
              role="switch" className="settings-switch"
            />
          </label>
          <p className="settings-backup-note">
            {tr("Telemetry never includes task names, notes, browsing history, blocked sites, or calendar contents. Turning this off stops future events immediately.")}
          </p>
          <LegalLinks />
        </section>
        <section className="settings-panel liquid-glass ui-radius-panel border">
          <h3>{tr("Backup and restore")}</h3>
          <p>{tr("Export your Control data as a JSON backup, or restore from a previous backup.")}</p>
          <div className="settings-backup-actions">
            <button type="button" className="task-primary-button" onClick={onExportBackup}><Download size={15} /> {tr("Export backup")}</button>
            <label className="control-quiet-button"><Upload size={15} /> {tr("Restore backup")}<input type="file" accept=".json" onChange={handleFileUpload} className="sr-only" /></label>
          </div>
          <p className="settings-backup-note">
            {tr("Restoring replaces your current data. Control asks first and saves a safety copy, without items synced from Google.")}
          </p>
          {window.controlAPI?.openBackupFolder && (
            <button type="button" className="control-quiet-button" onClick={() => void window.controlAPI?.openBackupFolder()}>{tr("Show safety copies")}</button>
          )}
          {window.controlAPI?.storeCopies && (
            <details className="settings-backup-copies">
              <summary>{tr("Automatic copies")}</summary>
              <p className="settings-backup-note">{tr("Control keeps one copy a day for 7 days and one before each new version. Restoring keeps your current data as another copy.")}</p>
              <StoreCopies onRestored={onCopyRestored} disabled={focusSessionActive} />
            </details>
          )}
          <p className="settings-backup-note">
            {tr("Backups are not encrypted and include events and tasks synced from Google. Store them somewhere you trust.")}
          </p>
        </section>
        </>}
      </div>
      </div>
    </div>
  );
};
