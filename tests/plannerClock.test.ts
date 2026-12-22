import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchPlannerClock } from '../src/desktop/features/planner/usePlannerClock';
import { minutesToY } from '../src/desktop/services/calendarGrid';

function startClock(time: string) {
  vi.setSystemTime(new Date(time));
  const onChange = vi.fn();
  const stop = watchPlannerClock(onChange);
  return { onChange, stop };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('TZ', 'Asia/Tashkent');
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Planner clock', () => {
  it('tracks the local minute boundary and puts 09:30 halfway between hour lines at any zoom', () => {
    const { onChange } = startClock('2026-12-13T04:29:57Z');
    expect(onChange).toHaveBeenLastCalledWith({ date: '2026-12-13', minutes: 569 });
    vi.advanceTimersByTime(2000);
    expect(onChange).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(onChange).toHaveBeenLastCalledWith({ date: '2026-12-13', minutes: 570 });

    const [{ minutes }] = onChange.mock.lastCall!;
    for (const hourHeight of [36, 68, 220]) {
      expect(minutesToY(minutes, 0, hourHeight)).toBe(9.5 * hourHeight);
    }
  });

  it('resamples the local date and time when the timezone changes across midnight', () => {
    const { onChange } = startClock('2026-12-13T19:30:00Z');
    expect(onChange).toHaveBeenLastCalledWith({ date: '2026-12-14', minutes: 30 });
    vi.stubEnv('TZ', 'America/Los_Angeles');
    vi.advanceTimersByTime(1000);
    expect(onChange).toHaveBeenLastCalledWith({ date: '2026-12-13', minutes: 690 });
  });

  it.each([
    ['2026-03-08T09:59:59Z', 119, 180],
    ['2026-11-01T08:59:59Z', 119, 60],
  ])('uses wall-clock minutes through a daylight-saving transition at %s', (time, before, after) => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    const { onChange } = startClock(time);
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ minutes: before }));
    vi.advanceTimersByTime(1000);
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ minutes: after }));
  });

  it('resyncs immediately after sleep across midnight and removes its resume listener on cleanup', () => {
    const resumeEvents = new EventTarget();
    Object.assign(window, {
      controlAPI: {
        onSystemResume: (refresh: () => void) => {
          resumeEvents.addEventListener('resume', refresh);
          return () => resumeEvents.removeEventListener('resume', refresh);
        },
      },
    });
    const { onChange, stop } = startClock('2026-12-12T18:59:00Z');
    expect(onChange).toHaveBeenLastCalledWith({ date: '2026-12-12', minutes: 1439 });
    // Move the wall clock forward without allowing any timer callbacks during sleep.
    vi.setSystemTime(new Date('2026-12-13T03:12:00Z'));
    expect(onChange).toHaveBeenCalledTimes(1);
    resumeEvents.dispatchEvent(new Event('resume'));
    expect(onChange).toHaveBeenLastCalledWith({ date: '2026-12-13', minutes: 492 });

    stop();
    vi.setSystemTime(new Date('2026-12-13T04:00:00Z'));
    resumeEvents.dispatchEvent(new Event('resume'));
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(1000);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('resyncs on focus and visibility changes even when the local clock goes backward', () => {
    const { onChange } = startClock('2026-12-13T09:15:00Z');
    vi.setSystemTime(new Date('2026-12-13T06:10:00Z'));
    window.dispatchEvent(new Event('focus'));
    expect(onChange).toHaveBeenLastCalledWith({ date: '2026-12-13', minutes: 670 });

    vi.setSystemTime(new Date('2026-12-13T10:25:00Z'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onChange).toHaveBeenLastCalledWith({ date: '2026-12-13', minutes: 925 });
  });
});
