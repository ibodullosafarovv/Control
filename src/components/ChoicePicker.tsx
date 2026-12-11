import { Children, isValidElement, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Wheel } from './TimePicker';
import './ChoicePicker.css';

type OptionProps = { value?: string | number; children?: ReactNode };
type Change = { target: { value: string } };

function textOf(children: ReactNode): string {
  return Children.toArray(children).map(child => {
    if (typeof child === 'string' || typeof child === 'number') return String(child);
    return isValidElement<{ children?: ReactNode }>(child) ? textOf(child.props.children) : '';
  }).join('');
}

export function ChoicePicker({ children, value, onChange, disabled, title, 'aria-label': ariaLabel, style, autoFocus, onBlur, commitOnDone = false }: {
  children: ReactNode;
  value: string | number;
  onChange(event: Change): void;
  disabled?: boolean;
  commitOnDone?: boolean;
  autoFocus?: boolean;
  onBlur?(): void;
  title?: string;
  'aria-label'?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const options = Children.toArray(children).flatMap(child => {
    if (!isValidElement<OptionProps>(child) || child.type !== 'option') return [];
    const label = textOf(child.props.children).trim().replace(/\s+/g, ' ');
    return [{ value: String(child.props.value ?? label), label }];
  });
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(String(value));
  const index = Math.max(0, options.findIndex(option => option.value === (open && commitOnDone ? draft : String(value))));
  const selected = options[index];
  const label = ariaLabel || title || 'Choose an option';
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  return <div className="time-picker choice-picker" ref={root} style={style} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onBlur?.(); }} onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); }
  }}>
    <button type="button" className="time-picker-trigger choice-picker-trigger" disabled={disabled || !selected} autoFocus={autoFocus} aria-label={`${label}: ${selected?.label || 'No options'}`} aria-expanded={open} aria-haspopup="true" onClick={() => { if (!open) setDraft(String(value)); setOpen(!open); }}>
      <span>{selected?.label || 'No options'}</span><ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && selected && <div className="time-picker-popover choice-picker-popover" role="group" aria-label={label}>
      <div className="time-picker-head"><span>{label}</span><button type="button" onClick={() => { if (commitOnDone && draft !== String(value)) onChange({ target: { value: draft } }); setOpen(false); }}>Done</button></div>
      <Wheel label={label} value={index} max={options.length - 1} format={n => options[n]?.label || ''} onChange={n => { if (commitOnDone) setDraft(options[n].value); else onChange({ target: { value: options[n].value } }); }} />
    </div>}
  </div>;
}
