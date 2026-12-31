import { afterEach, expect, it } from 'vitest';
import { setLanguage } from '../src/desktop/language';
import { formatTime12h } from '../src/desktop/services/calendarGrid';
import { applyTimeStyle, startOfWeek, weekdayIndex } from '../src/desktop/services/timeStyle';

afterEach(() => { applyTimeStyle({}); setLanguageQuietly('en'); });
const setLanguageQuietly = (language: 'en' | 'ru') => {
  globalThis.document ??= { documentElement: {} } as Document;
  setLanguage(language);
};

it('shows the clock of the language until one is chosen', () => {
  expect(formatTime12h('16:30')).toBe('4:30 PM');
  applyTimeStyle({ clock: '24' });
  expect(formatTime12h('16:30')).toBe('16:30');
  setLanguageQuietly('ru');
  applyTimeStyle({});
  expect(formatTime12h('16:30')).toBe('16:30');
  applyTimeStyle({ clock: '12' });
  expect(formatTime12h('16:30')).toBe('4:30 PM');
});

it('starts the week on Monday or Sunday, across a month and a clock change', () => {
  const sunday = new Date(2026, 2, 1, 15);
  expect(weekdayIndex(sunday)).toBe(6);
  expect(startOfWeek(sunday)).toEqual(new Date(2026, 1, 23));
  expect(startOfWeek(new Date(2026, 2, 29, 12))).toEqual(new Date(2026, 2, 23));
  applyTimeStyle({ weekStart: 'sunday' });
  expect(weekdayIndex(sunday)).toBe(0);
  expect(startOfWeek(sunday)).toEqual(new Date(2026, 2, 1));
});
