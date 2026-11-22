import { useMemo } from 'react';
import { CheckSquare, Timer, Calendar, Sliders, Settings, Search, StickyNote } from 'lucide-react';
import type { ActiveSessionState } from '../types';
import { IS_MAC, shortcutLabel } from '../services/platform';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';

export type NavTab = 'tasks' | 'launcher' | 'timer' | 'modes' | 'planner' | 'blocker' | 'history' | 'settings' | 'notes';

interface HeaderProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeSession: ActiveSessionState | null;
  reducedMotion?: boolean;
  onOpenPreferences: (section: 'settings' | 'themes' | 'obsidian') => void;
  onOpenCommandPalette: () => void;
}

const navigation = [
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'timer', label: 'Timer', icon: Timer },
  { id: 'planner', label: 'Planner', icon: Calendar },
  { id: 'modes', label: 'Modes', icon: Sliders },
  { id: 'notes', label: 'Notes', icon: StickyNote },
] as const;

export function Header({
  activeTab, onSelectTab, activeSession, reducedMotion, onOpenPreferences, onOpenCommandPalette,
}: HeaderProps) {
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
    <header className="control-header window-drag-region relative z-40 shrink-0">
      {IS_MAC && <div className="w-16 shrink-0" />}
      <button type="button" className="control-settings-button" onClick={() => onOpenPreferences('settings')} aria-label="Open settings" title="Settings">
        <Settings size={19} aria-hidden="true" />
      </button>

      <LiquidSegmentedControl
        navigation
        className="control-nav"
        aria-label="Control navigation"
        segments={segments}
        value={selectedPage}
        onChange={onSelectTab}
        reducedMotion={reducedMotion}
      />

      <div className="control-header-actions">
        <button onClick={onOpenCommandPalette} className="control-search" aria-label="Search">
          <Search size={16} aria-hidden="true" />
          <span className="hidden lg:inline">Search</span>
          <kbd>{shortcutLabel('K')}</kbd>
        </button>
      </div>
    </header>
  );
}
