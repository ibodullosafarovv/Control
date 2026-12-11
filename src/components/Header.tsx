import { useMemo } from 'react';
import { Settings, Search, Moon, Sun, MessageSquare } from 'lucide-react';
import type { ActiveSessionState } from '../types';
import { shortcutLabel } from '../services/platform';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';
import { HeaderAction } from './HeaderAction';

import { navigation, type NavTab } from './navigation';

export type { NavTab } from './navigation';

interface HeaderProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeSession: ActiveSessionState | null;
  reducedMotion?: boolean;
  onOpenPreferences: (section: 'settings') => void;
  onOpenCommandPalette: () => void;
  isDark: boolean;
  onToggleColorMode: () => void;
  onOpenReport: () => void;
  tourTarget?: NavTab | null;
}

export function Header({
  activeTab, onSelectTab, activeSession, reducedMotion, onOpenPreferences, onOpenCommandPalette,
  isDark, onToggleColorMode, onOpenReport, tourTarget,
}: HeaderProps) {
  const colorModeLabel = isDark ? 'Switch to light mode' : 'Switch to dark mode';
  const activePage = activeTab === 'launcher' ? 'tasks' : activeTab;
  const selectedPage = navigation.find(({ id }) => id === activePage)?.id ?? null;
  const sessionPaused = activeSession?.isPaused ?? null;
  const segments = useMemo(() => navigation.map(({ id, label, icon: Icon }) => {
    const showStatus = id === 'timer' && sessionPaused !== null;
    return {
      value: id,
      label,
      color: `var(--control-${id}-accent)`,
      description: showStatus ? (sessionPaused ? 'Session paused' : 'Session in progress') : undefined,
      icon: (
        <>
          <Icon size={16} />
          {showStatus && <span className="control-session-dot" data-paused={sessionPaused} />}
        </>
      ),
    };
  }), [sessionPaused]);

  return (
    <header className="control-header window-drag-region z-40">
      <div data-tour-target={tourTarget ? 'navigate' : undefined} className="control-header-navigation">
        <LiquidSegmentedControl
          navigation
          className="control-nav"
          aria-label="Control navigation"
          segments={segments}
          value={selectedPage}
          onChange={onSelectTab}
          reducedMotion={reducedMotion}
        />
      </div>

      <div className="control-header-actions">
        <div className="control-header-action-group">
          <HeaderAction onClick={onOpenCommandPalette} label="Search" title={`Search (${shortcutLabel('K')})`} reducedMotion={reducedMotion}>
            <Search size={16} aria-hidden="true" />
          </HeaderAction>
          <HeaderAction onClick={() => onOpenPreferences('settings')} label="Open settings" title={`Settings (${shortcutLabel(',')})`} reducedMotion={reducedMotion}>
            <Settings size={16} aria-hidden="true" />
          </HeaderAction>
        </div>
        <HeaderAction className="control-header-action-circle" onClick={onToggleColorMode} label={colorModeLabel} title={colorModeLabel} reducedMotion={reducedMotion}>
          {isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
        </HeaderAction>
        <HeaderAction className="control-header-action-circle" onClick={onOpenReport} label="Open report form" title="Report" reducedMotion={reducedMotion}>
          <MessageSquare size={16} aria-hidden="true" />
        </HeaderAction>
      </div>
    </header>
  );
}
