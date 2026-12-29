import { LayoutGrid, List } from 'lucide-react';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';
import type { ModeView } from './useModeViewPref';

const layouts = [
  { value: 'grid', label: 'Grid view', title: 'Grid view', icon: <LayoutGrid size={16} />, color: 'var(--ambient-primary)' },
  { value: 'list', label: 'List view', title: 'List view', icon: <List size={16} />, color: 'var(--ambient-primary)' },
] as const;

interface ModeViewToggleProps {
  view: ModeView;
  onChange: (view: ModeView) => void;
}

export function ModeViewToggle({ view, onChange }: ModeViewToggleProps) {
  return (
    <LiquidSegmentedControl
      aria-label="View layout"
      className="mode-view-toggle"
      segments={layouts}
      value={view}
      onChange={onChange}
    />
  );
}
