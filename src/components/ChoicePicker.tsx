import { Children, isValidElement, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { ExpandablePicker } from './ExpandablePicker';

type OptionProps = { value?: string | number; children?: ReactNode };
type Change = { target: { value: string } };

function textOf(children: ReactNode): string {
  return Children.toArray(children).map(child => {
    if (typeof child === 'string' || typeof child === 'number') return String(child);
    return isValidElement<{ children?: ReactNode }>(child) ? textOf(child.props.children) : '';
  }).join('');
}

export function ChoicePicker({ children, value, onChange, disabled, title, 'aria-label': ariaLabel, style, autoFocus, onBlur }: {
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
  const root = useRef<HTMLDivElement>(null);
  const selected = options.find(option => option.value === String(value)) || options[0];
  const label = ariaLabel || title || 'Choose an option';
  return <div ref={root} className="choice-picker" style={style} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onBlur?.(); }}>
    <ExpandablePicker label={label} value={selected?.label || 'No options'} disabled={disabled || !selected} autoFocus={autoFocus} open={open} onOpenChange={setOpen}>
      <div className="expandable-options" role="group" aria-label={`${label} options`}>
        {options.map(option => <button type="button" key={option.value} className="expandable-option" aria-pressed={option.value === String(value)} onClick={() => {
          const changed = option.value !== String(value);
          if (changed) window.controlAPI?.timePickerHaptic?.();
          root.current?.querySelector<HTMLButtonElement>('.expandable-picker-trigger')?.focus();
          if (changed) onChange({ target: { value: option.value } });
          else onBlur?.();
          setOpen(false);
        }}><span>{option.label}</span>{option.value === String(value) && <Check size={14} aria-hidden="true" />}</button>)}
      </div>
    </ExpandablePicker>
  </div>;
}
