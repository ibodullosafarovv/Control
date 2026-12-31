import { locale, language, tr } from '../language';
import { useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { addDays, differenceInCalendarDays, startOfDay, subYears } from 'date-fns';
import { localDayKey } from '../services/progress';
import { weekdayIndex } from '../services/timeStyle';

const arrowOffsets: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
const SUNDAY = new Date(2023, 0, 1);

interface FocusHeatmapProps {
  byDay: ReadonlyMap<string, number>;
  goalMinutes: number;
}

export function FocusHeatmap({ byDay, goalMinutes }: FocusHeatmapProps) {
  const monthLabel = new Intl.DateTimeFormat(locale(), { month: 'short' });
  const dayLabel = new Intl.DateTimeFormat(locale(), { dateStyle: 'full' });
  const [year, setYear] = useState('recent');
  const [selected, setSelected] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const today = startOfDay(new Date());
  const currentYear = today.getFullYear();

  const pastYears = [...new Set([...byDay.keys()].map(key => Number(key.slice(0, 4))))]
    .filter(value => value < currentYear)
    .sort((a, b) => b - a);
  const displayedYear = pastYears.includes(Number(year)) ? Number(year) : null;
  const start = displayedYear ? new Date(displayedYear, 0, 1) : addDays(subYears(today, 1), 1);
  const end = displayedYear ? new Date(displayedYear, 11, 31) : today;
  const firstWeekOffset = weekdayIndex(start);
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
          <h2 id="focus-heatmap-heading" className="control-section-title">{tr("Focus heatmap")}</h2>
          <p className="focus-heatmap-secondary mt-1 text-xs">
            {language === 'ru' ? `Активных дней: ${activeDays} · ${total} мин` : <>{activeDays} active {activeDays === 1 ? 'day' : 'days'} · {total < 60 ? `${total} min` : `${Math.round(total / 6) / 10} hours`}</>}
          </p>
        </div>
        {pastYears.length > 0 ? (
          <select
            className="focus-heatmap-range"
            aria-label={tr("Focus heatmap range")}
            value={displayedYear ?? 'recent'}
            onChange={event => {
              setYear(event.target.value);
              setSelected(null);
              if (gridRef.current?.parentElement) gridRef.current.parentElement.scrollLeft = 0;
            }}
          >
            <option value="recent">{tr("Last 12 months")}</option>
            {pastYears.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        ) : <span className="focus-heatmap-secondary text-xs">{tr("Last 12 months")}</span>}
      </div>

      <div className="focus-heatmap-scroll">
        <div
          ref={gridRef}
          className="focus-heatmap-grid"
          role="group"
          aria-label={tr("Daily focus minutes. Use the arrow keys to move between days.")}
          style={{ '--heatmap-weeks': weeks } as CSSProperties}
        >
          {([[1, tr("Mon")], [3, tr("Wed")], [5, tr("Fri")]] as const).map(([weekday, label]) => (
            <span key={label} className="focus-heatmap-weekday" style={{ gridRow: (weekday + weekdayIndex(SUNDAY)) % 7 + 2 }} aria-hidden="true">{label}</span>
          ))}
          {days.map(({ date, key }, index) => {
            if (date.getDate() !== 1 && (index !== 0 || date.getDate() > 21)) return null;
            return <span key={key} className="focus-heatmap-month" style={{ gridColumn: 2 + Math.floor((firstWeekOffset + index) / 7) }} aria-hidden="true">{monthLabel.format(date)}</span>;
          })}
          {days.map(({ date, key, minutes }, index) => {
            const offset = firstWeekOffset + index;
            const label = `${dayLabel.format(date)} · ${minutes} ${tr("focus minutes")}`;
            const level = Math.min(4, Math.ceil(minutes / Math.max(1, goalMinutes) * 4));
            const isSelected = detail.key === key;
            return (
              <button
                key={key}
                type="button"
                className="focus-heatmap-day"
                data-day={key}
                data-level={level}
                style={{ gridArea: `${2 + offset % 7} / ${2 + Math.floor(offset / 7)}` }}
                title={label}
                aria-label={label}
                aria-pressed={isSelected}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setSelected(key)}
                onKeyDown={event => moveWithinGrid(event, index)}
              />
            );
          })}
        </div>
      </div>

      <div className="focus-heatmap-secondary flex flex-wrap justify-between gap-3 text-xs">
        <p aria-live="polite">{dayLabel.format(detail.date)} · {detail.minutes} {tr("focus minutes")}</p>
        <div className="flex items-center gap-1.5" aria-label={`Intensity from no focus time to daily goal of ${goalMinutes} minutes`}>
          {tr("Less")}
          {[0, 1, 2, 3, 4].map(level => <span key={level} className="focus-heatmap-swatch" data-level={level} aria-hidden="true" />)}
          {tr("Goal (")}{goalMinutes}{tr("m)")}
        </div>
      </div>
    </section>
  );
}
