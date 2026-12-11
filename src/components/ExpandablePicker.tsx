import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import './ChoicePicker.css';

export function ExpandablePicker({ label, value, children, disabled, autoFocus, open, onOpenChange }: {
  label: string;
  value: ReactNode;
  children: ReactNode;
  disabled?: boolean;
  autoFocus?: boolean;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const id = useId();
  const [openedOnce, setOpenedOnce] = useState(open);
  const update = (next: boolean) => { if (next) setOpenedOnce(true); onOpenChange(next); };
  return <div className="expandable-picker" onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.stopPropagation(); update(false); const trigger = event.currentTarget.querySelector<HTMLButtonElement>('.expandable-picker-trigger'); trigger?.focus(); }
  }}>
    <button type="button" className="expandable-picker-trigger" aria-label={`${label}: ${typeof value === 'string' ? value : ''}`} aria-expanded={open} aria-controls={id} disabled={disabled} autoFocus={autoFocus} onClick={() => update(!open)}>
      <span className="expandable-picker-value">{value}</span><ChevronDown className="expandable-picker-chevron" size={15} aria-hidden="true" />
    </button>
    <div id={id} className="expandable-picker-panel" data-open={open} inert={!open} aria-hidden={!open}>
      <div className="expandable-picker-clip"><div className="expandable-picker-content">{(open || openedOnce) && children}</div></div>
    </div>
  </div>;
}
