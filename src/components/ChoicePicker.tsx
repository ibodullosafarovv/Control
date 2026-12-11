import { Children, isValidElement, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ExpandablePicker } from './ExpandablePicker';
import { Wheel } from './TimePicker';

type OptionProps = { value?: string | number; children?: ReactNode };
type Change = { target: { value: string } };

function textOf(children: ReactNode): string {
  return Children.toArray(children).map(child => {
    if (typeof child === 'string' || typeof child === 'number') return String(child);
    return isValidElement<{ children?: ReactNode }>(child) ? textOf(child.props.children) : '';
  }).join('');
}

export function ChoicePicker({ children, value, onChange, disabled, title, 'aria-label': ariaLabel, style, autoFocus, onBlur, commitOnDone = false }: {
  children: ReactNode; value: string | number; onChange(event: Change): void; disabled?: boolean;
  commitOnDone?: boolean; autoFocus?: boolean; onBlur?(): void; title?: string; 'aria-label'?: string;
  className?: string; style?: CSSProperties;
}) {
  const options = Children.toArray(children).flatMap(child => {
    if (!isValidElement<OptionProps>(child) || child.type !== 'option') return [];
    const label = textOf(child.props.children).trim().replace(/\s+/g, ' ');
    return [{ value: String(child.props.value ?? label), label }];
  });
  const [open, setOpen] = useState(!!autoFocus);
  const [draft, setDraft] = useState(String(value));
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) setDraft(String(value)); }, [value, open]);
  const current = commitOnDone && open ? draft : String(value);
  const index = Math.max(0, options.findIndex(option => option.value === current));
  const selected = options[index];
  const label = ariaLabel || title || 'Choose an option';
  const finish = (indexToCommit: number) => {
    const next = options[indexToCommit]?.value;
    root.current?.querySelector<HTMLButtonElement>('.expandable-picker-trigger')?.focus();
    if (commitOnDone && next !== undefined && next !== String(value)) onChange({ target: { value: next } });
    else if (onBlur && next === String(value)) onBlur();
    setOpen(false);
  };
  return <div ref={root} className="choice-picker" style={style} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onBlur?.(); }}>
    <ExpandablePicker label={label} value={selected?.label || 'No options'} disabled={disabled || !selected} autoFocus={autoFocus} open={open} onOpenChange={next => { if (next) setDraft(String(value)); setOpen(next); }}>
      {selected && <><div className="drum-cap" aria-hidden="true" /><Wheel label={label} value={index} max={options.length - 1} disabled={disabled} format={n => options[n]?.label || ''} onChange={n => {
        if (commitOnDone) setDraft(options[n].value); else onChange({ target: { value: options[n].value } });
      }} onActivate={finish} /><div className="drum-actions"><button type="button" className="expandable-picker-done" onClick={() => finish(index)}>Done</button></div></>}
    </ExpandablePicker>
  </div>;
}
