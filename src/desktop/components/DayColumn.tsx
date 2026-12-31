import { tr } from '../language';
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { CalendarX2, PanelRight, Play, Trash2 } from 'lucide-react';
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
import { BlockCard, type BlockDraft, type CardTarget } from './BlockCard';
import type { CardAnchor } from './Card';
import { Glide, type Landing } from './Glide';
import { Menu, type MenuGroup } from './Menu';
import { removeBlock } from '../features/planner/removeBlock';
import { motionOff } from '../hooks/motionOff';
import './DayColumn.css';

export interface DayColumnHandle {
  /** Preview a carried task under the pointer. False when it is somewhere else. */
  aim: (task: TaskItem, x: number, y: number) => boolean;
  /** Scroll to a task's place once it has one. */
  reveal: (taskId: string) => void;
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
  onTakeOffCalendar: (taskId: string) => void;
  onStartControlWithTask: (task: TaskItem) => void;
  /** A task is being carried, so the day has to be reachable. */
  held: boolean;
  /** Details of a task, shown in place of the day. */
  panel: ReactNode;
}

const GAP = 2;
const MIN_HEIGHT = 22;
/** A carried task hangs a little below the pointer, so its start time stays visible. */
const HOLD = 8;
const noDays: { dateStr: string }[] = [];
const noBlocks: ScheduleBlock[] = [];

