import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronsUpDown } from 'lucide-react';
import './ChoicePicker.css';

export function ExpandablePicker({ label, value, children, disabled, autoFocus, open, onOpenChange }: {
  label: string; value: ReactNode; children: ReactNode; disabled?: boolean; autoFocus?: boolean;
  open: boolean; onOpenChange(open: boolean): void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [openedOnce, setOpenedOnce] = useState(open);
  const update = (next: boolean) => { if (next) setOpenedOnce(true); onOpenChange(next); };
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) onOpenChange(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open, onOpenChange]);
  useEffect(() => {
    if (open) root.current?.querySelector<HTMLElement>('.time-wheel')?.focus({ preventScroll: true });
  }, [open]);
  return <div ref={root} className="expandable-picker" data-open={open} onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.stopPropagation(); update(false); root.current?.querySelector<HTMLButtonElement>('.expandable-picker-trigger')?.focus(); }
  }}>
    <button type="button" className="expandable-picker-trigger" aria-label={`${label}: ${typeof value === 'string' ? value : ''}`} aria-expanded={open} aria-controls={id} disabled={disabled} autoFocus={autoFocus} onClick={() => update(!open)}>
      <span className="expandable-picker-value">{value}</span><ChevronsUpDown className="expandable-picker-chevron" size={14} aria-hidden="true" />
    </button>
    <div id={id} className="expandable-picker-panel" data-open={open} inert={!open} aria-hidden={!open}>
      <div className="expandable-picker-content">{(open || openedOnce) && children}</div>
    </div>
  </div>;
}
