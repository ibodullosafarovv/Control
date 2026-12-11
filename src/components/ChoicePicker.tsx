import type { ChangeEvent, CSSProperties, ReactNode } from 'react';
import './ChoicePicker.css';

export function ChoicePicker({ children, value, onChange, disabled, title, 'aria-label': ariaLabel, style, autoFocus, onBlur, className }: {
  children: ReactNode;
  value: string | number;
  onChange(event: ChangeEvent<HTMLSelectElement>): void;
  disabled?: boolean;
  autoFocus?: boolean;
  onBlur?(): void;
  title?: string;
  'aria-label'?: string;
  className?: string;
  style?: CSSProperties;
}) {
  return <select className={`choice-select ${className || ''}`} value={value} onChange={onChange}
    disabled={disabled} title={title} aria-label={ariaLabel} style={style} autoFocus={autoFocus} onBlur={onBlur}>
    {children}
  </select>;
}
