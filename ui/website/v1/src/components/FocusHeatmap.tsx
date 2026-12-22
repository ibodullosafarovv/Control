import { useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { addDays, differenceInCalendarDays, startOfDay, subYears } from 'date-fns';
import type { ControlSession } from '../types';
import { localDayKey, minutesByLocalDay } from '../services/progress';

const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'short' });
const dayLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
const arrowOffsets: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };

interface FocusHeatmapProps {
  sessions: ControlSession[];
  storySecret?: boolean;
  goalMinutes: number;
}

export function FocusHeatmap({ sessions, goalMinutes, storySecret }: FocusHeatmapProps) {
  const [year, setYear] = useState('recent');
  const [selected, setSelected] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const today = startOfDay(new Date());
  const currentYear = today.getFullYear();

  const byDay = useMemo(() => minutesByLocalDay(sessions.filter(
    session => session.countTowardStats && (session.status === 'completed' || session.status === 'cancelled'),
  )), [sessions]);

  const pastYears = [...new Set([...byDay.keys()].map(key => Number(key.slice(0, 4))))]
    .filter(value => value < currentYear)
    .sort((a, b) => b - a);
  const displayedYear = pastYears.includes(Number(year)) ? Number(year) : null;
  const start = displayedYear ? new Date(displayedYear, 0, 1) : addDays(subYears(today, 1), 1);
  const end = displayedYear ? new Date(displayedYear, 11, 31) : today;
  const firstWeekOffset = start.getDay();
  const dayCount = differenceInCalendarDays(end, start) + 1;
  const weeks = Math.ceil((firstWeekOffset + dayCount) / 7);
  const days = Array.from({ length: dayCount }, (_, index) => {
    const date = addDays(start, index);
    const key = localDayKey(date);
    return { date, key, minutes: byDay.get(key) ?? 0 };
  });
  const activeDays = days.filter(day => day.minutes > 0).length;
  const total = days.reduce((sum, day) => sum + day.minutes, 0);
  const detail = days.find(day => day.key === selected) ?? days[days.length - 1];

  const moveWithinGrid = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const offset = arrowOffsets[event.key];
    if (!offset) return;
    event.preventDefault();
    const next = days[index + offset];
    if (!next) return;
    setSelected(next.key);
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${next.key}"]`)?.focus();
  };

  return (
    <section className="focus-heatmap" aria-labelledby="focus-heatmap-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="focus-heatmap-heading" className="control-section-title">Focus heatmap</h2>
          <p className="focus-heatmap-secondary mt-1 text-xs">
            {activeDays} active {activeDays === 1 ? 'day' : 'days'} · {total < 60 ? `${total} min` : `${Math.round(total / 6) / 10} hours`}
          </p>
        </div>
        {pastYears.length > 0 ? (
          <select
            className="focus-heatmap-range"
            aria-label="Focus heatmap range"
            value={displayedYear ?? 'recent'}
            onChange={event => {
              setYear(event.target.value);
              setSelected(null);
              if (gridRef.current?.parentElement) gridRef.current.parentElement.scrollLeft = 0;
            }}
          >
            <option value="recent">Last 12 months</option>
            {pastYears.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        ) : <span className="focus-heatmap-secondary text-xs">Last 12 months</span>}
      </div>

      <div className="focus-heatmap-scroll">
        <div
          ref={gridRef}
          className="focus-heatmap-grid"
          role="group"
          aria-label="Daily focus minutes. Use the arrow keys to move between days."
          style={{ '--heatmap-weeks': weeks } as CSSProperties}
        >
          {[[1, 'Mon'], [3, 'Wed'], [5, 'Fri']].map(([row, label]) => (
            <span key={label} className="focus-heatmap-weekday" style={{ gridRow: Number(row) + 2 }} aria-hidden="true">{label}</span>
          ))}
          {days.map(({ date, key }, index) => {
            if (date.getDate() !== 1 && (index !== 0 || date.getDate() > 21)) return null;
            return <span key={key} className="focus-heatmap-month" style={{ gridColumn: `${2 + Math.min(weeks - 1, Math.floor((firstWeekOffset + index) / 7))} / span ${Math.min(4, weeks - Math.floor((firstWeekOffset + index) / 7))}` , justifySelf: weeks - Math.floor((firstWeekOffset + index) / 7) < 4 ? 'end' : 'start' }} aria-hidden="true">{monthLabel.format(date)}</span>;
          })}
          {days.map(({ date, key, minutes }, index) => {
            const offset = firstWeekOffset + index;
            const label = `${dayLabel.format(date)} · ${minutes} focus minutes`;
            const level = Math.min(4, Math.ceil(minutes / Math.max(1, goalMinutes) * 4));
            const isSelected = detail.key === key;
            return (
              <button
                key={key}
                type="button"
                className="focus-heatmap-day"
                data-day={key}
                data-level={level}
                data-story-secret={storySecret && key===localDayKey(today) && minutes>0 ? "true" : undefined}
                style={{ gridArea: `${2 + offset % 7} / ${2 + Math.floor(offset / 7)}` }}
                title={label}
                aria-label={label}
                aria-pressed={isSelected}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => {setSelected(key);if(storySecret && key===localDayKey(today) && minutes>0)document.dispatchEvent(new CustomEvent("control:secret"));}}
                onKeyDown={event => moveWithinGrid(event, index)}
              />
            );
          })}
        </div>
      </div>

      <div className="focus-heatmap-secondary flex flex-wrap justify-between gap-3 text-xs">
        <p aria-live="polite">{dayLabel.format(detail.date)} · {detail.minutes} focus minutes</p>
        <div className="flex items-center gap-1.5" aria-label={`Intensity from no focus time to daily goal of ${goalMinutes} minutes`}>
          Less
          {[0, 1, 2, 3, 4].map(level => <span key={level} className="focus-heatmap-swatch" data-level={level} aria-hidden="true" />)}
          Goal ({goalMinutes}m)
        </div>
      </div>
    </section>
  );
}
