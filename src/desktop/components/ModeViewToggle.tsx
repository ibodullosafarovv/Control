import { LayoutGrid, List } from 'lucide-react';
import { LiquidSegmentedControl, type LiquidSegment } from './LiquidSegmentedControl';
import type { ModeView } from './useModeViewPref';

interface ModeViewToggleProps {
  view: ModeView;
  onChange: (v: ModeView) => void;
  reducedMotion?: boolean;
}

const layoutOptions: readonly LiquidSegment<ModeView>[] = [
  { value: 'grid', label: 'Grid view', title: 'Grid view', color: 'var(--section-accent, var(--control-accent))', icon: <LayoutGrid size={14} /> },
  { value: 'list', label: 'List view', title: 'List view', color: 'var(--section-accent, var(--control-accent))', icon: <List size={14} /> },
];

export function ModeViewToggle({ view, onChange, reducedMotion }: ModeViewToggleProps) {
  return (
    <LiquidSegmentedControl
      className="layout-view-switcher"
      aria-label="Layout"
      segments={layoutOptions}
      value={view}
      onChange={onChange}
      reducedMotion={reducedMotion}
    />
  );
}
