import { tr } from '../language';
import { Settings, Search, Moon, Sun, MessageSquare } from 'lucide-react';
import type { ActiveSessionState } from '../types';
import { shortcutLabel } from '../services/platform';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';
import { GlassAction, GlassActionGroup } from './GlassAction';

import { navigation, type NavTab } from './navigation';

export type { NavTab } from './navigation';

interface HeaderProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeSession: ActiveSessionState | null;
  onOpenPreferences: (section: 'settings') => void;
  onOpenCommandPalette: () => void;
  isDark: boolean;
  onToggleColorMode: () => void;
  onOpenReport: () => void;
  /** Covered by the timer. */
  inert?: boolean;
}

export function Header({
  activeTab, onSelectTab, activeSession, onOpenPreferences, onOpenCommandPalette,
  isDark, onToggleColorMode, onOpenReport, inert,
}: HeaderProps) {
  const colorModeLabel = isDark ? tr("Switch to light mode") : tr("Switch to dark mode");
  const activePage = activeTab === 'launcher' ? 'tasks' : activeTab;
  const selectedPage = navigation.find(({ id }) => id === activePage)?.id ?? null;
  const sessionPaused = activeSession?.isPaused ?? null;
  const segments = navigation.map(({ id, label, icon: Icon }) => {
    const showStatus = id === 'timer' && sessionPaused !== null;
    return {
      value: id,
      label: tr(label),
      color: `var(--control-${id}-accent)`,
      description: showStatus ? (sessionPaused ? tr("Session paused") : tr("Session in progress")) : undefined,
      icon: (
        <>
          <Icon size={16} />
          {showStatus && <span className="control-session-dot" data-paused={sessionPaused} />}
        </>
      ),
    };
  });

  return (
    <header className="control-header window-drag-region z-40" inert={inert}>
      <div className="control-header-navigation">
        <LiquidSegmentedControl
          navigation
          className="control-nav"
          aria-label={tr("Control navigation")}
          segments={segments}
          value={selectedPage}
          onChange={onSelectTab}
        />
      </div>

      <div className="control-header-actions">
        <GlassActionGroup actions={[
          { label: tr("Search"), title: `Search (${shortcutLabel('K')})`, color: '#4b9fe8', onClick: onOpenCommandPalette, children: <Search size={16} aria-hidden="true" /> },
          { label: tr("Open settings"), title: `Settings (${shortcutLabel(',')})`, color: '#8b9099', onClick: () => onOpenPreferences('settings'), children: <Settings size={16} aria-hidden="true" /> },
        ]} />
        <GlassAction label={colorModeLabel} title={colorModeLabel} color="#e5a83d" onClick={onToggleColorMode}>{isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}</GlassAction>
        <GlassAction label={tr("Open report form")} title={tr("Report")} color="#e77d83" onClick={onOpenReport}><MessageSquare size={16} aria-hidden="true" /></GlassAction>
      </div>
    </header>
  );
}
