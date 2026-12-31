import { tr } from '../language';
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { CalendarX2, ChevronLeft, ChevronRight, PanelRight, Play, Rows3, Trash2 } from 'lucide-react';
import { dropTask, blockSpan, dayWindow, freeSpans, stepStart } from '../features/planner/placeTask';
import { ringTime } from '../features/planner/ringTime';
import { flyIn, type Arrival } from '../features/planner/flyIn';
import { taskForPlannerBlock } from '../features/planner/savePlan';
import { useCalendarDrag } from '../features/planner/useCalendarDrag';
import { useCalendarViewport } from '../features/planner/useCalendarViewport';
import { usePlannerBlocks, type PlannerSaveOptions } from '../features/planner/usePlannerBlocks';
import { usePlannerClock } from '../features/planner/usePlannerClock';
import { formatTime12h, layoutTimedBlocks, minutesToHHMM, minutesToY, snapDropMinutes, toLocalDateStr } from '../services/calendarGrid';
import { blockMirrorsTask } from '../services/scheduleBlockKind';
import { stripDateSuffix } from '../services/taskTitles';
import type { DayPlan, ModeFolder, ScheduleBlock, StudyMode, TaskItem } from '../types';
import { BlockCard, type BlockDraft, type CardTarget } from './BlockCard';
import type { CardAnchor } from './Card';
import { Glide, type Landing } from './Glide';
import { DayRing } from './DayRing';
import { Menu, type MenuGroup } from './Menu';
import { removeBlock } from '../features/planner/removeBlock';
import { motionOff } from '../hooks/motionOff';
import './DayColumn.css';

