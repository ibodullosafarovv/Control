import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ControlSession, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { localDayKey, minutesByLocalDay } from '../services/progress';

const monthStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
const sameMonth = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();

export function FocusHeatmap({ sessions, theme, goalMinutes }: { sessions: ControlSession[]; theme: ThemeId; goalMinutes: number }) {
  const colors = THEMES[theme];
  const today = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }, []);
  const [month, setMonth] = useState(() => monthStart(today));
  const [selected, setSelected] = useState<string | null>(null);
  const byDay = minutesByLocalDay(sessions.filter(s => s.countTowardStats && ['completed', 'cancelled'].includes(s.status)));
  const first = monthStart(month);
  const gridStart = new Date(first); gridStart.setDate(1 - first.getDay());
  const days = Array.from({ length: 42 }, (_, i) => { const d = new Date(gridStart); d.setDate(gridStart.getDate() + i); return d; });
  const monthDays = days.filter(d => sameMonth(d, month));
  const total = monthDays.reduce((sum, d) => sum + (byDay.get(localDayKey(d)) || 0), 0);
  const activeDays = monthDays.filter(d => (byDay.get(localDayKey(d)) || 0) > 0).length;
  const level = (minutes: number) => minutes <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil(minutes / Math.max(1, goalMinutes) * 4)));
  const fill = (n: number) => n ? `color-mix(in srgb, ${colors.accent} ${20 + n * 20}%, ${colors.bgCard})` : colors.bgSecondary;
  const detail = selected || (sameMonth(today, month) ? localDayKey(today) : null);
  const previousMonth = () => setMonth(current => new Date(current.getFullYear(), current.getMonth() - 1, 1));
  const nextMonth = () => setMonth(current => new Date(current.getFullYear(), current.getMonth() + 1, 1));
  const isCurrentMonth = sameMonth(month, today);
  return <section className="quiet-card space-y-4" aria-label="Monthly focus heatmap">
    <div className="flex items-start justify-between gap-4 flex-wrap"><div><h2 className="text-lg font-semibold">Focus heatmap</h2><p className="text-sm" style={{ color: colors.textSecondary }}>{activeDays} active days · {total < 60 ? `${total} min` : `${Math.round(total / 60 * 10) / 10} hours`} this month</p></div><div className="flex items-center gap-1 ui-radius-control border p-1" style={{ borderColor: colors.border }}><button className="heatmap-month-button" onClick={previousMonth} aria-label="Previous month"><ChevronLeft size={16} /></button><span className="min-w-32 text-center text-sm font-semibold">{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span><button className="heatmap-month-button" onClick={nextMonth} disabled={isCurrentMonth} aria-label="Next month"><ChevronRight size={16} /></button></div></div>
    <div className="monthly-heatmap" style={{ color: colors.textSecondary }}><div className="monthly-heatmap-labels">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => <span key={day}>{day}</span>)}</div><div className="monthly-heatmap-grid">{days.map(date => { const key = localDayKey(date); const minutes = byDay.get(key) || 0; const outside = !sameMonth(date, month); const future = date > today; const selectedDay = detail === key; return <button key={key} disabled={outside || future} onClick={() => setSelected(key)} aria-label={`${date.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}: ${minutes} focus minutes`} className={`heatmap-day ${outside ? 'is-outside' : ''}`} style={{ background: outside || future ? 'transparent' : fill(level(minutes)), color: outside ? colors.textMuted : selectedDay ? colors.textPrimary : colors.textSecondary, fontWeight: selectedDay ? 700 : undefined, textDecoration: selectedDay ? 'underline' : undefined }}><span>{date.getDate()}</span></button>; })}</div></div>
    <div className="flex justify-between gap-3 text-xs flex-wrap" style={{ color: colors.textSecondary }}><p aria-live="polite">{detail ? `${detail} · ${byDay.get(detail) || 0} focus minutes` : 'Choose a day to inspect it.'}</p><div className="flex items-center gap-1.5">Less{[0, 1, 2, 3, 4].map(n => <span key={n} className="w-3 h-3 ui-radius-control" style={{ background: fill(n) }} />)}Goal ({goalMinutes}m)</div></div>
  </section>;
}
