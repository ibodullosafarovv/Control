import { language } from '../language';
import type { UserSettings } from '../types';

type TimeStyle = Pick<UserSettings, 'clock' | 'weekStart'>;
let chosen: TimeStyle = {};

/** Read once per render at the top of the app, so everything below it agrees. */
export function applyTimeStyle({ clock, weekStart }: TimeStyle) {
  chosen = { clock, weekStart };
}

/** 24 hours in Russian and AM/PM in English, unless Settings says otherwise. */
export const clockStyle = () => chosen.clock ?? (language === 'ru' ? '24' : '12');
export const weekStartDay = () => chosen.weekStart ?? 'monday';

/** How many days `date` comes after the first day of its week, 0 to 6. */
export function weekdayIndex(date: Date): number {
  return (date.getDay() + (weekStartDay() === 'sunday' ? 0 : 6)) % 7;
}

/** Midnight at the start of the first day of the week around `date`. */
export function startOfWeek(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - weekdayIndex(date));
}