export function DayColumn({ ref, tasks, modes, modeFolders, plans, onSavePlan, onOpenTask, onTakeOffCalendar, onStartControlWithTask, held: carrying, panel }: DayColumnProps) {
  const { date: today, minutes: now } = usePlannerClock();
  const { persistBlocksForDate } = usePlannerBlocks({ plans, selectedDate: today, onSavePlan });
  const blocks = plans[today]?.blocks ?? noBlocks;
  const { gridScrollRef, hourHeight, hourHeightRef } = useCalendarViewport('day');
  const landing = useRef<Landing>(new Map());
  const [card, setCard] = useState<{ target: CardTarget; anchor: CardAnchor } | null>(null);
  const [draft, setDraft] = useState<BlockDraft | null>(null);
  const [menu, setMenu] = useState<{ block: ScheduleBlock; at: { x: number; y: number } } | null>(null);
  const [aimed, setAimed] = useState<{ blocks: ScheduleBlock[]; moved?: ScheduleBlock } | null>(null);
  const aimedRef = useRef(aimed);

  const addEvent = (_date: string, start: number, end: number) =>
    setCard({ target: { date: today, start, end, kind: 'event' }, anchor: { selector: '.day-column [data-calendar-ghost]' } });
  const takeOff = (block: ScheduleBlock) => {
    const task = taskForPlannerBlock(tasks, block);
    // Its own block made this task, so removing that block would delete the task as well.
    if (task && !block.taskId) onTakeOffCalendar(task.id);
    else removeBlock(block, plans, persistBlocksForDate);
  };

  const { dragPreview, dayEventsRef, minutesFromClientY, isClickSuppressed, startCardDrag, startCreateDrag, moveBlock } = useCalendarDrag({
    calendarView: 'day', weekDaysInfo: noDays, hourHeightRef, selectedDate: today, plans, blocks, persistBlocksForDate,
    scrollRef: gridScrollRef, landing, openRangeModal: addEvent,
    // Only a task still exists once its block is gone, so only its blocks can be taken off by hand.
    isAway: (block, x) => blockMirrorsTask(block) && block.status !== 'completed' &&
      x < (gridScrollRef.current?.getBoundingClientRect().left ?? 0) - 12,
    onTakeOff: takeOff,
  });

  const show = (next: typeof aimed) => {
    const key = (value: typeof aimed) => value?.blocks.map(block => block.startTime).join() ?? '';
    if (key(next) === key(aimedRef.current) && !next === !aimedRef.current) return;
    aimedRef.current = next;
    setAimed(next);
  };
  const revealing = useRef<string | null>(null);
  useEffect(() => {
    const block = revealing.current && blocks.find(item => taskForPlannerBlock(tasks, item)?.id === revealing.current && !item.allDay);
    const scroller = gridScrollRef.current;
    if (!block || !scroller) return;
    revealing.current = null;
    const top = minutesToY(blockSpan(block).start, 0, hourHeightRef.current);
    if (top >= scroller.scrollTop + 20 && top <= scroller.scrollTop + scroller.clientHeight - 60) return;
    scroller.scrollTo({ top: top - scroller.clientHeight / 3, behavior: motionOff() ? 'auto' : 'smooth' });
  }, [blocks, tasks, gridScrollRef, hourHeightRef]);
  useImperativeHandle(ref, () => ({
    reveal: taskId => { revealing.current = taskId; },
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
    if (task && !task.completed) onOpenTask(task, anchor); else setCard({ target: { block }, anchor });
  };
  const held = dragPreview && dragPreview.mode !== 'create' ? dragPreview : null;
  const heldBlock = held && blocks.find(block => block.id === held.blockId);
  const ghosts = aimed?.blocks ?? (held && heldBlock && !held.away
    ? [{ ...heldBlock, startTime: minutesToHHMM(held.start), endTime: minutesToHHMM(held.end) }] : []);
  // A new event, while it is being drawn and while its card is open.
  const fresh = dragPreview?.mode === 'create' ? { ...dragPreview, title: tr("New event"), color: '' } : draft?.date === today ? draft : null;
  const heldId = aimed?.moved?.id ?? (held?.altCopy ? undefined : held?.blockId);

  const menuGroups = (block: ScheduleBlock): MenuGroup[] => {
    const task = taskForPlannerBlock(tasks, block);
    const anchor = { selector: `.day-column [data-block="${CSS.escape(block.id)}"]` };
    const openTask = task && !task.completed ? task : undefined;
    return [
      { items: [
        { label: tr("Open"), icon: <PanelRight size={14} />, onSelect: () => openTask ? onOpenTask(openTask, anchor) : setCard({ target: { block }, anchor }) },
        ...(openTask ? [{ label: tr("Start focus"), icon: <Play size={14} />, onSelect: () => onStartControlWithTask(openTask) }] : []),
      ] },
      { items: [openTask ? { label: tr("Take off the calendar"), icon: <CalendarX2 size={14} />, onSelect: () => takeOff(block) }
        : { label: tr("Delete"), icon: <Trash2 size={14} />, danger: true, onSelect: () => { removeBlock(block, plans, persistBlocksForDate); } }] },
    ];
  };
  const blockProps = (block: ScheduleBlock) => ({
    onClick: (event: MouseEvent) => open(block, event),
    onContextMenu: (event: MouseEvent) => { event.preventDefault(); setMenu({ block, at: { x: event.clientX, y: event.clientY } }); },
  });

  return (
    <aside className="day-side" data-open={carrying || !!dragPreview || !!card || !!menu || !!panel || undefined}>
      <div className="day-column" inert={!!panel} data-hidden={!!panel && !carrying || undefined} role="region" aria-label={tr("Today’s plan")}>
      <h2 className="control-section-title">{tr("Today")}</h2>
      {allDay.length > 0 && <ul className="day-column-all-day" aria-label={tr("All day")}>
        {allDay.map(block => <li key={block.id}>
          <button type="button" data-block={block.id} style={{ '--block': colorOf(block) } as CSSProperties} {...blockProps(block)}>{stripDateSuffix(block.modeName)}</button>
        </li>)}
      </ul>}
      <div ref={gridScrollRef} className="day-column-scroll" data-drag-scroll>
        <div className="day-column-hours" style={{ height: 24 * hourHeight, '--hour': `${hourHeight}px` } as CSSProperties}
          onPointerDown={event => { if (!(event.target as HTMLElement).closest('[data-block]')) startCreateDrag(event, today); }}
          onClick={event => {
            const minutes = minutesFromClientY(event.clientY);
            if (minutes === null || isClickSuppressed() || (event.target as HTMLElement).closest('[data-block]')) return;
            const start = Math.max(0, Math.min(23 * 60, Math.floor(minutes / 30) * 30));
            addEvent(today, start, start + 60);
          }}>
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
                  onPointerDown={event => startCardDrag(event, block, 'move')} {...blockProps(block)}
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
            {fresh && <div className="calendar-ghost" data-calendar-ghost data-small={(fresh.end - fresh.start) / 60 * hourHeight < 42 || undefined}
              style={{ '--block': fresh.color || 'var(--control-accent)', translate: `0 ${minutesToY(fresh.start, 0, hourHeight)}px`, height: Math.max(MIN_HEIGHT, (fresh.end - fresh.start) / 60 * hourHeight - GAP) } as CSSProperties}>
              <b>{fresh.title}</b><small>{formatTime12h(minutesToHHMM(fresh.start))} – {formatTime12h(minutesToHHMM(fresh.end))}</small>
            </div>}
          </Glide>
          <div className="day-column-now" data-current-time={today} style={{ top: minutesToY(now, 0, hourHeight) }} aria-hidden="true" />
          {!blocks.length && !ghosts.length && !fresh && tasks.some(task => !task.completed) &&
            <p style={{ top: minutesToY(Math.min(now + 40, 22 * 60), 0, hourHeight) }}>{tr("Drag a task here")}</p>}
        </div>
      </div>
      </div>
      {panel}
      {card && <BlockCard key={card.target.block?.id ?? 'new'} target={card.target} anchor={card.anchor} modes={modes} modeFolders={modeFolders} tasks={tasks} plans={plans}
        persistBlocksForDate={persistBlocksForDate} onDraft={setDraft} onClose={() => setCard(null)} />}
      {menu && <Menu label={stripDateSuffix(menu.block.modeName)} at={menu.at} groups={menuGroups(menu.block)} onClose={() => setMenu(null)} />}
      {held?.away && heldBlock && createPortal(
        <div className="carry-label" style={{ translate: `${held.away.x + 12}px ${held.away.y - 14}px`, '--c': colorOf(heldBlock) } as CSSProperties} aria-hidden="true">
          <span>{stripDateSuffix(heldBlock.modeName)}</span><small>{tr("Take off the calendar")}</small>
        </div>, document.body)}
    </aside>
  );
}
