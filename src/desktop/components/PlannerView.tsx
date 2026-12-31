import { language, tr } from '../language';
import React, { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  Calendar, CalendarClock, CalendarDays, CalendarPlus, CalendarX2, ChevronLeft, ChevronRight, ClipboardPaste, Copy, CopyPlus, ListPlus, PanelRight, Play, RefreshCw, Trash2,
} from 'lucide-react';
import type { ControlSession, DayPlan, ModeFolder, ScheduleBlock, ScheduleBlockKind, StudyMode, TaskItem, ThemeId } from '../types';
import { carry } from '../features/planner/carry';
import { addDays, daysTitle, isWeekend, weekOf } from '../features/planner/days';
import { edgeHold, sideAt } from '../features/planner/edgeHold';
import { blockSpan, cyclePlanFor, dropTask, needsPlacing, placementsByTask } from '../features/planner/placeTask';
import { recordedSessions } from '../features/planner/recorded';
import { removeBlock } from '../features/planner/removeBlock';
import { taskForPlannerBlock } from '../features/planner/savePlan';
import { useCalendarDrag } from '../features/planner/useCalendarDrag';
import { useCalendarViewport } from '../features/planner/useCalendarViewport';
import { usePlannerBlocks, type PlannerSaveOptions } from '../features/planner/usePlannerBlocks';
import { usePlannerClock } from '../features/planner/usePlannerClock';
import { firstBlock, neighbour } from '../features/planner/walkBlocks';
import { shiftTimes, toTimed } from '../features/planner/wholeDay';
import { motionOff } from '../hooks/motionOff';
import { useTemporaryMessage } from '../hooks/useTemporaryMessage';
import { formatTime12h, hhmmToMinutes, layoutTimedBlocks, makeCopy, minutesToHHMM, minutesToY, snapDropMinutes } from '../services/calendarGrid';
import { googleSyncMessage, useGoogleSyncStatus } from '../services/googleSync';
import { blockKindOf, blockMirrorsTask } from '../services/scheduleBlockKind';
import { priorityQueue } from '../services/taskPriorityQueue';
import { taskTiming, timingWall } from '../services/taskTiming';
import { stripDateSuffix } from '../services/taskTitles';
import { THEMES } from '../styles/themes';
import { BlockCard, type BlockDraft, type CardTarget } from './BlockCard';
import type { CardAnchor } from './Card';
import { CycleCard } from './CycleCard';
import { Glide, type Landing } from './Glide';
import { LiquidSegmentedControl, type LiquidSegment } from './LiquidSegmentedControl';
import { Menu, type MenuGroup } from './Menu';
import { PlannerBlock } from './PlannerBlock';
import { PlannerMonth } from './PlannerMonth';
import { PlannerToPlan } from './PlannerToPlan';
import { PlannerTop } from './PlannerTop';
import { TaskCard, type TaskActions } from './TaskPanel';
import { TemporaryNotification } from './TemporaryNotification';
import { Turn } from './Turn';
import './DayColumn.css';
import './Planner.css';

type CalendarView = 'day' | 'week';

const calendarViews = (): readonly LiquidSegment<CalendarView>[] => [
  { value: 'day', label: tr("Day"), color: 'var(--control-planner-accent)' },
  { value: 'week', label: tr("Week"), color: 'var(--control-planner-accent)' },
];

interface PlannerViewProps extends TaskActions {
  /** Day to open on. Today when missing. */
  initialDate?: string | null;
  onInitialDateHandled?: () => void;
  initialTaskId?: string | null;
  onInitialTaskHandled?: () => void;
  modes: StudyMode[];
  modeFolders?: ModeFolder[];
  sessions?: ControlSession[];
  plans: Record<string, DayPlan>;
  tasks?: TaskItem[];
  onSavePlan: (date: string, plan: DayPlan, options?: PlannerSaveOptions) => void;
  /** There was no free time for a task that was planned with one click. */
  onNoRoom: () => void;
  onOpenCalendarSettings: () => void;
  onStartBlockInTimer: (block: ScheduleBlock) => void;
  theme: ThemeId;
}

/** What a right-click was on: something planned, a task without a time, or an empty hour. */
type MenuTarget = { block: ScheduleBlock } | { task: TaskItem } | { date: string; start: number };

