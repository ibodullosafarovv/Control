import React, { useState, useEffect, useCallback } from 'react';
import { Shield, ShieldAlert, ShieldCheck, RefreshCw, ArrowLeft, Terminal, Globe, Lock, AppWindow, Ban } from 'lucide-react';
import { ThemeId, BlockerStatus, AppBlockerStatus, BlockerHelperStatus, StudyMode } from '../types';
import { THEMES } from '../styles/themes';
import { blockerClient } from '../services/blockerClient';
import { DEFAULT_BLOCKLIST, DEFAULT_BLOCKED_APPS } from '../services/defaultData';
import { AppSearchInput } from './AppSearchInput';
import { BrandIcon } from './BrandIcon';
import { HOSTS_LABEL, IS_WINDOWS } from '../services/platform';

interface BlockerControlProps {
  onBackToTasks: () => void;
  theme: ThemeId;
  modes: StudyMode[];
  defaultModeId: string;
  onSaveModes: (modes: StudyMode[]) => void;
  activeSession?: boolean;
  onSessionShieldToggle?: (enabled: boolean) => Promise<void>;
  sessionBlockingError?: string | null;
}

export const BlockerControl: React.FC<BlockerControlProps> = ({
  onBackToTasks,
  theme,
  modes,
  defaultModeId,
  onSaveModes,
  activeSession = false,
  onSessionShieldToggle,
  sessionBlockingError,
}) => {
  const currentTheme = THEMES[theme];
  const isDark = currentTheme.isDark;

  const [status, setStatus] = useState<BlockerStatus>({
    isActive: false,
    strategy: 'dynamic_hosts',
    blockedCount: 0,
    blockedDomains: [],
    selfControlAvailable: true,
    hostsManageable: true,
    verified: false,
    helperInstalled: false,
    helperReady: false,
  });

  const [appStatus, setAppStatus] = useState<AppBlockerStatus>({
    isActive: false,
    blockedApps: [],
    blockedCount: 0,
  });

  const [helperStatus, setHelperStatus] = useState<BlockerHelperStatus>({
    installed: false,
    ready: false,
    path: '/usr/local/libexec/control-hosts-helper',
  });
  const [helperBusy, setHelperBusy] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const configuredMode =
    modes.find((mode) => mode.id === defaultModeId) || modes[0] || null;

  const saveConfiguredMode = (updates: Partial<StudyMode>) => {
    if (!configuredMode) return;
    onSaveModes(
      modes.map((mode) =>
        mode.id === configuredMode.id ? { ...mode, ...updates } : mode
      )
    );
  };

  const fetchStatus = useCallback(async () => {
    setIsLoading(true);
    try {
      const s = await blockerClient.refreshStatus();
      if (!cancelledRef.current) setStatus(s);
      const a = await blockerClient.refreshAppStatus();
      if (!cancelledRef.current) setAppStatus(a);
      const h = await blockerClient.getHelperStatus();
      if (!cancelledRef.current) setHelperStatus(h);
    } finally {
      if (!cancelledRef.current) setIsLoading(false);
    }
  }, []);

  const cancelledRef = React.useRef(false);
  useEffect(() => {
    cancelledRef.current = false;
    void fetchStatus().catch(() => undefined);
    return () => {
      cancelledRef.current = true;
    };
  }, [fetchStatus]);

  const handleTestBlock = async () => {
    setIsLoading(true);
    setTestResult(null);
    try {
      if (activeSession) {
        await onSessionShieldToggle?.(true);
        setTestResult('Reapplying the current session’s rules.');
        await fetchStatus();
        return;
      }
      const res = await blockerClient.startBlocking(DEFAULT_BLOCKLIST.slice(0, 5), 'dynamic_hosts');
      if (res.success) {
        const appRes = await blockerClient.startAppBlocking(DEFAULT_BLOCKED_APPS.slice(0, 5));
        setTestResult(
          appRes.success
            ? 'Blocker active: websites shielded & app engine primed.'
            : 'Blocker active: websites shielded.'
        );
        await fetchStatus();
      } else {
        setTestResult(`Blocker notice: ${res.error || 'Check permissions'}`);
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setTestResult(`Error: ${msg}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleUnblock = async () => {
    setIsLoading(true);
    setTestResult(null);
    try {
      if (activeSession) {
        await onSessionShieldToggle?.(false);
        setTestResult('Shield disarmed for this session. Re-arm it here when ready.');
        await fetchStatus();
        return;
      }
      await blockerClient.stopBlocking();
      await blockerClient.stopAppBlocking();
      setTestResult('Distraction shield disarmed. All websites & apps accessible.');
      await fetchStatus();
    } finally {
      setIsLoading(false);
    }
  };

  const handleInstallHelper = async () => {
    setHelperBusy(true);
    setTestResult(null);
    try {
      const res = await blockerClient.installHelper();
      setTestResult(
        res.success
          ? 'One-time helper installed. Future blocking changes will not ask for your password.'
          : `Helper setup failed: ${res.error || 'Unknown error'}`
      );
      setHelperStatus(await blockerClient.getHelperStatus());
      await fetchStatus();
    } finally {
      setHelperBusy(false);
    }
  };

  const handleRemoveHelper = async () => {
    setHelperBusy(true);
    setTestResult(null);
    try {
      const res = await blockerClient.removeHelper();
      setTestResult(
        res.success
          ? 'Privilege helper removed. Control will ask for admin approval on the next hosts change.'
          : `Helper removal failed: ${res.error || 'Unknown error'}`
      );
      setHelperStatus(await blockerClient.getHelperStatus());
      await fetchStatus();
    } finally {
      setHelperBusy(false);
    }
  };

  const handleSelectApp = async (app: string) => {
    const clean = app.trim().replace(/\.(app|exe)$/i, '');
    if (!clean || !configuredMode || (configuredMode.blockedApps || []).includes(clean)) return;
    saveConfiguredMode({ blockedApps: [...(configuredMode.blockedApps || []), clean] });
  };

  const handleSelectDomain = (domain: string) => {
    const d = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!d || !configuredMode || configuredMode.blocklist.includes(d)) return;
    saveConfiguredMode({ blocklist: [...configuredMode.blocklist, d] });
  };

  const handleRemoveApp = (app: string) => {
    if (!configuredMode) return;
    saveConfiguredMode({
      blockedApps: (configuredMode.blockedApps || []).filter((item) => item !== app),
    });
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
            className="p-2 ui-radius-control liquid-glass border transition-all active:scale-95 cursor-pointer"
            style={{ color: currentTheme.textSecondary }}
            title="Back to Tasks"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 
              className="text-2xl font-bold tracking-tight"
              style={{ color: currentTheme.textPrimary }}
            >
              Shield
            </h1>
          </div>
        </div>

        <button
          onClick={fetchStatus}
          disabled={isLoading}
          className="p-2 ui-radius-control liquid-glass border transition-colors cursor-pointer"
          style={{ color: currentTheme.textSecondary }}
          title="Refresh Blocker Status"
        >
          <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Main Status Hero Card */}
      <div 
        className="p-6 ui-radius-panel liquid-glass-elevated border flex flex-col sm:flex-row items-center justify-between gap-6 shadow-2xl"
        style={{
          borderColor: status.isActive || appStatus.isActive ? 'rgba(52, 211, 153, 0.4)' : isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0,0,0,0.08)',
        }}
      >
        <div className="flex items-center space-x-4">
          <div
            className="w-14 h-14 ui-radius-control flex items-center justify-center shadow-xl"
            style={{
              backgroundColor: status.isActive || appStatus.isActive ? 'rgba(52, 211, 153, 0.15)' : 'rgba(100, 116, 139, 0.15)',
              color: status.isActive || appStatus.isActive ? '#10b981' : currentTheme.textMuted,
            }}
          >
            {status.isActive || appStatus.isActive ? <ShieldCheck className="w-8 h-8" /> : <Shield className="w-8 h-8" />}
          </div>

          <div>
            <div className="flex items-center space-x-2">
              <h2 
                className="text-lg font-bold"
                style={{ color: currentTheme.textPrimary }}
              >
                {sessionBlockingError ? 'Shield Needs Attention' : status.isActive || appStatus.isActive ? 'Shield Active' : 'Shield Inactive'}
              </h2>
            </div>
            <p 
              className="text-xs mt-1"
              style={{ color: currentTheme.textSecondary }}
            >
              {status.isActive || appStatus.isActive
                ? `${status.blockedCount} websites · ${appStatus.blockedCount} apps blocked${appStatus.restrictionMode === 'allowlist' ? ' · app allowlist' : ''}`
                : 'Starts automatically with a session'}
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          {status.isActive || appStatus.isActive ? (
            <button
              onClick={handleUnblock}
              disabled={isLoading}
              className="px-4 py-2.5 ui-radius-control bg-rose-500/20 border border-rose-500/40 text-rose-500 hover:bg-rose-500/30 text-xs font-bold transition-all active:scale-95 cursor-pointer"
            >
              Disarm
            </button>
          ) : (
            <button
              onClick={handleTestBlock}
              disabled={isLoading}
              className="px-4 py-2.5 ui-radius-control font-bold text-xs transition-all active:scale-95 shadow-md cursor-pointer"
              style={{
                backgroundColor: currentTheme.accent,
                color: currentTheme.accentText,
              }}
            >
              {activeSession ? 'Re-arm Session Shield' : 'Test Shield'}
            </button>
          )}
        </div>
      </div>

      {sessionBlockingError && <p className="text-xs text-amber-500">{sessionBlockingError}</p>}

      {testResult && (
        <div 
          className="p-4 ui-radius-control liquid-glass text-xs font-semibold flex items-center space-x-2 border"
          style={{
            borderColor: 'rgba(56, 189, 248, 0.3)',
            color: currentTheme.textPrimary,
          }}
        >
          <Terminal className="w-4 h-4 text-sky-500" />
          <span>{testResult}</span>
        </div>
      )}

      {/* One-time privilege helper (macOS only — Windows uses UAC per change) */}
      {!IS_WINDOWS && (
      <div
        className="p-5 ui-radius-panel liquid-glass border flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        style={{
          borderColor: helperStatus.ready
            ? 'rgba(52, 211, 153, 0.35)'
            : isDark
              ? 'rgba(255,255,255,0.1)'
              : 'rgba(0,0,0,0.08)',
        }}
      >
        <div className="flex items-center space-x-3">
          <div
            className="p-2.5 ui-radius-control"
            style={{
              backgroundColor: helperStatus.ready ? 'rgba(52, 211, 153, 0.15)' : 'rgba(245, 158, 11, 0.14)',
              color: helperStatus.ready ? '#10b981' : '#f59e0b',
            }}
          >
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <span className="font-bold text-sm" style={{ color: currentTheme.textPrimary }}>
                One-Time Privilege Helper
              </span>
              <span
                className="text-[10px] font-mono px-2 py-0.5 rounded-full font-bold"
                style={{
                  backgroundColor: helperStatus.ready ? 'rgba(52, 211, 153, 0.2)' : 'rgba(245, 158, 11, 0.18)',
                  color: helperStatus.ready ? '#10b981' : '#f59e0b',
                }}
              >
                {helperStatus.ready ? 'PASSWORDLESS' : helperStatus.installed ? 'NEEDS AUTH' : 'NOT INSTALLED'}
              </span>
            </div>
            <p className="text-xs mt-0.5 max-w-xl" style={{ color: currentTheme.textSecondary }}>
              Approve once to stop repeated macOS password prompts during sessions.
            </p>
          </div>
        </div>

        <button
          onClick={helperStatus.ready ? handleRemoveHelper : handleInstallHelper}
          disabled={helperBusy}
          className="px-4 py-2.5 ui-radius-control text-xs font-bold transition-all active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-wait shrink-0"
          style={{
            backgroundColor: helperStatus.ready ? 'rgba(244, 63, 94, 0.14)' : 'rgba(56, 189, 248, 0.16)',
            color: helperStatus.ready ? '#f43f5e' : '#38bdf8',
          }}
        >
          {helperBusy
            ? 'Working…'
            : helperStatus.ready
              ? 'Remove Helper'
              : helperStatus.installed
                ? 'Repair Helper'
                : 'Enable Passwordless Blocking'}
        </button>
      </div>
      )}

      {/* Saved default-mode rules. These never arm outside a Control session. */}
      <div 
        className="p-6 ui-radius-panel liquid-glass border space-y-4"
        style={{
          borderColor: appStatus.isActive ? 'rgba(52, 211, 153, 0.4)' : undefined,
        }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div
              className="p-2.5 ui-radius-control"
              style={{
                backgroundColor: appStatus.isActive ? 'rgba(52, 211, 153, 0.15)' : 'rgba(244, 63, 94, 0.12)',
                color: appStatus.isActive ? '#10b981' : '#f43f5e',
              }}
            >
              <AppWindow className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span 
                  className="font-bold text-sm"
                  style={{ color: currentTheme.textPrimary }}
                >
                  Default Mode Rules
                </span>
                <span
                  className="text-[10px] font-mono px-2 py-0.5 rounded-full font-bold"
                  style={{
                    backgroundColor: appStatus.isActive ? 'rgba(52, 211, 153, 0.2)' : 'rgba(100, 116, 139, 0.2)',
                    color: appStatus.isActive ? '#10b981' : currentTheme.textMuted,
                  }}
                >
                  {appStatus.isActive ? 'ACTIVE NOW' : 'SAVED'}
                </span>
              </div>
              <p 
                className="text-xs mt-0.5"
                style={{ color: currentTheme.textSecondary }}
              >
                {configuredMode
                  ? `${configuredMode.blocklist.length} websites · ${(configuredMode.blockedApps || []).length} apps saved for ${configuredMode.name}`
                  : 'No mode is available to save rules.'}
              </p>
            </div>
          </div>
        </div>

        <AppSearchInput
          theme={theme}
          placeholder="Search apps & websites — e.g. 'discord'"
          onSelectApp={handleSelectApp}
          onSelectDomain={handleSelectDomain}
        />

        {(configuredMode?.blockedApps || []).length > 0 ? (
          <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
            {(configuredMode?.blockedApps || []).map((app) => (
              <span
                key={app}
              className="px-2.5 py-1.5 ui-radius-control text-xs font-mono liquid-glass border flex items-center space-x-1.5"
                style={{ color: currentTheme.textPrimary }}
              >
                <BrandIcon name={app} size={13} fallback="globe" fallbackColor="#f43f5e" />
                <span>{app}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveApp(app)}
                  className="hover:text-rose-500 cursor-pointer"
                  style={{ color: currentTheme.textMuted }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : (
          <p 
            className="text-xs font-mono"
            style={{ color: currentTheme.textMuted }}
          >
            No apps saved. Search above to add one for the next Control session.
          </p>
        )}

        {(configuredMode?.blocklist || []).length > 0 && (
          <div 
            className="pt-2 border-t space-y-2"
            style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
          >
            <span
              className="block text-[10px] font-mono font-bold uppercase tracking-wider flex items-center space-x-1"
              style={{ color: currentTheme.textMuted }}
            >
              <Globe className="w-3 h-3" />
              <span>Saved Websites ({configuredMode?.blocklist.length || 0})</span>
            </span>
            <div className="flex flex-wrap gap-1.5">
              {(configuredMode?.blocklist || []).map((d) => (
                <span
                  key={d}
                  className="px-2.5 py-1 ui-radius-control text-xs font-mono liquid-glass border flex items-center space-x-1.5"
                  style={{ color: currentTheme.textPrimary }}
                >
                  <BrandIcon name={d} size={13} fallback="globe" fallbackColor="#10b981" />
                  <span>{d}</span>
                  <button
                    type="button"
                    onClick={() => saveConfiguredMode({
                      blocklist: (configuredMode?.blocklist || []).filter((item) => item !== d),
                    })}
                    className="hover:text-rose-500 cursor-pointer"
                    style={{ color: currentTheme.textMuted }}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Strategy Engine Info Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 ui-radius-panel liquid-glass border space-y-3">
          <div className="flex items-center space-x-2 text-xs font-mono font-bold uppercase tracking-wider text-sky-500">
            <Globe className="w-4 h-4" />
            <span>Website Blocking</span>
          </div>
          <p 
            className="text-xs leading-relaxed"
            style={{ color: currentTheme.textSecondary }}
          >
            Redirects blocked domains to loopback via \`{HOSTS_LABEL}\`.
          </p>
        </div>

        <div className="p-5 ui-radius-panel liquid-glass border space-y-3">
          <div className="flex items-center space-x-2 text-xs font-mono font-bold uppercase tracking-wider text-rose-500">
            <AppWindow className="w-4 h-4" />
            <span>App Blocking</span>
          </div>
          <p 
            className="text-xs leading-relaxed"
            style={{ color: currentTheme.textSecondary }}
          >
            Closes blocked apps whenever they launch during a session.
          </p>
        </div>

        <div className="p-5 ui-radius-panel liquid-glass border space-y-3">
          <div className="flex items-center space-x-2 text-xs font-mono font-bold uppercase tracking-wider text-amber-500">
            <Lock className="w-4 h-4" />
            <span>Clean Unblock</span>
          </div>
          <p 
            className="text-xs leading-relaxed"
            style={{ color: currentTheme.textSecondary }}
          >
            Restores routes and releases apps when a session ends.
          </p>
        </div>
      </div>
    </div>
  );
};
