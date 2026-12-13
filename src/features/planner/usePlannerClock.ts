import { useEffect, useState } from 'react';
import { toLocalDateStr } from '../../services/calendarGrid';

function readPlannerClock() {
  const now = new Date();
  return { date: toLocalDateStr(now), minutes: now.getHours() * 60 + now.getMinutes() };
}

export function watchPlannerClock(onChange: (clock: ReturnType<typeof readPlannerClock>) => void) {
  let previous: ReturnType<typeof readPlannerClock> | undefined;
  const refresh = () => {
    const clock = readPlannerClock();
    if (clock.date === previous?.date && clock.minutes === previous.minutes) return;
    previous = clock;
    onChange(clock);
  };

  // Sample the wall clock to catch local minute boundaries and clock changes.
  // A sample within the same local minute leaves the Planner alone.
  const timer = setInterval(refresh, 1000);
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);
  const unsubscribeResume = window.controlAPI?.onSystemResume?.(refresh);
  refresh();

  return () => {
    clearInterval(timer);
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', refresh);
    unsubscribeResume?.();
  };
}

export function usePlannerClock() {
  const [clock, setClock] = useState(readPlannerClock);
  useEffect(() => watchPlannerClock(setClock), []);
  return clock;
}
