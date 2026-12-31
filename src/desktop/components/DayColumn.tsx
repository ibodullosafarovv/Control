import { tr } from '../language';
import { useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { dropTask, blockSpan } from '../features/planner/placeTask';
import { taskForPlannerBlock } from '../features/planner/savePlan';
import { useCalendarDrag } from '../features/planner/useCalendarDrag';
import { useCalendarViewport } from '../features/planner/useCalendarViewport';
import { usePlannerBlocks, type PlannerSaveOptions } from '../features/planner/usePlannerBlocks';
import { usePlannerClock } from '../features/planner/usePlannerClock';
import { formatTime12h, layoutTimedBlocks, minutesToHHMM, minutesToY, snapDropMinutes } from '../services/calendarGrid';
import { blockMirrorsTask } from '../services/scheduleBlockKind';
import { stripDateSuffix } from '../services/taskTitles';
import type { DayPlan, ModeFolder, ScheduleBlock, StudyMode, TaskItem } from '../types';
import { BlockCard } from './BlockCard';
import type { CardAnchor } from './Card';
import { Glide, type Landing } from './Glide';
import './DayColumn.css';

export interface DayColumnHandle {
  /** Preview a carried task under the pointer. False when it is somewhere else. */
  aim: (task: TaskItem, x: number, y: number) => boolean;
  /** Save what the preview shows. */
  drop: (task: TaskItem) => void;
  clear: () => void;
}

interface DayColumnProps {
  ref?: Ref<DayColumnHandle>;
  tasks: TaskItem[];
  modes: StudyMode[];
  plans: Record<string, DayPlan>;
  onSavePlan: (date: string, plan: DayPlan, options?: PlannerSaveOptions) => void;
  modeFolders?: ModeFolder[];
  onOpenTask: (task: TaskItem, anchor: CardAnchor) => void;
}

const GAP = 2;
const MIN_HEIGHT = 22;
/** A carried task hangs a little below the pointer, so its start time stays visible. */
const HOLD = 8;
const noDays: { dateStr: string }[] = [];
const noBlocks: ScheduleBlock[] = [];

export function DayColumn({ ref, tasks, modes, modeFolders, plans, onSavePlan, onOpenTask }: DayColumnProps) {
  const { date: today, minutes: now } = usePlannerClock();
  const { persistBlocksForDate } = usePlannerBlocks({ plans, selectedDate: today, onSavePlan });
  const blocks = plans[today]?.blocks ?? noBlocks;
  const { gridScrollRef, hourHeight, hourHeightRef } = useCalendarViewport('day');
  const landing = useRef<Landing>(new Map());
  const [card, setCard] = useState<{ block: ScheduleBlock; anchor: CardAnchor } | null>(null);
  const [aimed, setAimed] = useState<{ blocks: ScheduleBlock[]; moved?: ScheduleBlock } | null>(null);
  const aimedRef = useRef(aimed);

  const { dragPreview, dayEventsRef, minutesFromClientY, isClickSuppressed, startCardDrag, moveBlock } = useCalendarDrag({
    calendarView: 'day', weekDaysInfo: noDays, hourHeightRef, selectedDate: today, plans, blocks, persistBlocksForDate,
    scrollRef: gridScrollRef, landing,
    // Only a task still exists once its block is gone, so only its blocks can be taken off by hand.
    isAway: (block, x) => !!block.taskId && blockMirrorsTask(block) && block.status !== 'completed' &&
      x < (gridScrollRef.current?.getBoundingClientRect().left ?? 0) - 12,
    onTakeOff: block => persistBlocksForDate(today, blocks.filter(item => item.id !== block.id), { deletedTaskBlock: block }),
  });

  const show = (next: typeof aimed) => {
    const key = (value: typeof aimed) => value?.blocks.map(block => block.startTime).join() ?? '';
    if (key(next) === key(aimedRef.current) && !next === !aimedRef.current) return;
    aimedRef.current = next;
    setAimed(next);
  };
  useImperativeHandle(ref, () => ({
    aim: (task, x, y) => {
      const box = gridScrollRef.current?.getBoundingClientRect();
      const minutes = minutesFromClientY(y);
      if (!box?.width || minutes === null || x < box.left || x > box.right || y < box.top || y > box.bottom) { show(null); return false; }
      const next = dropTask(task, today, snapDropMinutes(minutes - HOLD), plans, modes);
      show(next.blocks.length ? next : null);
      return next.blocks.length > 0;
    },
    drop: task => {
      const placed = aimedRef.current;
      show(null);
      if (!placed) return;
      // The preview became the block, so the block starts where the preview is.
      const ghosts = dayEventsRef.current?.querySelectorAll('[data-calendar-ghost]');
      placed.blocks.forEach((block, index) => { if (ghosts?.[index]) landing.current.set(block.id, ghosts[index].getBoundingClientRect()); });
      if (placed.moved) {
        const { start, end } = blockSpan(placed.blocks[0]);
        moveBlock(placed.moved, today, start, end, false);
      } else {
        persistBlocksForDate(today, [...blocks, ...placed.blocks], { expectedTask: task, placingCycles: true });
      }
    },
    clear: () => show(null),
  }));

  const { timed, layout, horizons } = useMemo(() => layoutTimedBlocks(blocks), [blocks]);
  const allDay = blocks.filter(block => block.allDay);
  const finished = useMemo(() => new Map(tasks.map(task => [task.id, task])), [tasks]);
  const colorOf = (block: ScheduleBlock) => block.modeColor || modes.find(mode => mode.id === block.modeId)?.color || 'var(--control-accent)';
  const isDone = (block: ScheduleBlock) => {
    const task = block.taskId ? finished.get(block.taskId) : undefined;
    return block.status === 'completed' || !!task?.completed || (block.cycleIndex != null && (task?.cyclesCompleted ?? 0) >= block.cycleIndex);
  };
  const open = (block: ScheduleBlock, event: MouseEvent) => {
    if (event.detail && isClickSuppressed()) return;
    const task = taskForPlannerBlock(tasks, block);
    const anchor = { selector: `.day-column [data-block="${CSS.escape(block.id)}"]`, x: event.detail ? event.clientX : undefined };
    if (task && !task.completed) onOpenTask(task, anchor); else setCard({ block, anchor });
  };
  const held = dragPreview && dragPreview.mode !== 'create' ? dragPreview : null;
  const heldBlock = held && blocks.find(block => block.id === held.blockId);
  const ghosts = aimed?.blocks ?? (held && heldBlock && !held.away
    ? [{ ...heldBlock, startTime: minutesToHHMM(held.start), endTime: minutesToHHMM(held.end) }] : []);
  const heldId = aimed?.moved?.id ?? (held?.altCopy ? undefined : held?.blockId);

  return (
    <aside className="day-column" aria-label={tr("Today’s plan")}>
      <h2 className="control-section-title">{tr("Today")}</h2>
      {allDay.length > 0 && <ul className="day-column-all-day" aria-label={tr("All day")}>
        {allDay.map(block => <li key={block.id}>
          <button type="button" data-block={block.id} style={{ '--block': colorOf(block) } as CSSProperties} onClick={event => open(block, event)}>{stripDateSuffix(block.modeName)}</button>
        </li>)}
      </ul>}
      <div ref={gridScrollRef} className="day-column-scroll" data-drag-scroll>
        <div className="day-column-hours" style={{ height: 24 * hourHeight, '--hour': `${hourHeight}px` } as CSSProperties}>
          {Array.from({ length: 23 }, (_, index) => (
            <span key={index} aria-hidden="true" data-near={Math.abs(now - (index + 1) * 60) < 14 || undefined} style={{ top: (index + 1) * hourHeight }}>
              {formatTime12h(minutesToHHMM((index + 1) * 60))}
            </span>
          ))}
          <Glide rootRef={dayEventsRef} className="day-column-blocks" order={[blocks, !!held]} scene={`${today}-${hourHeight}`} landing={landing}>
            {timed.map(block => {
              const { start, end } = blockSpan(block);
              const { left, width } = layout[block.id] ?? { left: 0, width: 1 };
              const room = ((horizons.get(block.id) ?? 1440) - start) / 60 * hourHeight - GAP;
              const height = Math.max(4, Math.min(Math.max(MIN_HEIGHT, (end - start) / 60 * hourHeight - GAP), room));
              const title = stripDateSuffix(block.modeName);
              return (
                <button
                  key={block.id} type="button" data-glide={block.id} data-block={block.id} data-glide-width title={title}
                  className="day-column-block" data-held={heldId === block.id || undefined} data-done={isDone(block) || undefined}
                  data-small={height < 40 || undefined}
                  aria-label={`${title}, ${formatTime12h(block.startTime)} to ${formatTime12h(block.endTime)}`}
                  style={{
                    '--block': colorOf(block), top: minutesToY(start, 0, hourHeight), height,
                    left: `calc(${left * 100}% + 1px)`, width: `calc(${width * 100}% - 3px)`,
                  } as CSSProperties}
                  onPointerDown={event => startCardDrag(event, block, 'move')} onClick={event => open(block, event)}
                >
                  <b>{title}</b>{height >= 40 && <small>{formatTime12h(block.startTime)} – {formatTime12h(block.endTime)}</small>}
                </button>
              );
            })}
            {ghosts.map((block, index) => {
              const { start, end } = blockSpan(block);
              const height = Math.max(MIN_HEIGHT, (end - start) / 60 * hourHeight - GAP);
              return (
                <div
                  key={`ghost-${index}`} className="calendar-ghost" data-calendar-ghost data-small={height < 40 || undefined}
                  style={{ '--block': colorOf(block), translate: `0 ${minutesToY(start, 0, hourHeight)}px`, height } as CSSProperties}
                >
                  <b>{stripDateSuffix(block.modeName)}</b><small>{formatTime12h(block.startTime)}</small>
                </div>
              );
            })}
          </Glide>
          <div className="day-column-now" data-current-time={today} style={{ top: minutesToY(now, 0, hourHeight) }} aria-hidden="true" />
          {!blocks.length && !ghosts.length && tasks.some(task => !task.completed) &&
            <p style={{ top: minutesToY(Math.min(now + 40, 22 * 60), 0, hourHeight) }}>{tr("Drag a task here")}</p>}
        </div>
      </div>
      {card && <BlockCard key={card.block.id} target={card} anchor={card.anchor} modes={modes} modeFolders={modeFolders} tasks={tasks} plans={plans}
        persistBlocksForDate={persistBlocksForDate} onClose={() => setCard(null)} />}
      {held?.away && heldBlock && createPortal(
        <div className="day-column-away" style={{ left: held.away.x, top: held.away.y }} aria-hidden="true">
          <b>{stripDateSuffix(heldBlock.modeName)}</b> {tr("Take off the day")}
        </div>, document.body)}
    </aside>
  );
}
