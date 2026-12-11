import { Children, isValidElement, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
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
  const [draft, setDraft] = useState(String(value));
  useEffect(() => { setDraft(String(value)); }, [value]);
  const index = Math.max(0, options.findIndex(option => option.value === (commitOnDone ? draft : String(value))));
  const label = ariaLabel || title || 'Choose an option';
  return <div className="choice-picker" style={style} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onBlur?.(); }}>
    {options.length ? <Wheel label={label} value={index} max={options.length - 1} disabled={disabled} autoFocus={autoFocus} format={n => options[n]?.label || ''} onChange={n => {
      if (commitOnDone) setDraft(options[n].value); else onChange({ target: { value: options[n].value } });
    }} /> : <span className="choice-picker-empty">No options</span>}
    {commitOnDone && draft !== String(value) && <button type="button" className="choice-picker-apply" onClick={() => onChange({ target: { value: draft } })}>Apply</button>}
  </div>;
}
