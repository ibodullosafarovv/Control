import React, { useLayoutEffect, useRef } from 'react';
import { CheckSquare, Timer, Calendar, Sliders, Settings, Search, StickyNote } from 'lucide-react';
import { ThemeId, ActiveSessionState } from '../types';
import { IS_MAC, shortcutLabel } from '../services/platform';

export type NavTab = 'tasks' | 'launcher' | 'timer' | 'modes' | 'planner' | 'blocker' | 'history' | 'settings' | 'notes';

interface HeaderProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activeSession: ActiveSessionState | null;
  theme: ThemeId;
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

export const Header: React.FC<HeaderProps> = ({
  activeTab, onSelectTab, activeSession, onOpenPreferences, onOpenCommandPalette,
}) => {
  const navRef = useRef<HTMLElement>(null);
  const selectedTab = activeTab === 'launcher' ? 'tasks' : activeTab;
  const hasSelection = navigation.some(({ id }) => id === selectedTab);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const selected = nav?.querySelector<HTMLButtonElement>('button[aria-current="page"]');
    if (!nav || !selected) return;

    const positionIndicator = () => {
      const navRect = nav.getBoundingClientRect();
      const selectedRect = selected.getBoundingClientRect();
      nav.style.setProperty('--nav-selection-x', `${selectedRect.left - navRect.left}px`);
      nav.style.setProperty('--nav-selection-width', `${selectedRect.width}px`);
    };

    positionIndicator();
    const resizeObserver = new ResizeObserver(positionIndicator);
    resizeObserver.observe(nav);
    resizeObserver.observe(selected);
    return () => resizeObserver.disconnect();
  }, [selectedTab]);

  return (
    <header className="control-header window-drag-region relative z-40 shrink-0">
      {IS_MAC && <div className="w-16 shrink-0" />}
      <button type="button" className="control-settings-button" onClick={() => onOpenPreferences('settings')} aria-label="Open settings" title="Settings">
        <Settings size={19} aria-hidden="true" />
      </button>

      <nav ref={navRef} className="control-nav" aria-label="Control navigation">
        {hasSelection && <span aria-hidden="true" className="control-nav-indicator" data-section={selectedTab} />}
        {navigation.map(({ id, label, icon: Icon }) => {
          const selected = selectedTab === id;
          return (
            <button key={id} type="button" data-section={id} onClick={() => onSelectTab(id)} aria-current={selected ? 'page' : undefined}>
              <Icon size={16} aria-hidden="true" />
              {label}
              {id === 'timer' && activeSession && (
                <span
                  className="control-session-dot"
                  role="img"
                  aria-label={activeSession.isPaused ? 'Session paused' : 'Session in progress'}
                  data-paused={activeSession.isPaused}
                />
              )}
            </button>
          );
        })}
      </nav>

      <div className="control-header-actions">
        <button onClick={onOpenCommandPalette} className="control-search" aria-label="Search">
          <Search size={16} aria-hidden="true" />
          <span className="hidden lg:inline">Search</span>
          <kbd>{shortcutLabel('K')}</kbd>
        </button>

      </div>
    </header>
  );
};
