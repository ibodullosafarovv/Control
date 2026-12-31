import { locale, tr } from '../language';
import type { CSSProperties, Ref } from 'react';
import { isWeekend } from '../features/planner/days';
import { stripDateSuffix } from '../services/taskTitles';
import type { ScheduleBlock } from '../types';
import { Glide } from './Glide';
import type { BlockHandlers } from './PlannerBlock';
import { Turn } from './Turn';

const NAMES = 34;
const ROW = 26;
/** More than this scrolls inside its day. */
const MAX_ROWS = 3;

interface PlannerTopProps extends BlockHandlers {
  rowRef: Ref<HTMLDivElement>;
  days: readonly string[];
  /** Grows with time, so the row slides along with the hours below it. */
  at: number;
  today: string;
  wholeDay: (date: string) => ScheduleBlock[];
  colorOf: (block: ScheduleBlock) => string;
  isDone: (block: ScheduleBlock) => boolean;
  selected: string | null;
  heldId?: string;
  /** Something held over a day, shown as what it would become. */
  aimed?: { date: string; title: string; color: string };
  onOpenDay: (date: string) => void;
  onAdd: (date: string) => void;
}

/** The names of the days and what lasts the whole day, above the hours. */
export function PlannerTop({ rowRef, days, at, today, wholeDay, colorOf, isDone, selected, heldId, aimed, onOpenDay, onAdd, onOpen, onMenu, onGrab, onSelect }: PlannerTopProps) {
  const week = days.length > 1;
  const lists = days.map(wholeDay);
  const rows = Math.min(MAX_ROWS, Math.max(1, ...lists.map((list, index) => list.length + (aimed?.date === days[index] ? 1 : 0))));
  const long = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' });
  return (
    <div className="planner-top" style={{ height: (week ? NAMES : 0) + rows * ROW + 8 }}>
      <span className="planner-top-label">{tr("All day")}</span>
      <Turn key={week ? 'week' : 'day'} at={at} className="planner-frame">
        {week && <div className="planner-names" style={{ height: NAMES }}>
          {days.map(date => (
            <button key={date} type="button" data-today={date === today || undefined} data-past={date < today || undefined} aria-label={long(date)} onClick={() => onOpenDay(date)}>
              {new Date(`${date}T00:00:00`).toLocaleDateString(locale(), { weekday: 'short' })} <b>{Number(date.slice(8))}</b>
            </button>
          ))}
        </div>}
        <Glide rootRef={undefined} order={[lists.flat().map(block => block.id + block.date).join()]} scene={`${days[0]}-${days.length}`} className="planner-whole">
          {days.map((date, index) => (
            <div key={date} ref={index ? undefined : rowRef} data-whole={date} data-quiet={isWeekend(date) || date < today || undefined}>
              <button type="button" className="planner-whole-add" aria-label={`${tr("Add all-day item")}: ${long(date)}`} title={tr("Add all-day item")} onClick={() => onAdd(date)} />
              {lists[index].map(block => (
                <button
                  key={block.id} type="button" className="planner-whole-item" data-glide={block.id} data-block={block.id} title={stripDateSuffix(block.modeName)}
                  data-done={isDone(block) || undefined} data-held={heldId === block.id || undefined} data-selected={selected === block.id || undefined}
                  style={{ '--block': colorOf(block) } as CSSProperties}
                  onPointerDown={event => onGrab(event, block, 'move')} onClick={event => onOpen(block, event)}
                  onContextMenu={event => onMenu(block, event)} onFocus={() => onSelect(block.id)}
                >{stripDateSuffix(block.modeName)}</button>
              ))}
              {aimed?.date === date && <div className="planner-whole-item" data-calendar-ghost style={{ '--block': aimed.color } as CSSProperties}>{aimed.title}</div>}
            </div>
          ))}
        </Glide>
      </Turn>
    </div>
  );
}
