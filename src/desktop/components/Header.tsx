import { useMemo } from 'react';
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
  openTabs: NavTab[];
  onOpenPane: (tab: NavTab) => void;
  onPlacementDrag: (tab: NavTab, phase: 'move' | 'end' | 'cancel', x: number, y: number) => void;
  activeSession: ActiveSessionState | null;
  reducedMotion?: boolean;
  onOpenPreferences: (section: 'settings') => void;
  onOpenCommandPalette: () => void;
  isDark: boolean;
  onToggleColorMode: () => void;
  onOpenReport: () => void;
}

export function Header({
  activeTab, onSelectTab, openTabs, onOpenPane, onPlacementDrag, activeSession, reducedMotion, onOpenPreferences, onOpenCommandPalette,
  isDark, onToggleColorMode, onOpenReport,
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
      <div className="control-header-navigation">
        <LiquidSegmentedControl
          navigation
          className="control-nav"
          aria-label="Control navigation"
          segments={segments}
          value={selectedPage}
          onChange={onSelectTab}
          onPlacementDrag={onPlacementDrag}
          reducedMotion={reducedMotion}
        />
      </div>

      <div className="control-header-actions">
        <select className="control-add-pane" aria-label="Add pane" title="Add a pane, or hold Command and drag a section to either side" value="" onChange={(event) => { if (event.target.value) onOpenPane(event.target.value as NavTab); }}>
          <option value="">{openTabs.length >= 3 ? '3 panes open' : '+ Add pane'}</option>
          {navigation.filter(({ id }) => !openTabs.includes(id)).map(({ id, label }) => <option key={id} value={id} disabled={openTabs.length >= 3}>{label}</option>)}
        </select>
        <GlassActionGroup reducedMotion={reducedMotion} actions={[
          { label: 'Search', title: `Search (${shortcutLabel('K')})`, color: '#4b9fe8', onClick: onOpenCommandPalette, children: <Search size={16} aria-hidden="true" /> },
          { label: 'Open settings', title: `Settings (${shortcutLabel(',')})`, color: '#8b9099', onClick: () => onOpenPreferences('settings'), children: <Settings size={16} aria-hidden="true" /> },
        ]} />
        <GlassAction className="control-header-action-circle" label={colorModeLabel} title={colorModeLabel} color="#e5a83d" reducedMotion={reducedMotion} onClick={onToggleColorMode}>{isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}</GlassAction>
        <GlassAction className="control-header-action-circle" label="Open report form" title="Report" color="#e77d83" reducedMotion={reducedMotion} onClick={onOpenReport}><MessageSquare size={16} aria-hidden="true" /></GlassAction>
      </div>
    </header>
  );
}
