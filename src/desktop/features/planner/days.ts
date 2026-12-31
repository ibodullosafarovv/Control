import { language, locale } from '../../language';
import { toLocalDateStr } from '../../services/calendarGrid';
import { weekStartDay } from '../../services/timeStyle';

export function addDays(date: string, days: number): string {
  const next = new Date(`${date}T00:00:00`);
  next.setDate(next.getDate() + days);
  return toLocalDateStr(next);
}

/** The first weekday from Settings, counted like Date.getDay. */
const firstWeekday = () => weekStartDay() === 'sunday' ? 0 : 1;

/** How far a day is into its week. */
export function weekdayIndex(date: string, first = firstWeekday()): number {
  return (new Date(`${date}T00:00:00`).getDay() - first + 7) % 7;
}

/** The seven days of the week around a day. */
export function weekOf(date: string, first = firstWeekday()): string[] {
  const start = addDays(date, -weekdayIndex(date, first));
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

export function isWeekend(date: string): boolean {
  return [0, 6].includes(new Date(`${date}T00:00:00`).getDay());
}

/** "Thu, Dec 31" for one day, "Dec 28 to Jan 3" for several. The year appears once it is another one. */
export function daysTitle(days: readonly string[], today: string): string {
  const [first, last] = [days[0], days[days.length - 1]].map(date => new Date(`${date}T00:00:00`));
  const year = first.getFullYear() === Number(today.slice(0, 4)) ? {} : { year: 'numeric' as const };
  if (days.length === 1) return first.toLocaleDateString(locale(), { weekday: 'short', month: 'short', day: 'numeric', ...year });
  const to = language === 'ru' ? ' – ' : ' to ';
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric', ...options });
  if (first.getMonth() === last.getMonth()) return format(year).formatRange(first, last).replace(/\s*–\s*/, to);
  return `${format({}).format(first)}${to}${format(year).format(last)}`;
}
