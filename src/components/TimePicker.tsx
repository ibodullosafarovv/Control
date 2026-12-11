import { useEffect, useRef, useState } from 'react';
import { ExpandablePicker } from './ExpandablePicker';
import './TimePicker.css';

const ROW = 36;
const pad = (value: number) => String(value).padStart(2, '0');

type ChangeEvent = { target: { value: string } };

function restorePickerFocus(button: HTMLButtonElement) {
  button.closest('.expandable-picker')?.querySelector<HTMLButtonElement>('.expandable-picker-trigger')?.focus();
}

export function Wheel({ label, value, max, onChange, format = pad, disabled = false, autoFocus = false, onActivate }: { label: string; value: number; max: number; onChange(value: number): void; format?(value: number): string; disabled?: boolean; autoFocus?: boolean; onActivate?(value: number): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; top: number; moved: boolean } | null>(null);
  const last = useRef(value);
  useEffect(() => {
    if (ref.current && Math.abs(ref.current.scrollTop - value * ROW) > ROW / 2) ref.current.scrollTop = value * ROW;
    last.current = value;
  }, [value]);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  const choose = (next: number) => {
    if (disabled) return;
    const bounded = Math.max(0, Math.min(max, next));
    if (bounded !== last.current) {
      last.current = bounded;
      onChange(bounded);
      window.controlAPI?.timePickerHaptic?.();
      if (!window.controlAPI && typeof navigator.vibrate === 'function') navigator.vibrate(5);
    }
  };
  return <div className="time-wheel-wrap">
    <div className="time-wheel-highlight" />
    <div ref={ref} className="time-wheel" role="spinbutton" tabIndex={disabled ? -1 : 0} aria-disabled={disabled || undefined} aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-valuetext={format(value)}
      onScroll={e => choose(Math.round(e.currentTarget.scrollTop / ROW))}
      onKeyDown={e => {
        const next = e.key === 'ArrowUp' ? value - 1 : e.key === 'ArrowDown' ? value + 1 : e.key === 'PageUp' ? value - 5 : e.key === 'PageDown' ? value + 5 : e.key === 'Home' ? 0 : e.key === 'End' ? max : null;
        if (next !== null) { e.preventDefault(); e.stopPropagation(); choose(next); ref.current?.scrollTo({ top: Math.max(0, Math.min(max, next)) * ROW, behavior: 'instant' }); }
        else if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); if (onActivate && !disabled) { e.preventDefault(); onActivate(value); } }
      }}
      onPointerDown={e => { if (e.pointerType === 'mouse') { drag.current = { y: e.clientY, top: e.currentTarget.scrollTop, moved: false }; e.currentTarget.style.scrollSnapType = 'none'; e.currentTarget.setPointerCapture(e.pointerId); } }}
      onPointerMove={e => { if (drag.current) { const delta = e.clientY - drag.current.y; if (Math.abs(delta) > 3) drag.current.moved = true; e.currentTarget.scrollTop = drag.current.top - delta; } }}
      onPointerUp={e => { if (drag.current) { const moved = drag.current.moved; drag.current = null; e.currentTarget.style.scrollSnapType = ''; const next = moved ? Math.round(e.currentTarget.scrollTop / ROW) : Math.round((e.currentTarget.scrollTop + e.clientY - e.currentTarget.getBoundingClientRect().top - ROW * 1.5) / ROW); choose(next); e.currentTarget.scrollTo({ top: Math.max(0, Math.min(max, next)) * ROW, behavior: moved && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' }); if (!moved && !disabled) onActivate?.(Math.max(0, Math.min(max, next)));  } }}
      onPointerCancel={e => { drag.current = null; e.currentTarget.style.scrollSnapType = ''; }}>
      {Array.from({ length: max + 1 }, (_, n) => {
        const distance = n - value;
        return <div key={n} className="time-wheel-row" aria-hidden="true" style={{ transform: `rotateX(${Math.max(-70, Math.min(70, -distance * 25))}deg) scale(${Math.max(0.75, 1 - Math.abs(distance) * 0.08)})`, opacity: Math.max(0.25, 1 - Math.abs(distance) * 0.3) }} onClick={event => { const pointerType = (event.nativeEvent as PointerEvent).pointerType; if (!disabled && (pointerType === 'touch' || pointerType === 'pen')) { choose(n); onActivate?.(n); } }}>{format(n)}</div>;
      })}
    </div>
  </div>;
}

export function TimePicker({ value, onChange, label = 'Time', allowClear = false }: { value: string; onChange(event: ChangeEvent): void; label?: string; allowClear?: boolean; className?: string; style?: React.CSSProperties }) {
  const [open, setOpen] = useState(false);
  const [hour, minute] = /^\d{2}:\d{2}$/.test(value) ? value.split(':').map(Number) : [9, 0];
  const set = (h: number, m: number) => onChange({ target: { value: `${pad(h)}:${pad(m)}` } });
  return <div className="time-picker" role="group" aria-label={label}>
    <ExpandablePicker label={label} value={value || 'Set time'} open={open} onOpenChange={setOpen}>
      <div className="drum-cap">{!value && <button type="button" className="time-picker-action" onClick={() => set(hour, minute)}>Set to {pad(hour)}:{pad(minute)}</button>}</div>
      <div className="time-picker-wheels"><Wheel label={`${label} hours`} value={hour} max={23} onChange={h => set(h, minute)} /><span className="time-picker-colon">:</span><Wheel label={`${label} minutes`} value={minute} max={59} onChange={m => set(hour, m)} /></div>
      <div className="drum-actions">{allowClear && value && <button type="button" className="time-picker-action" onClick={event => { restorePickerFocus(event.currentTarget); onChange({ target: { value: '' } }); setOpen(false); }}>Clear time</button>}<button type="button" className="expandable-picker-done" onClick={event => { restorePickerFocus(event.currentTarget); setOpen(false); }}>Done</button></div>
    </ExpandablePicker>
  </div>;
}

export function GoalPicker({ value, onChange }: { value: number; onChange(value: number): void }) {
  const [open, setOpen] = useState(false);
  const format = (minutes: number) => `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}h ` : ''}${minutes % 60 ? `${minutes % 60}m` : ''}`.trim();
  return <div className="time-picker goal-picker" role="group" aria-label="Daily goal">
    <div className="goal-picker-label">Daily goal</div>
    <ExpandablePicker label="Daily goal" value={format(value)} open={open} onOpenChange={setOpen}>
      <div className="goal-picker-presets drum-cap">{[30, 60, 120, 180, 240].map(n => <button type="button" key={n} className={n === value ? 'selected' : ''} onClick={() => { if (n !== value) { onChange(n); window.controlAPI?.timePickerHaptic?.(); } }}>{format(n)}</button>)}</div>
      <div className="time-picker-wheels"><Wheel label="Daily goal, 15 minute increments" value={Math.max(0, Math.min(47, Math.round(value / 15) - 1))} max={47} format={n => format((n + 1) * 15)} onChange={n => onChange((n + 1) * 15)} /></div>
      <div className="drum-actions"><button type="button" className="expandable-picker-done" onClick={event => { restorePickerFocus(event.currentTarget); setOpen(false); }}>Done</button></div>
    </ExpandablePicker>
  </div>;
}