const GAP = 2;
const HOURS = Array.from({ length: 23 }, (_, index) => index + 1);
/** A carried task hangs a little below the pointer, so its start time stays visible. */
const HOLD = 8;
const noTasks: TaskItem[] = [];
const noSessions: ControlSession[] = [];
const newId = () => `block-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
const blockAnchor = (block: ScheduleBlock, x?: number): CardAnchor => ({ selector: `.planner-calendar [data-block="${CSS.escape(block.id)}"]`, x });
const taskAnchor = (task: TaskItem): CardAnchor => ({ selector: `[data-backlog-task="${CSS.escape(task.id)}"]` });

export const PlannerView: React.FC<PlannerViewProps> = ({
  initialDate, onInitialDateHandled, initialTaskId, onInitialTaskHandled,
  modes, modeFolders, sessions = noSessions, plans, tasks = noTasks,
  onSavePlan, onNoRoom, onOpenCalendarSettings, onStartBlockInTimer, theme, ...taskActions
}) => {
  const { onEditTask, onFindTime, onTakeOffCalendar, onDeleteTask, onStartControlWithTask } = taskActions;
  const { date: today, minutes: now } = usePlannerClock();
  const [selectedDate, setSelectedDate] = useState(initialDate || today);
  const [view, setView] = useState<CalendarView>('day');

  // When the calendar day rolls over, follow it forward if the user was still
  // parked on the previous "today" (never yank them off a day they navigated to).
  const previousToday = useRef(today);
  useEffect(() => {
    const previous = previousToday.current;
    previousToday.current = today;
    if (previous !== today) setSelectedDate(current => current === previous ? today : current);
  }, [today]);

  const week = view === 'week';
  const days = useMemo(() => week ? weekOf(selectedDate) : [selectedDate], [week, selectedDate]);
  const showsToday = days.includes(today);
  const dayNumber = Math.round(Date.parse(`${days[0]}T00:00:00Z`) / 86_400_000);
  const at = week ? Math.floor(dayNumber / 7) : dayNumber;
  const step = (direction: 1 | -1) => setSelectedDate(current => addDays(current, direction * (week ? 7 : 1)));

  const { blocks, persistBlocksForDate } = usePlannerBlocks({ plans, selectedDate, onSavePlan });
  const { gridScrollRef, hourHeight, hourHeightRef } = useCalendarViewport(view);
  const allBlocks = useMemo(() => Object.values(plans).flatMap(plan => plan.blocks), [plans]);
  const blockById = (id?: string | null) => id ? allBlocks.find(block => block.id === id) : undefined;

  const [syncFeedback, setSyncFeedback] = useTemporaryMessage();
  const [requestingSync, setRequestingSync] = useState(false);
  const googleStatus = useGoogleSyncStatus();
  const calendarSyncing = requestingSync || googleStatus.syncing;
  const syncCalendar = async () => {
    const api = window.controlAPI?.googleCalendar;
    if (!api || !googleStatus.connected || googleStatus.phase === 'auth_required') {
      onOpenCalendarSettings();
      return;
    }
    setRequestingSync(true);
    setSyncFeedback(null);
    try {
      const result = await api.syncNow();
      if (result.code === 'not_connected' || result.code === 'auth_required') {
        onOpenCalendarSettings();
        return;
      }
      setSyncFeedback({ type: result.success ? 'success' : 'error', message: googleSyncMessage(result) });
    } catch (err) {
      setSyncFeedback({ type: 'error', message: err instanceof Error ? err.message : tr("Google Calendar sync failed.") });
    } finally {
      setRequestingSync(false);
    }
  };

  const [toolsOpen, setToolsOpen] = useState(false);
  const [menu, setMenu] = useState<{ target: MenuTarget; at: { x: number; y: number } } | null>(null);
  // The open card, and where a new block on it would go.
  const [card, setCard] = useState<{ target: CardTarget; anchor: CardAnchor } | null>(null);
  const [draft, setDraft] = useState<BlockDraft | null>(null);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const openTask = tasks.find(task => task.id === openTaskId);
  // Choosing when a task without a time happens.
  const [placing, setPlacing] = useState<{ taskId: string; start: number } | null>(null);
  const placingTask = tasks.find(task => task.id === placing?.taskId && !task.completed);
  /** What the arrow keys and the copy keys act on. */
  const [selected, setSelected] = useState<string | null>(null);
  const copied = useRef<ScheduleBlock | null>(null);

  const addAt = (date: string, start: number, end: number, options: { allDay?: boolean; kind?: ScheduleBlockKind } = {}) => {
    setSelected(null);
    setCard({ target: { date, start, end, ...options }, anchor: { selector: options.allDay ? `[data-whole="${date}"]` : '.planner-calendar [data-calendar-ghost]' } });
  };
  const openBlock = (block: ScheduleBlock, x?: number) => setCard({ target: { block }, anchor: blockAnchor(block, x) });
  // A day chosen on the card is shown, so the thing being edited stays in sight.
  const cardDate = blockById(card?.target.block?.id)?.date;
  const followCard = useEffectEvent(() => { if (cardDate && !days.includes(cardDate)) setSelectedDate(cardDate); });
  useEffect(() => followCard(), [cardDate]);

  const takeOff = (block: ScheduleBlock) => {
    const task = taskForPlannerBlock(tasks, block);
    // Its own block made this task, so removing that block would delete the task as well.
    if (task && !block.taskId) onTakeOffCalendar(task.id);
    else removeBlock(block, plans, persistBlocksForDate);
  };
  const canTakeOff = (block: ScheduleBlock) => {
    const task = taskForPlannerBlock(tasks, block);
    return !!task && !task.completed && block.status !== 'completed';
  };

  const landing = useRef<Landing>(new Map());
  const rowRef = useRef<HTMLDivElement>(null);
  const sideRef = useRef<HTMLElement>(null);
  const overSide = (x: number, y: number) => {
    const box = sideRef.current?.getBoundingClientRect();
    return !!box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  };
  const {
    dragPreview, dayEventsRef, weekEventsRef, minutesFromClientY, dateFromClientX, isClickSuppressed, startCardDrag, startCreateDrag, moveBlock,
  } = useCalendarDrag({
    calendarView: view, weekDaysInfo: useMemo(() => days.map(dateStr => ({ dateStr })), [days]), hourHeightRef, selectedDate, plans, blocks,
    persistBlocksForDate, openRangeModal: addAt, scrollRef: gridScrollRef, landing,
    // Only a task still exists once its block is gone, so only its blocks go back to the list.
    isAway: (block, x, y) => canTakeOff(block) && overSide(x, y), onTakeOff: takeOff, onTurn: step,
    wholeDay: { rowRef, timed: (block, date, start) => toTimed(block, date, start, taskForPlannerBlock(tasks, block), modes) },
  });
  const held = dragPreview && dragPreview.mode !== 'create' ? dragPreview : null;
  const heldBlock = blockById(held?.blockId);
  const heldId = held && !held.altCopy ? held.blockId : undefined;

  const tasksById = useMemo(() => new Map(tasks.map(task => [task.id, task])), [tasks]);
  const finishedSources = useMemo(() => new Set(tasks.flatMap(task => task.completed && task.sourceId ? [task.sourceId] : [])), [tasks]);
  const isDone = (block: ScheduleBlock) => {
    const task = block.taskId ? tasksById.get(block.taskId) : undefined;
    return block.status === 'completed' || !!task?.completed || finishedSources.has(block.id) ||
      (block.cycleIndex != null && (task?.cyclesCompleted ?? 0) >= block.cycleIndex);
  };
  const colorOf = (block?: ScheduleBlock) => block?.modeColor || modes.find(mode => mode.id === block?.modeId)?.color || 'var(--control-accent)';

  const placed = useMemo(() => placementsByTask(allBlocks), [allBlocks]);
  const toPlan = useMemo(() => priorityQueue(tasks.filter(task => needsPlacing(task, modes, placed)), today, '').ordered, [tasks, modes, placed, today]);

  const scrollToMinutes = (minutes: number, smooth = false) => {
    const scroller = gridScrollRef.current;
    scroller?.scrollTo({ top: minutesToY(minutes, 0, hourHeightRef.current) - scroller.clientHeight / 3, behavior: smooth && !motionOff() ? 'smooth' : 'auto' });
  };

  // Opens the cycle picker for this task (mode, remaining cycles), so each
  // cycle becomes its own movable block.
  const chooseTime = (task: TaskItem) => {
    const mode = modes.find(item => item.id === task.modeId);
    const plan = cyclePlanFor(task, modes, placed);
    if (task.source === 'calendar' || !plan.remaining || (!mode && plan.hasFreeBlock)) {
      setSyncFeedback({ message: tr("That task is already scheduled."), type: 'info' });
      return;
    }
    const timing = taskTiming(task, modes);
    const length = mode ? timing.work : timingWall(timing);
    const date = task.scheduledDate || selectedDate;
    // Suggest the first free time from nine, or from now on today.
    let start = date === today ? Math.max(9 * 60, Math.ceil((now + 1) / 5) * 5) : 9 * 60;
    for (const span of (plans[date]?.blocks ?? []).filter(block => !block.allDay).map(blockSpan).sort((a, b) => a.start - b.start)) {
      if (start + length <= span.start) break;
      if (start < span.end) start = span.end + 10;
    }
    if (start > 24 * 60 - length) start = 9 * 60;
    if (!placed.has(task.id) && task.scheduledTime) start = hhmmToMinutes(task.scheduledTime);
    setSelectedDate(date);
    setPlacing({ taskId: task.id, start });
    scrollToMinutes(start);
  };

  // Carry a task from the list onto the hours. It lands exactly where its preview is.
  const [aimed, setAimed] = useState<ScheduleBlock[]>([]);
  const [carriedId, setCarriedId] = useState<string | null>(null);
  const cancelCarry = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelCarry.current?.(), []);
  const plansRef = useRef(plans);
  plansRef.current = plans;
  const aimAgain = useRef<(() => void) | null>(null);
  useLayoutEffect(() => { aimAgain.current?.(); }, [selectedDate]);
  const turnRef = useRef(step);
  turnRef.current = step;
  const [holdAt] = useState(() => edgeHold(direction => turnRef.current(direction)));
  useEffect(() => () => holdAt(0), [holdAt]);
  const carryTask = (event: React.PointerEvent, task: TaskItem, onEnd: () => void) => {
    if (event.button !== 0) return;
    let landed: ScheduleBlock[] = [];
    let last = { x: event.clientX, y: event.clientY };
    const aim = (x: number, y: number) => {
      last = { x, y };
      const box = gridScrollRef.current?.getBoundingClientRect();
      const minutes = minutesFromClientY(y);
      const date = dateFromClientX(x);
      const inside = !!box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom && !overSide(x, y);
      landed = inside && minutes !== null && date ? dropTask(task, date, snapDropMinutes(minutes - HOLD), plansRef.current, modes).blocks : [];
      const next = landed;
      const key = (list: ScheduleBlock[]) => list.map(block => block.date + block.startTime).join();
      setAimed(current => key(current) === key(next) ? current : next);
      holdAt(inside ? sideAt(box, x) : 0);
      return landed.length > 0;
    };
    cancelCarry.current?.();
    cancelCarry.current = carry(event, {
      label: stripDateSuffix(task.title), color: modes.find(mode => mode.id === task.modeId)?.color,
      onStart: () => {
        // In a narrow window focus would keep the list open over the calendar.
        (document.activeElement as HTMLElement | null)?.blur();
        aimAgain.current = () => { aim(last.x, last.y); };
        setCarriedId(task.id);
      },
      onMove: aim,
      onEnd: point => {
        if (point) aim(point.x, point.y);
        cancelCarry.current = null;
        aimAgain.current = null;
        holdAt(0);
        setAimed([]);
        setCarriedId(null);
        onEnd();
        if (!point || !landed.length) return;
        const ghosts = document.querySelectorAll('.planner-calendar [data-calendar-ghost]');
        landed.forEach((block, index) => { if (ghosts[index]) landing.current.set(block.id, ghosts[index].getBoundingClientRect()); });
        const date = landed[0].date;
        persistRef.current(date, [...(plansRef.current[date]?.blocks ?? []), ...landed], { expectedTask: task, placingCycles: true });
      },
    });
  };
  const persistRef = useRef(persistBlocksForDate);
  persistRef.current = persistBlocksForDate;

  // The requested day is used once, so the next visit opens on today again.
  useEffect(() => {
    if (!initialDate) return;
    setSelectedDate(initialDate);
    onInitialDateHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDate]);

  // Open the existing scheduler when arriving from a task.
  useEffect(() => {
    if (!initialTaskId) return;
    const task = tasks.find(item => item.id === initialTaskId && !item.completed);
    if (task) chooseTime(task);
    onInitialTaskHandled?.();
    // The request is consumed once; subsequent planner edits must not reopen it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTaskId]);

  const recorded = useMemo(() => recordedSessions(sessions, days, modes), [sessions, days, modes]);
  const columns = useMemo(() => days.map(date => ({ date, ...layoutTimedBlocks(plans[date]?.blocks ?? []) })), [days, plans]);

  /** Put a copy on a day, keeping its time unless another one is given. */
  const addCopy = (source: ScheduleBlock, date: string, start?: number) => {
    const { start: from, end } = blockSpan(source);
    const times = source.allDay || start === undefined ? { start: from, end } : shiftTimes(source, start - from);
    const copy = makeCopy(source, date, minutesToHHMM(times.start), minutesToHHMM(times.end), newId);
    persistBlocksForDate(date, [...(plans[date]?.blocks ?? []), copy]);
    if (!days.includes(date)) setSelectedDate(date);
    select(copy.id);
  };
  const duplicate = (block: ScheduleBlock) => {
    const { start, end } = blockSpan(block);
    // Right after the first one, or over it when the day is full.
    addCopy(block, block.date, end + end - start < 24 * 60 ? end : start);
  };
  const paste = (date: string, start?: number) => {
    const source = copied.current;
    if (!source) return;
    // Exactly on top of the first one it could not be seen.
    if (start === undefined && blockById(source.id)?.date === date && blockById(source.id)?.startTime === source.startTime) duplicate(source);
    else addCopy(source, date, start);
  };

  // Moving something puts it in another column, so its focus has to follow.
  const focusNext = useRef<string | null>(null);
  const select = (id: string) => { focusNext.current = id; setSelected(id); };
  useEffect(() => {
    const id = focusNext.current;
    const element = id && document.querySelector<HTMLElement>(`.planner-calendar [data-block="${CSS.escape(id)}"]`);
    if (!element) return;
    focusNext.current = null;
    (element.querySelector<HTMLElement>('.planner-block-open') ?? element).focus({ preventScroll: true });
    const scroller = gridScrollRef.current;
    if (!scroller?.contains(element)) return;
    const [box, frame] = [element.getBoundingClientRect(), scroller.getBoundingClientRect()];
    if (box.top < frame.top) scroller.scrollTop += box.top - frame.top - 24;
    else if (box.bottom > frame.bottom) scroller.scrollTop += Math.min(box.bottom - frame.bottom + 24, box.top - frame.top - 24);
  }, [selected, plans, days, gridScrollRef]);

  const pointer = useRef<{ x: number; y: number } | null>(null);
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target as Element;
    if (event.defaultPrevented || document.querySelector('[role="dialog"], .control-menu') ||
        target.closest?.('input, select, textarea, [contenteditable="true"], .planner-side')) return;
    const block = blockById(selected);
    const shown = block && days.includes(block.date) ? block : undefined;
    const use = (run: () => void) => { event.preventDefault(); event.stopPropagation(); run(); };

    if (event.metaKey || event.ctrlKey) {
      if (event.altKey || event.shiftKey) return;
      // By key position too, because a Russian layout sends another letter.
      const letter = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace('Key', '').toLowerCase();
      if (letter === 'c' && shown) use(() => { copied.current = shown; });
      else if (letter === 'd' && shown) use(() => duplicate(shown));
      else if (letter === 'v' && copied.current) use(() => paste(pointer.current && dateFromClientX(pointer.current.x) || selectedDate));
      return;
    }
    if (shown && !event.altKey && !event.shiftKey && (event.key === 'Delete' || event.key === 'Backspace')) {
      use(() => { if (removeBlock(shown, plans, persistBlocksForDate)) setSelected(null); });
      return;
    }
    if (shown && (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) {
      const box = document.querySelector(blockAnchor(shown).selector)?.getBoundingClientRect();
      if (box) use(() => setMenu({ target: { block: shown }, at: { x: box.left + 24, y: box.top + 24 } }));
      return;
    }
    if (event.key === 'Escape' && selected) { setSelected(null); (document.activeElement as HTMLElement | null)?.blur(); return; }
    if (!event.key.startsWith('Arrow') || event.shiftKey) return;
    // Tabs move with the arrows for keyboard users. After a mouse click, the arrows belong to the calendar.
    if (target.closest?.('.liquid-segmented') && !target.hasAttribute('data-pointer-focus')) return;
    const arrow = event.key as 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';
    const sideways = arrow === 'ArrowLeft' ? -1 : arrow === 'ArrowRight' ? 1 : 0;

    if (event.altKey) {
      if (!shown || (shown.allDay && !sideways)) return;
      use(() => {
        const date = addDays(shown.date, sideways);
        const { start, end } = shiftTimes(shown, sideways ? 0 : arrow === 'ArrowDown' ? 15 : -15);
        if (date === shown.date && minutesToHHMM(start) === shown.startTime) return;
        moveBlock(shown, date, start, end, false, !!shown.allDay);
        if (!days.includes(date)) setSelectedDate(date);
        select(shown.id);
      });
      return;
    }
    const next = !shown ? sideways ? undefined : firstBlock(days, plans, today, now)
      : sideways && !week ? undefined : neighbour(shown, arrow, days, plans);
    if (next) use(() => select(next.id));
    else if (sideways) use(() => { setSelected(null); step(sideways); });
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleKey(event);
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const canStart = (block: ScheduleBlock) => blockKindOf(block) === 'task' && block.timerEnabled !== false && !isDone(block);
  const menuGroups = (target: MenuTarget): MenuGroup[] => {
    if ('block' in target) {
      const block = blockById(target.block.id);
      if (!block) return [];
      return [
        { items: [
          { label: tr("Open"), icon: <PanelRight size={14} />, onSelect: () => openBlock(block) },
          ...(canStart(block) ? [{ label: tr("Start focus"), icon: <Play size={14} />, onSelect: () => onStartBlockInTimer(block) }] : []),
        ] },
        { items: [
          { label: tr("Copy"), icon: <Copy size={14} />, onSelect: () => { copied.current = block; } },
          { label: tr("Duplicate"), icon: <CopyPlus size={14} />, onSelect: () => duplicate(block) },
        ] },
        { items: [canTakeOff(block) ? { label: tr("Take off the calendar"), icon: <CalendarX2 size={14} />, onSelect: () => takeOff(block) }
          : { label: tr("Delete"), icon: <Trash2 size={14} />, danger: true, onSelect: () => { removeBlock(block, plans, persistBlocksForDate); } }] },
      ];
    }
    if ('task' in target) {
      const task = tasks.find(item => item.id === target.task.id);
      if (!task) return [];
      const day = task.scheduledDate && task.scheduledDate > today ? task.scheduledDate : selectedDate < today ? today : selectedDate;
      return [
        { items: [
          { label: tr("Open"), icon: <PanelRight size={14} />, onSelect: () => setOpenTaskId(task.id) },
          { label: tr("Start focus"), icon: <Play size={14} />, onSelect: () => onStartControlWithTask(task) },
        ] },
        { items: [
          { label: tr("Find a time"), icon: <CalendarClock size={14} />, onSelect: () => { if (onFindTime(task.id, day)) setSelectedDate(day); else onNoRoom(); } },
          { label: tr("Choose a time"), icon: <Calendar size={14} />, onSelect: () => chooseTime(task) },
        ] },
        { items: [{ label: tr("Delete"), icon: <Trash2 size={14} />, danger: true, onSelect: () => onDeleteTask(task.id) }] },
      ];
    }
    const { date, start } = target;
    return [
      { items: [
        { label: tr("New event"), icon: <CalendarPlus size={14} />, onSelect: () => addAt(date, start, start + 60) },
        { label: tr("New task"), icon: <ListPlus size={14} />, onSelect: () => addAt(date, start, start + 60, { kind: 'task' }) },
      ] },
      { items: copied.current ? [{ label: tr("Paste"), icon: <ClipboardPaste size={14} />, onSelect: () => paste(date, start) }] : [] },
    ];
  };

  const handlers = {
    onOpen: (block: ScheduleBlock, event: MouseEvent<HTMLElement>) => {
      if (event.detail && isClickSuppressed()) return; // a drag just ended here
      event.currentTarget.focus({ preventScroll: true });
      openBlock(block, event.detail ? event.clientX : undefined);
    },
    onMenu: (block: ScheduleBlock, event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setSelected(block.id);
      setMenu({ target: { block }, at: { x: event.clientX, y: event.clientY } });
    },
    onGrab: startCardDrag,
    onSelect: setSelected,
  };
  /** The half hour under the pointer, or nothing when something else is there. */
  const emptyAt = (event: React.PointerEvent | MouseEvent) => {
    if ((event.target as HTMLElement).closest('[data-block]')) return null;
    const minutes = minutesFromClientY(event.clientY);
    const date = dateFromClientX(event.clientX);
    return minutes === null || !date ? null : { date, start: Math.max(0, Math.min(23 * 60, Math.floor(minutes / 30) * 30)) };
  };

  // What is being held or drawn, over the days so it stays in the hand while they turn.
  const ghosts = held
    ? held.away || held.allDay ? [] : [{ ...held, title: stripDateSuffix(held.title), color: colorOf(heldBlock), copy: held.altCopy, range: true }]
    : dragPreview ? [{ ...dragPreview, title: tr("New event"), color: 'var(--control-accent)', copy: false, range: true }]
    : draft ? [{ ...draft, color: draft.color || 'var(--control-accent)', copy: false, range: true }]
    : aimed.map(block => ({ ...blockSpan(block), date: block.date, title: stripDateSuffix(block.modeName), color: colorOf(block), copy: false, range: false }));

  return (
    <div className="planner control-scroll-under-toolbar flex-1 flex min-h-0 overflow-hidden select-none"
      onPointerMove={event => { pointer.current = (event.target as Element).closest('.planner-calendar') ? { x: event.clientX, y: event.clientY } : null; }}
      onPointerLeave={() => { pointer.current = null; }}
      onFocus={event => {
        // Cards and menus are drawn elsewhere, and leaving for them keeps the selection.
        if (event.currentTarget.contains(event.target) && !(event.target as Element).closest('[data-block]')) setSelected(null);
      }}>
      <TemporaryNotification feedback={syncFeedback} onDismiss={() => setSyncFeedback(null)} isDark={THEMES[theme].isDark} />

      <div className="planner-main">
        <header className="planner-head">
          <h1 className="control-page-title" aria-live="polite">{daysTitle(days, today)}</h1>
          <div className="planner-arrows" role="group" aria-label={tr("Date")}>
            <button type="button" className="control-icon-button" aria-label={week ? tr("Previous week") : tr("Previous day")} onClick={() => step(-1)}><ChevronLeft size={17} aria-hidden="true" /></button>
            <button type="button" className="control-quiet-button" onClick={() => { setSelectedDate(today); scrollToMinutes(now, true); }}>{tr("Today")}</button>
            <button type="button" className="control-icon-button" aria-label={week ? tr("Next week") : tr("Next day")} onClick={() => step(1)}><ChevronRight size={17} aria-hidden="true" /></button>
          </div>
          <LiquidSegmentedControl aria-label={tr("Planner view")} className="planner-view-switcher" segments={calendarViews()} value={view} onChange={setView} />
          <button type="button" id="planner-tools-button" className="control-icon-button" aria-label={tr("Planner tools")} title={tr("Planner tools")}
            aria-expanded={toolsOpen} aria-controls="planner-tools" onClick={() => setToolsOpen(open => !open)}><CalendarDays size={16} aria-hidden="true" /></button>
          <button type="button" className="control-icon-button" aria-label={calendarSyncing ? tr("Syncing…") : tr("Sync")} title={calendarSyncing ? tr("Syncing…") : tr("Sync")}
            aria-busy={calendarSyncing} disabled={calendarSyncing} onClick={() => void syncCalendar()}><RefreshCw size={15} aria-hidden="true" className={calendarSyncing ? 'motion-safe:animate-spin' : ''} /></button>
          {toolsOpen && <PlannerMonth shown={selectedDate} today={today} plans={plans} isDone={isDone} onPick={setSelectedDate} onClose={() => setToolsOpen(false)} />}
        </header>

        <div className="planner-calendar" data-calendar data-week={week || undefined} style={{ '--days': days.length } as CSSProperties}>
          <PlannerTop rowRef={rowRef} days={days} at={at} today={today} wholeDay={date => (plans[date]?.blocks ?? []).filter(block => block.allDay)}
            colorOf={colorOf} isDone={isDone} selected={selected} heldId={heldId}
            aimed={held?.allDay && !held.away ? { date: held.date, title: stripDateSuffix(held.title), color: colorOf(heldBlock) } : undefined}
            onOpenDay={date => { setSelectedDate(date); setView('day'); }} onAdd={date => { if (!isClickSuppressed()) addAt(date, 9 * 60, 10 * 60, { allDay: true }); }} {...handlers} />
          <div ref={gridScrollRef} data-drag-scroll className="planner-scroll">
            <div className="planner-hours" style={{ height: 24 * hourHeight, '--hour': `${hourHeight}px` } as CSSProperties}
              onPointerDown={event => { const place = emptyAt(event); if (place) startCreateDrag(event, place.date); }}
              onClick={event => { const place = emptyAt(event); if (place && !isClickSuppressed()) addAt(place.date, place.start, place.start + 60); }}
              onContextMenu={event => {
                const place = emptyAt(event);
                event.preventDefault();
                if (place) setMenu({ target: place, at: { x: event.clientX, y: event.clientY } });
              }}>
              {HOURS.map(hour => (
                <span key={hour} aria-hidden="true" data-near={showsToday && Math.abs(now - hour * 60) / 60 * hourHeight < 14 || undefined} style={{ top: hour * hourHeight }}>{formatTime12h(minutesToHHMM(hour * 60))}</span>
              ))}
              {showsToday && <span className="planner-now-time" style={{ top: minutesToY(now, 0, hourHeight) }}>{formatTime12h(minutesToHHMM(now))}</span>}
              {/* The days themselves. Hours stay put while they slide. */}
              <Turn key={view} at={at} className="planner-frame">
                <Glide rootRef={week ? weekEventsRef : dayEventsRef} order={[plans, !!dragPreview]} scene={`${view}-${days[0]}-${hourHeight}`} landing={landing} className="planner-days">
                  {columns.map(({ date, timed, layout, horizons }) => (
                    <div key={date} className="planner-day" data-quiet={isWeekend(date) || date < today || undefined}>
                      {recorded.get(date)?.map((item, index) => (
                        <i key={index} className="planner-recorded" title={item.title} style={{ top: minutesToY(item.start, 0, hourHeight), height: Math.max(8, item.minutes / 60 * hourHeight - 4), background: item.color }} />
                      ))}
                      {timed.map(block => {
                        const mode = modes.find(item => item.id === block.modeId);
                        return (
                          <PlannerBlock key={block.id} block={block} color={colorOf(block)} place={layout[block.id]} horizon={horizons.get(block.id)} hourHeight={hourHeight}
                            narrow={week} detail={week ? undefined : mode?.name} done={isDone(block)} held={heldId === block.id} selected={selected === block.id}
                            onStart={canStart(block) ? () => onStartBlockInTimer(block) : undefined} {...handlers} />
                        );
                      })}
                      {date === today && <div data-current-time={today} className="planner-now" style={{ top: minutesToY(now, 0, hourHeight) }} />}
                    </div>
                  ))}
                </Glide>
              </Turn>
              <div className="planner-frame planner-ghosts">
                {ghosts.map((ghost, index) => {
                  const column = days.indexOf(ghost.date);
                  const height = Math.max(24, (ghost.end - ghost.start) / 60 * hourHeight - GAP);
                  const from = formatTime12h(minutesToHHMM(ghost.start));
                  return column >= 0 && (
                    <div key={`ghost-${index}`} className="calendar-ghost" data-calendar-ghost data-small={height < 40 || undefined}
                      style={{ '--block': ghost.color, translate: `${column * 100}% ${minutesToY(ghost.start, 0, hourHeight)}px`, height } as CSSProperties}>
                      <b>{ghost.title}</b>
                      <small>{ghost.range && !week ? `${from} – ${formatTime12h(minutesToHHMM(ghost.end))}` : from}{ghost.copy ? tr(" · copy") : ''}</small>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      <PlannerToPlan sideRef={sideRef} tasks={toPlan} modes={modes} heldId={carriedId ?? undefined} openId={placing?.taskId ?? openTaskId ?? undefined}
        receiving={!!held?.away} open={!!openTask || !!(menu && 'task' in menu.target)}
        onCarry={carryTask} onOpen={chooseTime} onMenu={(task, point) => setMenu({ target: { task }, at: point })} />

      {placingTask && placing && (
        <CycleCard key={placing.taskId} task={placingTask} date={selectedDate} start={placing.start} plan={cyclePlanFor(placingTask, modes, placed)}
          modes={modes} modeFolders={modeFolders} onPreview={setAimed} onClose={() => setPlacing(null)}
          onAdd={added => persistBlocksForDate(selectedDate, [...blocks, ...added], { expectedTask: placingTask, placingCycles: true })} />
      )}
      {card && (
        <BlockCard key={card.target.block ? card.target.block.id : `${card.target.date}-${card.target.start}`} target={card.target} anchor={card.anchor}
          modes={modes} modeFolders={modeFolders} tasks={tasks} plans={plans} persistBlocksForDate={persistBlocksForDate}
          onDraft={setDraft} onClose={() => setCard(null)} />
      )}
      {openTask && (
        <TaskCard key={openTask.id} {...taskActions} anchor={taskAnchor(openTask)} task={openTask} tasks={tasks} modes={modes} modeFolders={modeFolders}
          googleTasks={googleStatus.tasks} today={today} onClose={() => setOpenTaskId(null)}
          onToggle={task => { onEditTask(task.id, { completed: !task.completed, completedAt: task.completed ? undefined : new Date().toISOString() }); }} />
      )}
      {menu && <Menu label={'block' in menu.target ? stripDateSuffix(menu.target.block.modeName) : 'task' in menu.target ? stripDateSuffix(menu.target.task.title) : tr("New event")}
        at={menu.at} groups={menuGroups(menu.target)} onClose={() => setMenu(null)} />}
      {held?.away && heldBlock && createPortal(
        <div className="carry-label" style={{ translate: `min(${held.away.x + 12}px, calc(100vw - 100% - 8px)) ${held.away.y - 14}px`, '--c': colorOf(heldBlock) } as CSSProperties} aria-hidden="true">
          <span>{stripDateSuffix(heldBlock.modeName)}</span><small>{language === 'ru' ? 'Без времени' : 'No time'}</small>
        </div>, document.body)}
    </div>
  );
};
