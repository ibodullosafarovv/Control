import { afterEach, expect, it, vi } from 'vitest';
import { formatDay } from '../src/desktop/services/formatDate';
import { formatTime12h } from '../src/desktop/services/calendarGrid';
import { getLanguage, setLanguage, subscribeLanguage, tr } from '../src/desktop/language';

afterEach(() => {
  setLanguage('en');
  vi.unstubAllGlobals();
});

it('switches display copy and calendar conventions together, preserving English defaults', () => {
  const setItem = vi.fn();
  vi.stubGlobal('window', { localStorage: { setItem }, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('document', { documentElement: { lang: 'en' } });
  const notify = vi.fn();
  const unsubscribe = subscribeLanguage(notify);
  expect(tr('Tasks')).toBe('Tasks');
  setLanguage('ru');
  expect(setItem).toHaveBeenCalledWith('control.language', 'ru');
  expect(getLanguage()).toBe('ru');
  expect(document.documentElement.lang).toBe('ru');
  expect(tr('Tasks')).toBe('Задачи');
  expect(formatDay('2026-01-02')).toContain('янв');
  expect(formatTime12h('13:00')).toBe('13:00');
  unsubscribe();
  setLanguage('en');
  expect(formatTime12h('13:00')).toBe('1 PM');
  expect(notify).toHaveBeenCalledTimes(1);
});
