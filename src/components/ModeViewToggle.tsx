import React from 'react';
import { LayoutGrid, List } from 'lucide-react';
import { ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { ModeView } from './useModeViewPref';

interface ModeViewToggleProps {
  view: ModeView;
  onChange: (v: ModeView) => void;
  theme: ThemeId;
}

/** Small segmented grid/list switcher matching the app's pill language. */
export const ModeViewToggle: React.FC<ModeViewToggleProps> = ({ view, onChange, theme }) => {
  const currentTheme = THEMES[theme] || THEMES.serika;
  const isDark = currentTheme.isDark;
  const btn = (active: boolean) =>
    `p-1.5 rounded-lg transition-all cursor-pointer ${
      active
        ? isDark
          ? 'bg-white/15 text-white shadow-sm'
          : 'bg-black/10 text-zinc-900 shadow-sm'
        : 'text-zinc-500 hover:text-zinc-300'
    }`;
  return (
    <div
      className="flex items-center gap-0.5 p-0.5 rounded-xl liquid-glass border"
      style={{ color: currentTheme.textSecondary }}
      title="Toggle grid / list view"
    >
      <button onClick={() => onChange('grid')} className={btn(view === 'grid')} title="Grid view">
        <LayoutGrid className="w-3.5 h-3.5" />
      </button>
      <button onClick={() => onChange('list')} className={btn(view === 'list')} title="List view">
        <List className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
