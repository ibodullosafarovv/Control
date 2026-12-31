import { language, tr } from '../language';
import { useEffect, useRef, useState } from 'react';
import { Clock3 } from 'lucide-react';
import { formatTime12h } from '../services/calendarGrid';
import { clockStyle } from '../services/timeStyle';
import './TimePicker.css';

const ROW = 36;
const pad = (value: number) => String(value).padStart(2, '0');

type ChangeEvent = { target: { value: string } };

function Wheel({ label, value, max, onChange, format = pad }: { label: string; value: number; max: number; onChange(value: number): void; format?(value: number): string }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; top: number; moved: boolean } | null>(null);
  const last = useRef(value);
  useEffect(() => {
    if (ref.current && Math.abs(ref.current.scrollTop - value * ROW) > ROW / 2) ref.current.scrollTop = value * ROW;
    last.current = value;
  }, [value]);
  const choose = (next: number) => {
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
    <div ref={ref} className="time-wheel" role="spinbutton" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-valuetext={format(value)}
      onScroll={e => choose(Math.round(e.currentTarget.scrollTop / ROW))}
      onKeyDown={e => {
        const next = e.key === 'ArrowUp' ? value - 1 : e.key === 'ArrowDown' ? value + 1 : e.key === 'PageUp' ? value - 5 : e.key === 'PageDown' ? value + 5 : e.key === 'Home' ? 0 : e.key === 'End' ? max : null;
        if (next !== null) { e.preventDefault(); choose(next); ref.current?.scrollTo({ top: Math.max(0, Math.min(max, next)) * ROW, behavior: 'instant' }); }
      }}
      onPointerDown={e => { if (e.pointerType === 'mouse') { drag.current = { y: e.clientY, top: e.currentTarget.scrollTop, moved: false }; e.currentTarget.setPointerCapture(e.pointerId); } }}
      onPointerMove={e => { if (drag.current) { const delta = e.clientY - drag.current.y; if (Math.abs(delta) > 3) drag.current.moved = true; e.currentTarget.scrollTop = drag.current.top - delta; } }}
      onPointerUp={e => { if (drag.current) { const moved = drag.current.moved; drag.current = null; const next = moved ? Math.round(e.currentTarget.scrollTop / ROW) : Math.round((e.currentTarget.scrollTop + e.clientY - e.currentTarget.getBoundingClientRect().top - ROW * 1.5) / ROW); choose(next); e.currentTarget.scrollTo({ top: Math.max(0, Math.min(max, next)) * ROW, behavior: 'smooth' }); } }}
      onPointerCancel={() => { drag.current = null; }}>
      {Array.from({ length: max + 1 }, (_, n) => {
        const distance = n - value;
        return <div key={n} className="time-wheel-row" aria-hidden="true" style={{ transform: `rotateX(${Math.max(-70, Math.min(70, -distance * 25))}deg) scale(${Math.max(0.75, 1 - Math.abs(distance) * 0.08)})`, opacity: Math.max(0.25, 1 - Math.abs(distance) * 0.3) }}>{format(n)}</div>;
      })}
    </div>
  </div>;
}

export function TimePicker({ value, onChange, label = tr("Time"), allowClear = false }: { value: string; onChange(event: ChangeEvent): void; label?: string; allowClear?: boolean; className?: string; style?: React.CSSProperties }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const [hour, minute] = /^\d{2}:\d{2}$/.test(value) ? value.split(':').map(Number) : [9, 0];
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const set = (h: number, m: number) => onChange({ target: { value: `${pad(h)}:${pad(m)}` } });
  return <div className="time-picker" ref={root} onKeyDown={e => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }}>
    <button type="button" className="time-picker-trigger" aria-label={`${label}: ${value ? formatTime12h(value) : tr("not set")}`} aria-expanded={open} onClick={() => setOpen(!open)}><Clock3 size={14} /><span>{value ? formatTime12h(value) : tr("Set time")}</span></button>
    {open && <div className="time-picker-popover" role="group" aria-label={label}>
      <div className="time-picker-head"><span>{label}</span><button type="button" onClick={() => setOpen(false)}>{tr("Done")}</button></div>
      <div className="time-picker-wheels"><Wheel label={`${label} hours`} value={hour} max={23} format={h => clockStyle() === '24' ? pad(h) : formatTime12h(`${pad(h)}:00`)} onChange={h => set(h, minute)} /><span className="time-picker-colon">:</span><Wheel label={`${label} minutes`} value={minute} max={59} onChange={m => set(hour, m)} /></div>
      {allowClear && value && <button type="button" className="time-picker-clear" onClick={() => { onChange({ target: { value: '' } }); setOpen(false); }}>{tr("Clear time")}</button>}
    </div>}
  </div>;
}

export function GoalPicker({ value, onChange, inline = false }: { value: number; onChange(value: number): void; inline?: boolean }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(String(value));
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { setDraft(String(value)); }, [value]);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  const format = (minutes: number) => language === 'ru' ? `${minutes} мин` : `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}h ` : ''}${minutes % 60 ? `${minutes % 60}m` : ''}`.trim();
  if (inline) return <span>
    <input className="goal-picker-input" type="text" inputMode="numeric" aria-label={tr("Daily goal in minutes")} value={draft}
      onChange={e => setDraft(e.target.value.replace(/[^0-9]/g, ''))}
      onBlur={e => {
        const next = Number(e.currentTarget.value);
        if (e.currentTarget.value && next > 0) {
          const bounded = Math.min(720, next);
          onChange(bounded);
          setDraft(String(bounded));
        } else setDraft(String(value));
      }}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setDraft(String(value)); e.currentTarget.value = String(value); e.currentTarget.blur(); } }} /> {language === 'ru' ? 'мин' : 'min'}
  </span>;
  return <div className={`time-picker goal-picker${inline ? ' goal-picker-inline' : ''}`} ref={root} onKeyDown={e => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }}>
    <button type="button" className="time-picker-trigger" aria-expanded={open} aria-label={`${tr("Daily goal")}: ${format(value)}`} onClick={() => setOpen(!open)}>{inline ? <strong>{value} {language === 'ru' ? 'мин' : 'min'}</strong> : <><Clock3 size={14}/><span>{tr("Daily goal")}</span><strong>{format(value)}</strong></>}</button>
    {open && <div className="time-picker-popover" role="group" aria-label={tr("Daily goal")}>
      <div className="time-picker-head"><span>{tr("Daily goal")}</span><button type="button" onClick={() => setOpen(false)}>{tr("Done")}</button></div>
      <div className="goal-picker-presets">{[30, 60, 120, 180, 240].map(n => <button type="button" key={n} className={n === value ? 'selected' : ''} onClick={() => { if (n !== value) { onChange(n); window.controlAPI?.timePickerHaptic?.(); } }}>{format(n)}</button>)}</div>
      <div className="goal-picker-caption">{tr("Adjust in 15 minute steps")}</div>
      <div className="time-picker-wheels"><Wheel label={tr("Daily goal, 15 minute increments")} value={Math.max(0, Math.min(47, Math.round(value / 15) - 1))} max={47} format={n => format((n + 1) * 15)} onChange={n => onChange((n + 1) * 15)} /></div>
    </div>}
  </div>;
}
