import { useMemo } from 'react';
import { Settings, Search, Moon, Sun, MessageSquare } from 'lucide-react';
import type { ActiveSessionState } from '../types';
import { shortcutLabel } from '../services/platform';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';
import { GlassAction, GlassActionGroup } from './GlassAction';
import { GlassButton } from './liquid-glass/glass-button';
import { GlassButtonGroup, GlassButtonGroupItem } from './liquid-glass/glass-button-group';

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
}

export function Header({
  activeTab, onSelectTab, activeSession, reducedMotion, onOpenPreferences, onOpenCommandPalette,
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
          reducedMotion={reducedMotion}
        />
      </div>

      <div className="control-header-actions">
        {/* Control's own reduced-motion preference is independent of the system setting. */}
        {reducedMotion ? <>
          <GlassActionGroup reducedMotion={reducedMotion} actions={[
            { label: 'Search', title: `Search (${shortcutLabel('K')})`, color: '#4b9fe8', onClick: onOpenCommandPalette, children: <Search size={16} aria-hidden="true" /> },
            { label: 'Open settings', title: `Settings (${shortcutLabel(',')})`, color: '#8b9099', onClick: () => onOpenPreferences('settings'), children: <Settings size={16} aria-hidden="true" /> },
          ]} />
          <GlassAction className="control-header-action-circle" label={colorModeLabel} title={colorModeLabel} color="#e5a83d" reducedMotion={reducedMotion} onClick={onToggleColorMode}>{isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}</GlassAction>
          <GlassAction className="control-header-action-circle" label="Open report form" title="Report" color="#e77d83" reducedMotion={reducedMotion} onClick={onOpenReport}><MessageSquare size={16} aria-hidden="true" /></GlassAction>
        </> : <>
          <GlassButtonGroup aria-label="Workspace actions" material="clear">
            <GlassButtonGroupItem aria-label="Search" title={`Search (${shortcutLabel('K')})`} className="!px-0" onClick={onOpenCommandPalette}>
              <Search aria-hidden="true" />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem aria-label="Open settings" title={`Settings (${shortcutLabel(',')})`} className="!px-0" onClick={() => onOpenPreferences('settings')}>
              <Settings aria-hidden="true" />
            </GlassButtonGroupItem>
          </GlassButtonGroup>
          <GlassButton aria-label={colorModeLabel} title={colorModeLabel} className="w-10 !px-0" icon={isDark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />} onClick={onToggleColorMode} />
          <GlassButton aria-label="Open report form" title="Report" className="w-10 !px-0" icon={<MessageSquare aria-hidden="true" />} onClick={onOpenReport} />
        </>}
      </div>
    </header>
  );
}