export interface DayColumnHandle {
  /** Preview a carried task under the pointer. False when it is somewhere else. */
  aim: (task: TaskItem, x: number, y: number) => boolean;
  /** Show a day, and scroll to a task's place once it has one. */
  reveal: (taskId: string, date: string) => void;
  /** Show a day that was just planned. Its new blocks come from the rows of their tasks. */
  arrive: (arrivals: Arrival[], date: string) => void;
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
const VIEW_KEY = 'control.day-view';
/** Long enough to see the plan before a narrow window folds the day away again. */
const PEEK_MS = 2400;
const EASE = 'cubic-bezier(.16, 1, .3, 1)';
const noDays: { dateStr: string }[] = [];
const noBlocks: ScheduleBlock[] = [];

export function DayColumn({ ref, tasks, modes, modeFolders, plans, onSavePlan, onOpenTask, onTakeOffCalendar, onStartControlWithTask, held: carrying, panel }: DayColumnProps) {
  const { date: today, minutes: now } = usePlannerClock();
  const nextDay = new Date(`${today}T12:00:00`);
  nextDay.setDate(nextDay.getDate() + 1);
  const tomorrow = toLocalDateStr(nextDay);
  const [picked, setPicked] = useState(today);
  // At midnight tomorrow becomes today, and an older day has nothing left to plan.
  const date = picked === tomorrow ? tomorrow : today;
  const isToday = date === today;
  const [asRing, setAsRing] = useState(() => window.localStorage.getItem(VIEW_KEY) === 'c');
  const { persistBlocksForDate } = usePlannerBlocks({ plans, selectedDate: date, onSavePlan });
  const blocks = plans[date]?.blocks ?? noBlocks;
  const { timed, layout, horizons } = useMemo(() => layoutTimedBlocks(blocks), [blocks]);
  const hours = dayWindow(timed, isToday ? now : undefined);
  const sideRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<SVGSVGElement>(null);
  const { gridScrollRef, hourHeight, hourHeightRef } = useCalendarViewport('day');
  const landing = useRef<Landing>(new Map());
  const [card, setCard] = useState<{ target: CardTarget; anchor: CardAnchor } | null>(null);
  const [draft, setDraft] = useState<BlockDraft | null>(null);
  const [menu, setMenu] = useState<{ block: ScheduleBlock; at: { x: number; y: number } } | null>(null);
  const [aimed, setAimed] = useState<{ blocks: ScheduleBlock[]; moved?: ScheduleBlock } | null>(null);
  const aimedRef = useRef(aimed);

  const addEvent = (_date: string, start: number, end: number) =>
    setCard({ target: { date, start, end, kind: 'event' }, anchor: { selector: '.day-column [data-calendar-ghost]' } });
  const takeOff = (block: ScheduleBlock) => {
    const task = taskForPlannerBlock(tasks, block);
    // Its own block made this task, so removing that block would delete the task as well.
    if (task && !block.taskId) onTakeOffCalendar(task.id);
    else removeBlock(block, plans, persistBlocksForDate);
  };

  const { dragPreview, dayEventsRef, minutesFromClientY, isClickSuppressed, startCardDrag, startCreateDrag, moveBlock } = useCalendarDrag({
    calendarView: 'day', weekDaysInfo: noDays, hourHeightRef, selectedDate: date, plans, blocks, persistBlocksForDate,
    scrollRef: gridScrollRef, landing, openRangeModal: addEvent,
    // Only a task still exists once its block is gone, so only its blocks can be taken off by hand.
    isAway: (block, x) => blockMirrorsTask(block) && block.status !== 'completed' &&
      x < (sideRef.current?.getBoundingClientRect().left ?? 0) + 4,
    onTakeOff: takeOff,
    timeAt: asRing ? (x, y) => ringTime(ringRef.current, x, y, hours, true) : undefined,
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
    reveal: (taskId, day) => { revealing.current = taskId; setPicked(day); },
    arrive: (arrivals, day) => { arriving.current = arrivals; setPicked(day); },
    aim: (task, x, y) => {
      const box = bodyRef.current?.getBoundingClientRect();
      const minutes = asRing ? ringTime(ringRef.current, x, y, hours) : minutesFromClientY(y);
      if (!box?.width || minutes === null || x < box.left || x > box.right || y < box.top || y > box.bottom) { show(null); return false; }
      const next = dropTask(task, date, snapDropMinutes(asRing ? minutes : minutes - HOLD), plans, modes);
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
        moveBlock(placed.moved, date, start, end, false);
      } else {
        persistBlocksForDate(date, [...blocks, ...placed.blocks], { expectedTask: task, placingCycles: true });
      }
    },
    clear: () => show(null),
  }));

  const arriving = useRef<Arrival[] | null>(null);
  const stopArriving = useRef<() => void>(() => {});
  const [peeking, setPeeking] = useState(false);
  useEffect(() => {
    if (!peeking) return;
    const timer = window.setTimeout(() => setPeeking(false), PEEK_MS);
    return () => window.clearTimeout(timer);
  }, [peeking]);
  useEffect(() => () => stopArriving.current(), []);
  useLayoutEffect(() => {
    const arrivals = arriving.current;
    // A change by hand, or Undo, ends the show.
    stopArriving.current();
    stopArriving.current = () => {};
    if (!arrivals?.length) return;
    arriving.current = null;
    const scroller = gridScrollRef.current!;
    const starts = blocks.filter(block => arrivals.some(item => item.blockId === block.id)).map(block => blockSpan(block));
    const [first, last] = [Math.min(...starts.map(span => span.start)), Math.max(...starts.map(span => span.end))]
      .map(minutes => minutesToY(minutes, 0, hourHeightRef.current));
    const before = scroller.scrollTop;
    if (first < before + 20 || last > before + scroller.clientHeight - 20) {
      scroller.scrollTop = Math.max(0, first - 60);
      const moved = scroller.scrollTop - before;
      if (moved && !motionOff()) scroller.firstElementChild!.animate([{ translate: `0 ${moved}px` }, { translate: '0 0' }], { duration: 260, easing: EASE });
    }
    // In a narrow window the day is only a strip until it has opened.
    if (window.innerWidth < 900) setPeeking(true);
    else stopArriving.current = flyIn(arrivals, asRing ? bodyRef.current!.querySelector<HTMLElement>('.day-ring')! : scroller);
    // Only new blocks can arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks]);

  /** The other day, or the other way to draw it, fades in. */
  const scene = `${date}-${asRing}`;
  const lastScene = useRef(scene);
  useLayoutEffect(() => {
    if (lastScene.current === scene) return;
    lastScene.current = scene;
    if (!motionOff()) bodyRef.current!.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
  }, [scene]);
  const switchView = () => {
    window.localStorage.setItem(VIEW_KEY, asRing ? 'hours' : 'c');
    setAsRing(!asRing);
  };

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
  const fresh = dragPreview?.mode === 'create' ? { ...dragPreview, title: tr("New event"), color: '' } : draft?.date === date ? draft : null;
  const freshBlock = fresh ? {
    id: 'new', date, startTime: minutesToHHMM(fresh.start), endTime: minutesToHHMM(fresh.end), modeId: '', modeName: fresh.title, modeIcon: '',
    modeColor: fresh.color, workDuration: 0, breakDuration: 0, cycles: 1, status: 'approved',
  } satisfies ScheduleBlock : undefined;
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
  /** Arrows move a block along its day, past anything in the way. Delete takes it off. */
  const onBlockKey = (event: KeyboardEvent<Element>, block: ScheduleBlock) => {
    const step = { ArrowDown: 5, ArrowRight: 5, ArrowUp: -5, ArrowLeft: -5, PageDown: 60, PageUp: -60 }[event.key];
    if (step && !block.allDay) {
      event.preventDefault();
      const { start, end } = blockSpan(block);
      const free = freeSpans(timed.filter(item => item.id !== block.id).map(blockSpan), { start: 0, end: 24 * 60 - 1 });
      const next = stepStart(free, end - start, start, step);
      if (next !== start) moveBlock(block, date, next, next + end - start, false);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      takeOff(block);
    } else if ((event.key === 'Enter' || event.key === ' ') && event.currentTarget instanceof SVGElement) {
      event.preventDefault();
      event.currentTarget.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    }
  };
  const blockProps = (block: ScheduleBlock) => ({
    onKeyDown: (event: KeyboardEvent<Element>) => onBlockKey(event, block),
    onClick: (event: MouseEvent) => open(block, event),
    onContextMenu: (event: MouseEvent) => { event.preventDefault(); setMenu({ block, at: { x: event.clientX, y: event.clientY } }); },
  });

  return (
    <aside ref={sideRef} className="day-side" data-open={carrying || peeking || !!dragPreview || !!card || !!menu || !!panel || undefined}>
      <div className="day-column" inert={!!panel} data-hidden={!!panel && !carrying || undefined} role="region" aria-label={isToday ? tr("Today’s plan") : tr("Tomorrow’s plan")}>
      <header className="day-column-head">
        <h2 className="control-section-title">{isToday ? tr("Today") : tr("Tomorrow")}</h2>
        <button type="button" className="control-icon-button" title={isToday ? tr("Show tomorrow") : tr("Show today")} aria-label={isToday ? tr("Show tomorrow") : tr("Show today")}
          onClick={() => setPicked(isToday ? tomorrow : today)}>{isToday ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronLeft size={16} aria-hidden="true" />}</button>
        <button type="button" className="control-icon-button" title={asRing ? tr("Show the hours") : tr("Show the day as a C")} aria-label={asRing ? tr("Show the hours") : tr("Show the day as a C")}
          onClick={switchView}>{asRing ? <Rows3 size={16} aria-hidden="true" />
            : <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M12.2 3.8a6 6 0 1 0 0 8.4" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>}</button>
      </header>
      {allDay.length > 0 && <ul className="day-column-all-day" aria-label={tr("All day")}>
        {allDay.map(block => <li key={block.id}>
          <button type="button" data-block={block.id} style={{ '--block': colorOf(block) } as CSSProperties} {...blockProps(block)}>{stripDateSuffix(block.modeName)}</button>
        </li>)}
      </ul>}
      <div ref={bodyRef} className="day-column-body">
      {/* The hours stay under the C, so they keep their place and their zoom. */}
      <div ref={gridScrollRef} className="day-column-scroll" data-drag-scroll inert={asRing} data-hidden={asRing || undefined}>
        <div className="day-column-hours" style={{ height: 24 * hourHeight, '--hour': `${hourHeight}px` } as CSSProperties}
          onPointerDown={event => { if (!(event.target as HTMLElement).closest('[data-block]')) startCreateDrag(event, date); }}
          onClick={event => {
            const minutes = minutesFromClientY(event.clientY);
            if (minutes === null || isClickSuppressed() || (event.target as HTMLElement).closest('[data-block]')) return;
            const start = Math.max(0, Math.min(23 * 60, Math.floor(minutes / 30) * 30));
            addEvent(date, start, start + 60);
          }}>
          {Array.from({ length: 23 }, (_, index) => (
            <span key={index} aria-hidden="true" data-near={(isToday && Math.abs(now - (index + 1) * 60) < 14) || undefined} style={{ top: (index + 1) * hourHeight }}>
              {formatTime12h(minutesToHHMM((index + 1) * 60))}
            </span>
          ))}
          <Glide rootRef={dayEventsRef} className="day-column-blocks" order={[blocks, !!held]} scene={`${date}-${hourHeight}`} landing={landing} fadeOut>
            {timed.map(block => {
              const { start, end } = blockSpan(block);
              const { left, width } = layout[block.id] ?? { left: 0, width: 1 };
              const room = ((horizons.get(block.id) ?? 1440) - start) / 60 * hourHeight - GAP;
              const height = Math.max(4, Math.min(Math.max(MIN_HEIGHT, (end - start) / 60 * hourHeight - GAP), room));
              const title = stripDateSuffix(block.modeName);
              return (
                <button
                  key={block.id} type="button" data-glide={block.id} data-block={block.id} data-glide-width data-glide-out={heldId === block.id ? undefined : ''} title={title}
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
          {isToday && <div className="day-column-now" data-current-time={today} style={{ top: minutesToY(now, 0, hourHeight) }} aria-hidden="true" />}
          {!blocks.length && !ghosts.length && !fresh && tasks.some(task => !task.completed) &&
            <p style={{ top: minutesToY(isToday ? Math.min(now + 40, 22 * 60) : 10 * 60, 0, hourHeight) }}>{tr("Drag a task here")}</p>}
        </div>
      </div>
      {asRing && <DayRing ref={ringRef} blocks={timed} ghosts={ghosts} fresh={freshBlock} heldId={heldId} hours={hours} now={isToday ? now : undefined}
        label={isToday ? tr("Today") : tr("Tomorrow")} colorOf={colorOf} isDone={isDone} blockProps={blockProps}
        onGrab={(event, block) => startCardDrag(event, block, 'move')} onDraw={event => startCreateDrag(event, date)}
        onPick={minutes => {
          if (isClickSuppressed()) return;
          const start = Math.max(0, Math.min(23 * 60, Math.floor(minutes / 30) * 30));
          addEvent(date, start, start + 60);
        }} />}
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
