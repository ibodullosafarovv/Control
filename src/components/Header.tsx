import { useMemo } from 'react';
import { CheckSquare, Timer, Calendar, Sliders, Settings, Search, StickyNote, BarChart3 } from 'lucide-react';
import type { ActiveSessionState } from '../types';
import { shortcutLabel } from '../services/platform';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';

export type NavTab = 'tasks' | 'launcher' | 'timer' | 'modes' | 'planner' | 'blocker' | 'history' | 'settings' | 'notes';

interface HeaderProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeSession: ActiveSessionState | null;
  reducedMotion?: boolean;
  onOpenPreferences: (section: 'settings' | 'appearance' | 'obsidian') => void;
  onOpenCommandPalette: () => void;
}

const navigation = [
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'timer', label: 'Timer', icon: Timer },
  { id: 'planner', label: 'Planner', icon: Calendar },
  { id: 'modes', label: 'Modes', icon: Sliders },
  { id: 'notes', label: 'Notes', icon: StickyNote },
  { id: 'history', label: 'Stats', icon: BarChart3 },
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
    <header className="control-header window-drag-region z-40">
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
        <button type="button" onClick={onOpenCommandPalette} aria-label="Search" title={`Search (${shortcutLabel('K')})`}>
          <Search size={16} aria-hidden="true" />
        </button>
        <button type="button" onClick={() => onOpenPreferences('settings')} aria-label="Open settings" title={`Settings (${shortcutLabel(',')})`}>
          <Settings size={16} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
