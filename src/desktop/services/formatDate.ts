import { locale, tr } from '../language';
import { formatTime12h } from './calendarGrid';

/** One date style for the whole app: "Tue, Dec 29", with the year only when it is not this year. */
export function formatDay(value: string | Date, now = new Date()): string {
  const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(locale(), {
    weekday: 'short', month: 'short', day: 'numeric',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

export function formatClock(value: string | number | Date): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : formatTime12h(`${date.getHours()}:${date.getMinutes()}`);
}

/** "Tue, Dec 29, 5:11 PM" */
export function formatDayTime(value: string | number | Date): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : `${formatDay(date)}, ${formatClock(date)}`;
}

/** "Today", "Tomorrow", "Yesterday", otherwise the date. */
export function nearDay(day: string, now = new Date()): string {
  const offset = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
  return offset === 0 ? tr("Today") : offset === 1 ? tr("Tomorrow") : offset === -1 ? tr("Yesterday") : formatDay(day, now);
}
