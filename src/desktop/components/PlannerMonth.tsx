import { locale, tr } from '../language';
import { useEffect, useEffectEvent, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, weekdayIndex } from '../features/planner/days';
import { useModalFocus } from '../hooks/useModalFocus';
import { formatTime12h, toLocalDateStr } from '../services/calendarGrid';
import { blockMirrorsTask } from '../services/scheduleBlockKind';
import { stripDateSuffix } from '../services/taskTitles';
import type { DayPlan, ScheduleBlock } from '../types';

interface PlannerMonthProps {
  /** The day the calendar shows. */
  shown: string;
  today: string;
  plans: Record<string, DayPlan>;
  isDone: (block: ScheduleBlock) => boolean;
  onPick: (date: string) => void;
  onClose: () => void;
}

/** A small month to jump to any day, and today's tasks under it. */
export function PlannerMonth({ shown, today, plans, isDone, onPick, onClose }: PlannerMonthProps) {
  const ref = useModalFocus(true);
  const [month, setMonth] = useState(`${shown.slice(0, 7)}-01`);
  const first = new Date(`${month}T00:00:00`);
  const turn = (by: number) => setMonth(toLocalDateStr(new Date(first.getFullYear(), first.getMonth() + by, 1)));
  // Always six weeks, so nothing below moves between a short month and a long one.
  const start = addDays(month, -weekdayIndex(month));
  const days = Array.from({ length: 42 }, (_, index) => addDays(start, index));
  const tasks = (plans[today]?.blocks ?? []).filter(blockMirrorsTask).sort((a, b) => a.startTime.localeCompare(b.startTime));

  const press = useEffectEvent((event: PointerEvent) => {
    const target = event.target as Element;
    if (!ref.current?.contains(target) && !target.closest?.('#planner-tools-button')) onClose();
  });
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => press(event);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, []);

  return (
    <div ref={ref} id="planner-tools" role="dialog" aria-label={tr("Planner tools")} tabIndex={-1} className="planner-month"
      onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') onClose(); }}>
      <header>
        <b>{first.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })}</b>
        <button type="button" className="control-icon-button" aria-label={tr("Previous month")} onClick={() => turn(-1)}><ChevronLeft size={15} aria-hidden="true" /></button>
        <button type="button" className="control-icon-button" aria-label={tr("Next month")} onClick={() => turn(1)}><ChevronRight size={15} aria-hidden="true" /></button>
      </header>
      <div className="planner-month-days">
        {days.slice(0, 7).map(date => <span key={date} aria-hidden="true">{new Date(`${date}T00:00:00`).toLocaleDateString(locale(), { weekday: 'narrow' })}</span>)}
        {days.map(date => date.slice(0, 7) !== month.slice(0, 7) ? <i key={date} /> : (
          <button key={date} type="button" data-today={date === today || undefined} aria-current={date === shown ? 'date' : undefined} data-planned={!!plans[date]?.blocks.length || undefined}
            data-dialog-initial-focus={date === shown || undefined} aria-label={new Date(`${date}T00:00:00`).toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' })}
            onClick={() => { onPick(date); onClose(); }}>{Number(date.slice(8))}</button>
        ))}
      </div>
      {tasks.length > 0 && <section>
        <h2>{tr("Today’s schedule")}</h2>
        <ul>
          {tasks.map(block => <li key={block.id} data-done={isDone(block) || undefined}>
            <span>{stripDateSuffix(block.modeName)}</span><small>{block.allDay ? tr("All day") : formatTime12h(block.startTime)}</small>
          </li>)}
        </ul>
      </section>}
    </div>
  );
}
