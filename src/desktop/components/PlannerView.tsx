import { language, locale, modeLabel, tr } from '../language';
import { TimePicker } from './TimePicker';
import { TemporaryNotification } from './TemporaryNotification';
import React, { useState, useEffect, useEffectEvent, useMemo, useRef } from 'react';
import { 
  Calendar as CalendarIcon, ChevronLeft, ChevronRight, Plus, Play, Trash2,
  CheckCircle2, Sparkles, X, Edit3,
  CalendarCheck, ListPlus, MoveRight,
  Layers, Target, FileText, Bell, RefreshCw
} from 'lucide-react';
import { StudyMode, ModeFolder, ControlSession, ThemeId, ScheduleBlock, ScheduleBlockKind, DayPlan, TaskItem } from '../types';
import { THEMES } from '../styles/themes';
import { DEFAULT_MODE_ID } from '../services/defaultData';
import { PlannerAllDay } from './PlannerAllDay';
import { DynamicIcon } from './DynamicIcon';
import { Glide, type Landing } from './Glide';
import { Turn } from './Turn';
import type { CardAnchor } from './Card';
import { BlockCard, type BlockDraft, type CardTarget } from './BlockCard';
import { CycleCard } from './CycleCard';
import './DayColumn.css';
import { stripDateSuffix } from '../services/taskTitles';
import { useTemporaryMessage } from '../hooks/useTemporaryMessage';
import { useModalFocus } from '../hooks/useModalFocus';
import {
  formatTime12h,
  hhmmToMinutes,
  layoutTimedBlocks,
  minutesToHHMM,
  minutesToY,
  snapDropMinutes,
  toLocalDateStr,
} from '../services/calendarGrid';
import { fitBlockToTiming, formatTiming, taskBlockName, taskTiming, timingFromBlock, timingWall, type TaskTiming } from '../services/taskTiming';
import { TaskTimeFields } from './TaskTimeFields';
import { ModeList } from './ModeList';
import { groupModesByFolder } from '../services/modeFolders';
import { blockKindOf, blockMirrorsTask, blockCanUseTimer } from '../services/scheduleBlockKind';
import { LiquidSegmentedControl, type LiquidSegment } from './LiquidSegmentedControl';
import { carry } from '../features/planner/carry';
import { useCalendarDrag } from '../features/planner/useCalendarDrag';
import { useCalendarViewport } from '../features/planner/useCalendarViewport';
import { endsTooEarly } from '../features/planner/eventTimes';
import { usePlannerClock } from '../features/planner/usePlannerClock';
import { blockSpan, cyclePlanFor, cycleTaskBlock, dropTask, freeTaskBlock, needsPlacing, placementsByTask } from '../features/planner/placeTask';
import { removeBlock } from '../features/planner/removeBlock';
import { usePlannerBlocks, type PlannerSaveOptions } from '../features/planner/usePlannerBlocks';
import { defaultGoogleTaskDestination } from '../services/googleTaskData';
import { googleSyncMessage, useGoogleSyncStatus } from '../services/googleSync';

type CalendarView = 'day' | 'week';

const calendarViews = (): readonly LiquidSegment<CalendarView>[] => [
  { value: 'day', label: tr("Day"), color: 'var(--control-planner-accent)' },
  { value: 'week', label: tr("Week"), color: 'var(--control-planner-accent)' },
];

interface PlannerViewProps {
  autoStartEnabled?: boolean;
  /** Day to open on. Today when missing. */
  initialDate?: string | null;
  onInitialDateHandled?: () => void;
  /** Controlled visibility for a host that drives its own pointer. */
  toolsOpen?: boolean;
  initialTaskId?: string | null;
  onInitialTaskHandled?: () => void;
  modes: StudyMode[];
  modeFolders?: ModeFolder[];
  sessions?: ControlSession[];
  plans: Record<string, DayPlan>;
  tasks?: TaskItem[];
  onSavePlan: (date: string, plan: DayPlan, options?: PlannerSaveOptions) => void;
  onOpenCalendarSettings: () => void;
  onStartBlockInTimer: (block: ScheduleBlock) => void;
  theme: ThemeId;
}

// Format 24h HH:mm to Apple-style 12h "9 AM" or "9:30 AM"
function formatTimeRange12h(startTime: string, endTime: string): string {
  return `${formatTime12h(startTime)} – ${formatTime12h(endTime)}`;
}

const EMPTY_DAY = { dateStr: '', dayNum: 0, isCurrentMonth: false, isToday: false, isSelected: false, hasBlocks: false };

export const PlannerView: React.FC<PlannerViewProps> = ({
  autoStartEnabled = true,
  initialDate,
  onInitialDateHandled,
  toolsOpen,
  initialTaskId,
  onInitialTaskHandled,
  modes,
  modeFolders,
  sessions,
  plans,
  tasks = [],
  onSavePlan,
  onOpenCalendarSettings,
  onStartBlockInTimer,
  theme,
}) => {
  const currentTheme = THEMES[theme];
  const isDark = currentTheme.isDark;

  const START_HOUR = 0;
  const END_HOUR = 24;
  const TOTAL_HOURS = END_HOUR - START_HOUR;
  // Horizontal breathing room for overlapping event columns (Apple Calendar
  // packs them tightly). Day view has more room than the narrow week columns.
  const DAY_EVENT_GAP_PX = 3;
  const WEEK_EVENT_GAP_PX = 2;
  // Readable minimum card height for *isolated* short events. It is only a
  // floor: a card is never allowed to grow past the next event that shares its
  // horizontal space, so packed short events stay inside their real slot.
  const DAY_MIN_EVENT_HEIGHT = 24;
  const WEEK_MIN_EVENT_HEIGHT = 20;

  const { date: todayStr, minutes: currentAbsMinutes } = usePlannerClock();
  const [selectedDate, setSelectedDate] = useState(initialDate || todayStr);

  // When the calendar day rolls over, follow it forward if the user was still
  // parked on the previous "today" (never yank them off a day they navigated to).
  const prevTodayRef = useRef(todayStr);
  useEffect(() => {
    const prev = prevTodayRef.current;
    if (prev !== todayStr) {
      prevTodayRef.current = todayStr;
      setSelectedDate((cur) => (cur === prev ? todayStr : cur));
    }
  }, [todayStr]);

  // View switch: 'day', 'week', or 'plan' (Markdown day plan)
  const [calendarView, setCalendarView] = useState<CalendarView>('day');

  // Sidebar visibility toggle
  const sidebarRef = useRef<HTMLElement>(null);
  const [sidebarOpen, setIsSidebarOpen] = useState(false);
  const isSidebarOpen = toolsOpen ?? sidebarOpen;
  const sidebarCloseTimeout = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(sidebarCloseTimeout.current), []);

  const openSidebar = () => {
    window.clearTimeout(sidebarCloseTimeout.current);
    setIsSidebarOpen(true);
  };

  const scheduleSidebarClose = () => {
    window.clearTimeout(sidebarCloseTimeout.current);
    // Give the pointer time to cross the gap between the button and panel.
    sidebarCloseTimeout.current = window.setTimeout(() => setIsSidebarOpen(false), 150);
  };

  const { blocks, persistBlocksForDate } = usePlannerBlocks({ plans, selectedDate, onSavePlan });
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

  // Mini Month Calendar state (for left sidebar)
  const [miniCalendarMonth, setMiniCalendarMonth] = useState<Date>(() => new Date(selectedDate + 'T00:00:00'));

  // The open card, and where a new block on it would go.
  const [card, setCard] = useState<{ target: CardTarget; anchor: CardAnchor } | null>(null);
  const [draft, setDraft] = useState<BlockDraft | null>(null);
  // Choosing when a backlog task happens.
  const [placing, setPlacing] = useState<{ taskId: string; start: number } | null>(null);
  const placingTask = tasks.find(task => task.id === placing?.taskId && !task.completed);

  const { gridScrollRef, hourHeight, hourHeightRef } = useCalendarViewport(calendarView);

  // Keep the mini month following date navigation.
  useEffect(() => {
    setMiniCalendarMonth(new Date(selectedDate + 'T00:00:00'));
  }, [selectedDate]);

  // A backlog task held over the grid, shown as the blocks it will become.
  const landing = useRef<Landing>(new Map());
  const cancelCarry = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelCarry.current?.(), []);
  const [aimed, setAimed] = useState<ScheduleBlock[]>([]);
  const openRangeModal = (date: string, start: number, end: number, allDay = false) =>
    setCard({ target: { date, start, end, allDay }, anchor: { selector: allDay ? '.planner-all-day' : '[data-calendar-ghost]' } });

  // Ticking a task off finishes its blocks here too.
  const finishedTasks = useMemo(() => new Set(tasks.filter(task => task.completed)
    .flatMap(task => task.sourceId ? [task.id, task.sourceId] : [task.id])), [tasks]);

  const isSelectedToday = selectedDate === todayStr;
  const todayTasks = useMemo(() => {
    return (plans[todayStr]?.blocks ?? [])
      .filter(blockMirrorsTask)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  }, [plans, todayStr]);

  // Calculate 7 days for the active week view (Monday to Sunday)
  const weekDaysInfo = useMemo(() => {
    const d = new Date(selectedDate + 'T00:00:00');
    const day = d.getDay();
    const diffToMonday = (day === 0 ? -6 : 1) - day;
    const monday = new Date(d);
    monday.setDate(d.getDate() + diffToMonday);

    const labels = [tr("MON"), tr("TUE"), tr("WED"), tr("THU"), tr("FRI"), tr("SAT"), tr("SUN")];
    return Array.from({ length: 7 }, (_, i) => {
      const cur = new Date(monday);
      cur.setDate(monday.getDate() + i);
      const curDateStr = toLocalDateStr(cur);
      return {
        dateStr: curDateStr,
        dayName: labels[i],
        dayNum: cur.getDate(),
        isToday: curDateStr === todayStr,
        isSelected: curDateStr === selectedDate,
      };
    });
  }, [selectedDate, todayStr]);

  const {
    dragPreview, dayEventsRef, weekEventsRef, minutesFromClientY, dateFromClientX,
    isClickSuppressed, startCardDrag, startCreateDrag,
  } = useCalendarDrag({
    calendarView, weekDaysInfo, hourHeightRef, selectedDate, plans, blocks,
    persistBlocksForDate, openRangeModal, scrollRef: gridScrollRef, landing,
  });

  // Calculate position of the live current-time indicator line (Apple Red).
  // Uses minutesToY — the exact same coordinate system as event cards and the
  // drag ghost — so the line always agrees with event edges.
  const currentTimeLineTop = minutesToY(currentAbsMinutes, START_HOUR, hourHeight);

  // Open Add Block pre-filled with clicked hour & date
  const handleSlotClick = (hour: number, minute: number = 0, targetDate: string = selectedDate) => {
    if (isClickSuppressed()) return; // a drag just ended here
    openRangeModal(targetDate, hour * 60 + minute, Math.min(END_HOUR * 60, (hour + 1) * 60 + minute));
  };

  const handleEditBlock = (block: ScheduleBlock, e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.detail && isClickSuppressed()) return; // a drag just ended here
    openBlockEditor(block, e.detail ? e.clientX : undefined);
  };
  const openBlockEditor = (block: ScheduleBlock, x?: number) => setCard({
    target: { block }, anchor: { selector: block.allDay ? '.planner-all-day' : `[data-glide="${CSS.escape(block.id)}"]`, x },
  });

  const handleDeleteBlock = (block: ScheduleBlock, e: React.MouseEvent) => {
    e.stopPropagation();
    removeBlock(block, plans, persistBlocksForDate);
  };

  const placedByTask = useMemo(() => placementsByTask(Object.values(plans).flatMap(plan => plan.blocks)), [plans]);
  const taskCyclePlan = (task: TaskItem) => cyclePlanFor(task, modes, placedByTask);
  const unscheduledTasks = tasks.filter(task => needsPlacing(task, modes, placedByTask));

  // Quick schedule: opens the cycle picker pre-filled for this task (name,
  // mode, remaining cycles) so each cycle becomes its own movable block.
  const handleScheduleTask = (task: TaskItem) => {
    if (task.source === 'calendar') {
      setSyncFeedback({ message: tr("That task is already on the calendar."), type: 'info' });
      return;
    }
    const taskMode = task.modeId ? modes.find((m) => m.id === task.modeId) : undefined;
    const timing = taskTiming(task, modes);
    const duration = taskMode ? timing.work : timingWall(timing);
    const plan = taskCyclePlan(task);
    if (!plan.remaining || (!taskMode && plan.hasFreeBlock)) {
      setSyncFeedback({ message: tr("That task is already scheduled."), type: 'info' });
      return;
    }
    const targetDate = task.scheduledDate || selectedDate;

    // Find first free slot after 09:00 as the suggested first cycle start.
    let candidateStartMins = 9 * 60;
    const sorted = (plans[targetDate]?.blocks ?? []).filter(block => !block.allDay)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
    for (const b of sorted) {
      const [bStartH, bStartM] = b.startTime.split(':').map(Number);
      const [bEndH, bEndM] = b.endTime.split(':').map(Number);
      const bStart = bStartH * 60 + bStartM;
      const bEnd = bEndH * 60 + bEndM;
      if (candidateStartMins + duration <= bStart) break;
      if (candidateStartMins < bEnd) candidateStartMins = bEnd + 10;
    }
    if (candidateStartMins > 24 * 60 - duration) candidateStartMins = 9 * 60;

    if (task.scheduledDate) setSelectedDate(task.scheduledDate);
    const wanted = !placedByTask.has(task.id) && task.scheduledTime ? hhmmToMinutes(task.scheduledTime) : candidateStartMins;
    setPlacing({ taskId: task.id, start: wanted });
    const scroller = gridScrollRef.current;
    if (scroller) scroller.scrollTop = minutesToY(wanted, START_HOUR, hourHeightRef.current) - scroller.clientHeight / 3;
  };

  // Drag a backlog task onto the grid. It lands exactly where its preview is;
  // the + button opens the picker for anything more detailed.
  const startTaskCarry = (event: React.PointerEvent<HTMLDivElement>, task: TaskItem) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    let placed: ScheduleBlock[] = [];
    const aim = (x: number, y: number) => {
      const box = gridScrollRef.current?.getBoundingClientRect();
      const minutes = minutesFromClientY(y);
      const date = dateFromClientX(x);
      const overTools = !!sidebarRef.current?.contains(document.elementFromPoint(x, y));
      placed = !box || minutes === null || !date || overTools || x < box.left || x > box.right || y < box.top || y > box.bottom
        ? [] : dropTask(task, date, snapDropMinutes(minutes - 8), plansRef.current, modes).blocks;
      const next = placed;
      setAimed(current => current.map(block => block.date + block.startTime).join() === next.map(block => block.date + block.startTime).join() ? current : next);
      return placed.length > 0;
    };
    cancelCarry.current?.();
    cancelCarry.current = carry(event, {
      label: stripDateSuffix(task.title),
      color: modes.find(mode => mode.id === task.modeId)?.color,
      onStart: () => {},
      onMove: aim,
      onEnd: point => {
        if (point) aim(point.x, point.y);
        cancelCarry.current = null;
        setAimed([]);
        if (!point || !placed.length) return;
        const ghosts = gridScrollRef.current?.querySelectorAll('[data-calendar-ghost]');
        placed.forEach((block, index) => { if (ghosts?.[index]) landing.current.set(block.id, ghosts[index].getBoundingClientRect()); });
        const date = placed[0].date;
        persistBlocksForDate(date, [...(plansRef.current[date]?.blocks ?? []), ...placed], { expectedTask: task, placingCycles: true });
      },
    });
  };
  const plansRef = useRef(plans);
  plansRef.current = plans;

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
    const task = tasks.find((item) => item.id === initialTaskId && !item.completed);
    if (task) handleScheduleTask(task);
    onInitialTaskHandled?.();
    // The request is consumed once; subsequent planner edits must not reopen it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTaskId]);

  // Generate hour slots array: [6, 7, 8, ... 22]
  const hourSlots = Array.from({ length: TOTAL_HOURS }, (_, i) => START_HOUR + i);

  // Mini Month Calendar computation for sidebar
  const miniCalendarDays = useMemo(() => {
    const year = miniCalendarMonth.getFullYear();
    const month = miniCalendarMonth.getMonth();

    const firstDayIndex = new Date(year, month, 1).getDay(); // 0 is Sun
    const totalDaysInMonth = new Date(year, month + 1, 0).getDate();

    const cells: { dateStr: string; dayNum: number; isCurrentMonth: boolean; isToday: boolean; isSelected: boolean; hasBlocks: boolean }[] = [];

    // Empty lead cells
    for (let i = 0; i < firstDayIndex; i++) {
      cells.push(EMPTY_DAY);
    }

    // Days in current month
    for (let d = 1; d <= totalDaysInMonth; d++) {
      const dStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dayPlan = plans[dStr];
      const hasPlanBlocks = (dayPlan?.blocks?.length || 0) > 0;
      cells.push({
        dateStr: dStr,
        dayNum: d,
        isCurrentMonth: true,
        isToday: dStr === todayStr,
        isSelected: dStr === selectedDate,
        hasBlocks: hasPlanBlocks,
      });
    }

    // Always six weeks, so nothing below moves between a short month and a long one.
    while (cells.length < 42) cells.push(EMPTY_DAY);

    return cells;
  }, [miniCalendarMonth, plans, todayStr, selectedDate]);

  // Mini Month Navigation
  const handlePrevMiniMonth = () => {
    setMiniCalendarMonth(new Date(miniCalendarMonth.getFullYear(), miniCalendarMonth.getMonth() - 1, 1));
  };
  const handleNextMiniMonth = () => {
    setMiniCalendarMonth(new Date(miniCalendarMonth.getFullYear(), miniCalendarMonth.getMonth() + 1, 1));
  };

  // Reuse the visible week's wall-clock times across zoom and day changes.
  const weekStart = weekDaysInfo[0].dateStr;
  const recordedByDay = useMemo(() => {
    const map = new Map<string, { startMins: number; mins: number; title: string; color: string }[]>();
    const firstDay = new Date(weekStart + 'T00:00:00');
    const from = firstDay.getTime();
    const until = firstDay.setDate(firstDay.getDate() + 7);
    for (const s of sessions || []) {
      if (s.status !== 'completed' || !s.startTime || !s.endTime) continue;
      const timestamp = Date.parse(s.startTime);
      if (!(timestamp >= from && timestamp < until)) continue;
      const start = new Date(timestamp);
      const end = new Date(s.endTime);
      if (Number.isNaN(end.getTime()) || end <= start) continue;
      const key = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
      const startMins = start.getHours() * 60 + start.getMinutes();
      const mins = Math.max(10, Math.round((end.getTime() - start.getTime()) / 60000));
      const list = map.get(key) || [];
      list.push({
        startMins, mins,
        title: `${s.modeName} · ${s.actualWorkMinutes}m recorded`,
        color: modes.find((m) => m.id === s.modeId)?.color || currentTheme.accent,
      });
      map.set(key, list);
    }
    return map;
  }, [sessions, weekStart, modes, currentTheme.accent]);

  // Side-by-side cascade lanes for overlapping grid events (day view).
  // All-day events stay outside the timed grid: a 00:00–
  // 23:59 block would otherwise cover the whole day and force everything
  // into one cascade cluster.
  const allDayItems = calendarView === 'week'
    ? weekDaysInfo.flatMap(({ dateStr, dayName, dayNum }) => (plans[dateStr]?.blocks ?? [])
      .filter(block => block.allDay)
      .map(block => ({ block, dayLabel: `${dayName} ${dayNum}` })))
    : blocks.filter(block => block.allDay).map(block => ({ block }));
  const columns = useMemo(() => {
    const dates = calendarView === 'day' ? [selectedDate] : weekDaysInfo.map(day => day.dateStr);
    return Object.fromEntries(dates.map(date => [date, layoutTimedBlocks(plans[date]?.blocks ?? [])]));
  }, [calendarView, selectedDate, weekDaysInfo, plans]);
  const day = columns[selectedDate];

  // Moving through days and weeks.
  const showsToday = calendarView === 'day' ? isSelectedToday : weekDaysInfo.some(item => item.isToday);
  const dayNumber = Math.round(Date.parse(`${selectedDate}T00:00:00Z`) / 86_400_000);
  const weekNumber = Math.round(Date.parse(`${weekStart}T00:00:00Z`) / 604_800_000);
  const dateTitle = (() => {
    const label = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T00:00:00`).toLocaleDateString(locale(), options);
    return calendarView === 'day' ? label(selectedDate, { weekday: 'short', month: 'short', day: 'numeric' })
      : `${label(weekStart, { month: 'short', day: 'numeric' })} – ${label(weekDaysInfo[6].dateStr, { month: 'short', day: 'numeric' })}`;
  })();
  const step = (direction: 1 | -1) => setSelectedDate(current => {
    const date = new Date(`${current}T00:00:00`);
    date.setDate(date.getDate() + direction * (calendarView === 'day' ? 1 : 7));
    return toLocalDateStr(date);
  });
  const handleArrowKey = useEffectEvent((event: KeyboardEvent) => {
    const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!direction || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const target = event.target as Element;
    if (document.querySelector('[role="dialog"]') || target.closest?.('input, select, textarea, #planner-sidebar')) return;
    // Tabs move with the arrows for keyboard users. After a mouse click, the arrows belong to the calendar.
    if (target.closest?.('.liquid-segmented') && !target.hasAttribute('data-pointer-focus')) return;
    event.preventDefault();
    event.stopPropagation();
    step(direction);
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleArrowKey(event);
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
  // What is being held, drawn where it will land.
  const renderGhosts = (date: string) => {
    const held = dragPreview?.date === date ? dragPreview : null;
    const heldBlock = held?.blockId ? Object.values(plans).flatMap(plan => plan.blocks).find(block => block.id === held.blockId) : undefined;
    const colorOf = (block?: ScheduleBlock) => block?.modeColor || modes.find(mode => mode.id === block?.modeId)?.color || currentTheme.accent;
    const ghosts = held
      ? [{ start: held.start, end: held.end, title: held.mode === 'create' ? tr("New task") : stripDateSuffix(held.title), color: colorOf(heldBlock), copy: held.altCopy, range: true }]
      : draft?.date === date ? [{ ...draft, color: draft.color || currentTheme.accent, copy: false, range: true }]
      : aimed.filter(block => block.date === date).map(block => ({
        ...blockSpan(block), title: stripDateSuffix(block.modeName), color: colorOf(block), copy: false, range: false,
      }));
    const heightOf = (ghost: { start: number; end: number }) => Math.max(24, (ghost.end - ghost.start) / 60 * hourHeight - DAY_EVENT_GAP_PX);
    return ghosts.map((ghost, index) => (
      <div
        key={`ghost-${index}`} className="calendar-ghost" data-calendar-ghost data-small={heightOf(ghost) < 40 || undefined}
        style={{
          '--block': ghost.color, translate: `0 ${minutesToY(ghost.start, START_HOUR, hourHeight)}px`,
          height: heightOf(ghost),
        } as React.CSSProperties}
      >
        <b>{ghost.title}</b>
        <small>{ghost.range ? formatTimeRange12h(minutesToHHMM(ghost.start), minutesToHHMM(ghost.end)) : formatTime12h(minutesToHHMM(ghost.start))}{ghost.copy ? tr(" · copy") : ''}</small>
      </div>
    ));
  };
  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden select-none">
      <TemporaryNotification feedback={syncFeedback} onDismiss={() => setSyncFeedback(null)} isDark={isDark} />

      <div className="relative isolate flex-1 min-h-0 flex flex-col overflow-hidden">
        <div
          className="absolute left-0 top-0 bottom-0 w-3 z-30"
          onMouseEnter={openSidebar}
          onMouseLeave={scheduleSidebarClose}
          aria-hidden="true"
        />
        <div className="planner-toolbar">
          <div className="planner-toolbar-start">
          <button
            type="button"
            id="planner-tools-button"
            aria-label={tr("Planner tools")}
            aria-controls="planner-sidebar"
            aria-expanded={isSidebarOpen}
            title={tr("Planner tools")}
            onMouseEnter={openSidebar}
            onMouseLeave={scheduleSidebarClose}
            onFocus={openSidebar}
            onBlur={(event) => {
              if (!event.relatedTarget?.closest('#planner-sidebar')) setIsSidebarOpen(false);
            }}
            onClick={(event) => {
              openSidebar();
              if (event.detail === 0) requestAnimationFrame(() => sidebarRef.current?.focus());
            }}
            className="control-pill planner-action justify-self-start"
          >
            <CalendarCheck className="w-3.5 h-3.5 text-sky-400" />
            <span className="planner-tools-label">{tr("Planner tools")}</span>
            {unscheduledTasks.length > 0 && (
              <span className="min-w-4 rounded-full bg-sky-500/20 px-1 text-center text-[10px] font-mono text-sky-400">
                {unscheduledTasks.length}
              </span>
            )}
          </button>
          <div className="control-pill planner-dates" role="group" aria-label={tr("Date")}>
            <button type="button" aria-label={calendarView === 'day' ? tr("Previous day") : tr("Previous week")} onClick={() => step(-1)}><ChevronLeft aria-hidden="true" className="size-4" /></button>
            <span aria-live="polite">{dateTitle}</span>
            <button type="button" aria-label={calendarView === 'day' ? tr("Next day") : tr("Next week")} onClick={() => step(1)}><ChevronRight aria-hidden="true" className="size-4" /></button>
          </div>
          {!showsToday && <button type="button" className="control-pill planner-action" onClick={() => setSelectedDate(todayStr)}>{tr("Today")}</button>}
          </div>
          <LiquidSegmentedControl
            aria-label={tr("Planner view")}
            className="planner-view-switcher"
            segments={calendarViews()}
            value={calendarView}
            onChange={setCalendarView}
          />
          <button
            type="button"
            className="control-pill planner-action justify-self-end"
            aria-busy={calendarSyncing}
            disabled={calendarSyncing}
            onClick={() => void syncCalendar()}
          >
            <RefreshCw aria-hidden="true" className={`w-3.5 h-3.5 text-sky-400 ${calendarSyncing ? 'motion-safe:animate-spin' : ''}`} />
            {calendarSyncing ? tr("Syncing…") : tr("Sync")}
          </button>
        </div>

        {calendarView === 'week' && (
              <div
                className="absolute bottom-13 left-0 right-0 z-30 flex pointer-events-none"
              >
                {/* Gutter spacer */}
                <div className="w-16 shrink-0" />

                {/* 7 Columns Header */}
                <Turn at={weekNumber} className="relative h-12 flex-1">
                <div className="absolute inset-0 grid grid-cols-7">
                  {weekDaysInfo.map((col) => (
                    <div
                      key={col.dateStr}
                      role="button"
                      tabIndex={0}
                      aria-label={new Date(col.dateStr + 'T00:00:00').toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' })}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setSelectedDate(col.dateStr);
                          setCalendarView('day');
                        }
                      }}
                      onClick={() => {
                        setSelectedDate(col.dateStr);
                        setCalendarView('day');
                      }}
                      className="py-1 text-center flex flex-col items-center justify-center gap-0.5 cursor-pointer pointer-events-auto"
                    >
                      <span className="text-[10px] font-semibold" style={{ color: currentTheme.textSecondary }}>
                        {col.dayName}
                      </span>
                      <span
                        className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold ${
                          col.isToday
                            ? 'bg-[#d92d20] text-white shadow-sm'
                            : col.isSelected
                            ? 'bg-sky-700 text-white'
                            : ''
                        }`}
                        style={{ color: col.isToday || col.isSelected ? '#ffffff' : currentTheme.textPrimary }}
                      >
                        {col.dayNum}
                      </span>
                    </div>
                  ))}
                </div>
                </Turn>
              </div>

        )}

        {isSidebarOpen && (
          <aside
            id="planner-sidebar"
            ref={sidebarRef}
            tabIndex={-1}
            aria-label={tr("Planner tools")}
            onMouseEnter={openSidebar}
            onMouseLeave={scheduleSidebarClose}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget?.id !== 'planner-tools-button') {
                setIsSidebarOpen(false);
              }
            }}
            className="absolute z-50 left-[var(--control-toolbar-inset)] top-[var(--control-toolbar-height)] w-64 max-h-[calc(100%_-_4rem)] overflow-y-auto ui-radius-control border p-3 space-y-4 shadow-xl"
            style={{
              backgroundColor: currentTheme.bgCard,
              borderColor: currentTheme.border,
            }}
          >
            {todayTasks.length > 0 && (
              <section>
                <h2 className="mb-1.5 text-xs font-semibold">{tr("Today’s schedule")}</h2>
                <ul className="space-y-1.5">
                  {todayTasks.map((block) => {
                    const title = stripDateSuffix(block.modeName);
                    return (
                      <li key={block.id} className="flex items-baseline justify-between gap-2 text-xs">
                        <span className={`min-w-0 truncate ${finishedTasks.has(block.taskId ?? block.id) || block.status === 'completed' ? 'line-through opacity-60' : ''}`} title={title}>{title}</span>
                        <span className="shrink-0 text-[10px] tabular-nums" style={{ color: currentTheme.textSecondary }}>
                          {block.allDay ? tr("All day") : formatTime12h(block.startTime)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span 
                  className="text-xs font-bold tracking-tight"
                  style={{ color: currentTheme.textPrimary }}
                >
                  {miniCalendarMonth.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })}
                </span>
                <div className="flex items-center space-x-1">
                  <button
                    type="button"
                    aria-label={tr("Previous month")}
                    onClick={handlePrevMiniMonth}
                    className="p-1 ui-radius-control cursor-pointer"
                    style={{ color: currentTheme.textSecondary }}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={tr("Next month")}
                    onClick={handleNextMiniMonth}
                    className="p-1 ui-radius-control cursor-pointer"
                    style={{ color: currentTheme.textSecondary }}
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Weekday headers: S M T W T F S */}
              <div className="grid grid-cols-7 text-center text-[10px] font-mono font-bold">
                {(locale() === 'ru-RU' ? ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'] : ['S', 'M', 'T', 'W', 'T', 'F', 'S']).map((day, idx) => (
                  <div key={idx}>{day}</div>
                ))}
              </div>

              {/* Days grid */}
              <div className="grid grid-cols-7 gap-y-1 text-center text-xs">
                {miniCalendarDays.map((cell, idx) => {
                  if (!cell.isCurrentMonth) {
                    return <div key={idx} className="h-6" />;
                  }
                  return (
                    <button
                      key={idx}
                      onClick={() => setSelectedDate(cell.dateStr)}
                      aria-label={new Date(`${cell.dateStr}T00:00:00`).toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric' })}
                      aria-current={cell.isSelected ? 'date' : undefined}
                      className={`h-6 w-6 mx-auto rounded-full flex flex-col items-center justify-center relative cursor-pointer ${
                        cell.isToday
                          ? 'bg-[#d92d20] text-white font-bold shadow-sm'
                          : cell.isSelected
                          ? 'bg-sky-700 text-white font-bold shadow-sm'
                          : ''
                      }`}
                      style={{
                        color: cell.isToday || cell.isSelected ? '#ffffff' : currentTheme.textPrimary,
                      }}
                    >
                      <span className="text-[11px] leading-none">{cell.dayNum}</span>
                      {cell.hasBlocks && !cell.isToday && !cell.isSelected && (
                        <span className="w-1 h-1 rounded-full bg-sky-400 absolute bottom-0.5" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span 
                  className="text-[10px] font-mono uppercase tracking-wider font-bold flex items-center space-x-1.5"
                  style={{ color: currentTheme.textMuted }}
                >
                  <CalendarCheck className="w-3.5 h-3.5 text-sky-400" />
                  <span>{tr("Tasks Backlog")}</span>
                </span>
                <span className="text-[10px] font-mono">
                  {unscheduledTasks.length}
                </span>
              </div>

              <div className="space-y-2 pr-1">
                {unscheduledTasks.map((t) => {
                  const tMode = modes.find((m) => m.id === t.modeId) || modes[0];
                  return (
                    <div
                      key={t.id}
                      data-backlog-task={t.id}
                      onPointerDown={(event) => startTaskCarry(event, t)}
                      className="p-2.5 ui-radius-panel liquid-glass-card border flex items-center justify-between group transition-all cursor-grab active:cursor-grabbing"
                      title={tr("Drag onto the calendar to choose a time")}
                    >
                      <div className="flex-1 min-w-0 pr-2">
                        <span
                          className="text-xs font-semibold truncate block"
                          style={{ color: currentTheme.textPrimary }}
                        >
                          {t.title}
                        </span>
                        <span
                          className="text-[10px] font-mono block"
                          style={{ color: `color-mix(in srgb, ${tMode.color || currentTheme.accent} 45%, ${currentTheme.textPrimary})` }}
                        >
                          {modeLabel(tMode)} · {tMode.blocklist.length + (tMode.blockedApps?.length || 0)} {language === 'ru' ? 'заблокировано' : 'blocked'}
                          {(() => {
                            const plan = taskCyclePlan(t);
                            if (plan.total <= 1) return null;
                            return (
                              <span className="text-sky-400">
                                {' '}· {plan.remaining} {plan.remaining === 1 ? 'cycle' : 'cycles'} left
                                {plan.done > 0 ? ` (${plan.done}/${plan.total} done)` : ''}
                              </span>
                            );
                          })()}
                        </span>
                      </div>

                      <button
                        onClick={() => handleScheduleTask(t)}
                        className="p-1.5 ui-radius-control bg-sky-500/15 text-sky-400 text-[11px] font-bold cursor-pointer shrink-0 opacity-80 group-hover:opacity-100"
                        title={tr("Arrange this task's cycles in the day (one movable block per cycle)")}
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}

                {unscheduledTasks.length === 0 && (
                  <div
                    className="text-center py-2 text-xs font-medium space-y-1"
                    style={{ color: currentTheme.textMuted }}
                  >
                    <Sparkles className="w-5 h-5 mx-auto text-emerald-400 opacity-60 mb-2" />
                    <span>{tr("All tasks scheduled!")}</span>
                  </div>
                )}
              </div>
            </div>
          </aside>
        )}

        {/* Calendar grid */}
        <div 
          ref={gridScrollRef}
          data-drag-scroll
          className="flex-1 min-h-0 overflow-y-auto relative flex flex-col"
          style={{
            backgroundColor: isDark ? 'rgba(6, 8, 14, 0.65)' : 'rgba(248, 250, 252, 0.65)',
          }}
        >
          {/* =========================================================================
              VIEW 1: DAY VIEW (Apple Calendar Hourly Timeline)
              ========================================================================= */}
          {calendarView === 'day' && (
            <>
            <div 
              className="relative w-full shrink-0"
              style={{ height: `${TOTAL_HOURS * hourHeight}px` }}
            >
              {/* Horizontal Hour Rows */}
              {hourSlots.map((hour, idx) => {
                const timeLabel = formatTime12h(`${String(hour).padStart(2, '0')}:00`);
                return (
                  <div
                    key={hour}
                    className="absolute w-full flex items-start group"
                    style={{
                      top: `${idx * hourHeight}px`,
                      height: `${hourHeight}px`,
                    }}
                    onClick={() => handleSlotClick(hour, 0, selectedDate)}
                  >
                    {/* Left Apple Hour Label */}
                    <div
                      className={`w-16 sm:w-20 pr-3 text-right text-[11px] font-medium select-none shrink-0 ${idx ? '-mt-2' : ''}`}
                      style={{ color: currentTheme.textMuted }}
                    >
                      {timeLabel}
                    </div>

                    {/* Grid Area with Hairline Borders */}
                    <div
                      className="flex-1 h-full border-t relative cursor-pointer hover:bg-current/5 active:bg-current/10 transition-colors"
                      style={{ borderColor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.06)' }}
                      onPointerDown={(e) => startCreateDrag(e, selectedDate)}
                    >
                      {/* Subtle 30-minute dashed separator */}
                      <div
                        className="absolute w-full top-1/2 border-t border-dashed pointer-events-none"
                        style={{ borderColor: isDark ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.035)' }}
                      />
                    </div>
                  </div>
                );
              })}

              {/* The day itself. Hours stay put while it slides. */}
              <Turn at={dayNumber} className="absolute top-0 left-16 sm:left-20 right-0 bottom-0 pointer-events-none">
              {isSelectedToday && (
                <div data-current-time={todayStr} className="planner-now" style={{ top: `${currentTimeLineTop}px` }}>
                  <span className="animate-ping" /><span />
                </div>
              )}

              {/* Scheduled Event Cards (Day View) */}
              <Glide rootRef={dayEventsRef} order={[plans, !!dragPreview]} scene={`day-${selectedDate}-${hourHeight}`} landing={landing} className="absolute inset-0 right-4 pointer-events-none">
                {day.timed.map((block) => {
                  const [sH, sM] = block.startTime.split(':').map(Number);
                  const [eH, eM] = block.endTime.split(':').map(Number);

                  const startAbsMins = sH * 60 + (sM || 0);
                  const endAbsMins = eH * 60 + (eM || 0);
                  const effectiveEnd = endAbsMins < startAbsMins ? 24 * 60 : endAbsMins;
                  const durationMins = Math.max(20, effectiveEnd - startAbsMins);

                  const top = minutesToY(startAbsMins, START_HOUR, hourHeight);
                  // Height follows the real duration, with a readable floor for
                  // isolated short events — but the floor is capped at the next
                  // event sharing this card's horizontal space, so a short block
                  // can never grow into the one below it.
                  const naturalHeight = (durationMins / 60) * hourHeight - DAY_EVENT_GAP_PX;
                  const horizon = day.horizons.get(block.id) ?? 24 * 60;
                  const horizonHeight = ((horizon - startAbsMins) / 60) * hourHeight - DAY_EVENT_GAP_PX;
                  const height = Math.max(2, Math.min(Math.max(DAY_MIN_EVENT_HEIGHT, naturalHeight), horizonHeight));

                  const mode = modes.find((m) => m.id === block.modeId);
                  const kind = blockKindOf(block);
                  const canStart = kind === 'task' && block.timerEnabled !== false;
                  const blockColor = block.modeColor || mode?.color || currentTheme.accent;
                  const place = day.layout[block.id] || { left: 0, width: 1, lane: 0, span: 1, lanes: 1 };
                  const narrow = place.width < 1;
                  const compact = height < 52;
                  // Per-cycle progress for task-linked blocks: "cycle x of z"
                  // plus a done state once the task has credited that cycle.
                  const cycleTask = block.taskId ? (tasks || []).find((t) => t.id === block.taskId) : null;
                  const cycleDone =
                    finishedTasks.has(block.taskId ?? block.id) || block.status === 'completed' ||
                    (block.cycleIndex != null && (cycleTask?.cyclesCompleted || 0) >= (block.cycleIndex || 0));
                  const blockLabel =
                    kind === 'reminder'
                      ? tr("Reminder")
                      : kind === 'event'
                        ? tr("Event")
                        : block.cycleIndex != null
                          ? `Cycle ${block.cycleIndex}${block.cyclesTotal ? `/${block.cyclesTotal}` : ''}${cycleDone ? ' ✓' : ''}`
                          : mode
                            ? `${mode.name} · ${block.cycles || 1} ${block.cycles === 1 ? 'cycle' : 'cycles'}`
                            : tr("Planned task");
                  const statusLabel = cycleDone && block.cycleIndex == null ? `${blockLabel} ✓` : blockLabel;
                  // Title, time and a separate label row need 78px; shorter
                  // cards (a default one-hour block) put the label by the time.
                  const labelRow = height >= 78;
                  // Apple-style expanding columns: left/width are fractions of the
                  // day column, so overlapped events sit side by side and spring
                  // back to full width once their neighbours have ended.
                  const cardLeft = `calc(${(place.left * 100).toFixed(4)}% + ${DAY_EVENT_GAP_PX}px)`;
                  const cardWidth = `calc(${(place.width * 100).toFixed(4)}% - ${DAY_EVENT_GAP_PX * 2}px)`;

                  return (
                    <div
                      key={block.id}
                      role="group"
                      data-glide={block.id}
                      data-glide-width
                      aria-label={stripDateSuffix(block.modeName)}
                      onClick={(e) => handleEditBlock(block, e)}
                      onPointerDown={(e) => startCardDrag(e, block, 'move')}
                      className={`absolute ui-radius-control ${compact ? 'px-1.5 py-0.5' : narrow ? 'p-1.5' : 'p-2.5'} pointer-events-auto hover:z-20 cursor-grab active:cursor-grabbing group flex flex-col justify-between overflow-hidden`}
                      style={{
                        top: `${top}px`,
                        height: `${height}px`,
                        left: cardLeft,
                        width: cardWidth,
                        backgroundColor: isDark ? `${blockColor}22` : `${blockColor}15`,
                        boxShadow: `inset 3px 0 0 0 ${blockColor}`,
                        opacity: dragPreview?.blockId === block.id && dragPreview.mode !== 'create' ? 0.35 : cycleDone ? 0.6 : 1,
                      }}
                      title={cycleDone ? tr("Done — click to edit") : tr("Drag to move · Alt-drag to copy · edit on click")}
                    >
                      {/* Mouse clicks and drags use the card; this is its keyboard target. */}
                      <button type="button" aria-label={`Edit ${stripDateSuffix(block.modeName)}, ${formatTimeRange12h(block.startTime, block.endTime)}`}
                        className="absolute inset-0 z-10 ui-radius-control pointer-events-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--control-accent)" />
                      {compact ? (
                        <>
                          {/* Compact single line: time stays visible on short events */}
                          <div className="flex items-center gap-1.5 h-full min-w-0">
                            <span
                              className="text-[10px] font-mono font-semibold shrink-0"
                              style={{ color: currentTheme.textSecondary }}
                            >
                              {formatTime12h(block.startTime)}
                            </span>
                            <span
                              className="text-[11px] font-bold truncate tracking-tight"
                              style={{ color: currentTheme.textPrimary }}
                            >
                              {stripDateSuffix(block.modeName)}
                            </span>
                          </div>
                          {/* Hover actions overlay (no room in flow) */}
                          <div
                            className="absolute right-1 top-1/2 -translate-y-1/2 flex opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 items-center gap-0.5 ui-radius-control p-0.5 z-10"
                            style={{ backgroundColor: isDark ? 'rgba(6,8,14,0.75)' : 'rgba(255,255,255,0.88)' }}
                          >
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!canStart) return;
                                onStartBlockInTimer(block);
                              }}
                              disabled={!canStart}
                              className={`p-1 ui-radius-control shadow-sm ${
                                !canStart
                                  ? 'bg-white/5 text-current opacity-30 cursor-not-allowed'
                                  : 'bg-emerald-500/20 text-emerald-400 cursor-pointer'
                              }`}
                              title={
                                kind !== 'task'
                                  ? tr("Calendar-only entry — no timer runs")
                                  : block.timerEnabled === false
                                    ? tr("Timer is disabled for this session (template setting)")
                                    : tr("Start Control Session Now")
                              }
                            >
                              <Play className="w-2.5 h-2.5 fill-current" />
                            </button>
                            <button
                              onClick={(e) => handleDeleteBlock(block, e)}
                              className="p-1 ui-radius-control text-rose-400 cursor-pointer"
                              title={tr("Delete Block")}
                            >
                              <Trash2 className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        </>
                      ) : (
                      /* Block Header */
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center space-x-1.5">
                            {kind === 'reminder' ? (
                              <Bell className="w-3.5 h-3.5 shrink-0" style={{ color: blockColor }} />
                            ) : kind === 'event' ? (
                              <CalendarIcon className="w-3.5 h-3.5 shrink-0" style={{ color: blockColor }} />
                            ) : block.modeIcon || mode ? (
                              <DynamicIcon name={block.modeIcon || mode!.icon || 'Shield'} className="w-3.5 h-3.5" style={{ color: blockColor }} />
                            ) : (
                              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: blockColor }} />
                            )}
                            <span
                              className="text-xs font-bold truncate tracking-tight"
                              style={{ color: currentTheme.textPrimary }}
                            >
                              {stripDateSuffix(block.modeName)}
                            </span>
                          </div>
                          <span
                            className="text-[10px] font-mono block truncate font-semibold mt-0.5"
                            style={{ color: currentTheme.textSecondary }}
                          >
                            {formatTimeRange12h(block.startTime, block.endTime)} ({durationMins}{tr("m)")}{kind !== 'event' && !labelRow && !narrow && ` · ${statusLabel}`}
                          </span>
                        </div>

                        {/* Hover Quick Action Buttons */}
                        <div className="flex items-center space-x-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!canStart) return;
                              onStartBlockInTimer(block);
                            }}
                            disabled={!canStart}
                            className={`p-1.5 ui-radius-control shadow-sm ${
                              !canStart
                                ? 'bg-white/5 text-current opacity-30 cursor-not-allowed'
                                : 'bg-emerald-500/20 text-emerald-400 cursor-pointer'
                            }`}
                            title={
                              kind !== 'task'
                                ? tr("Calendar-only entry — no timer runs")
                                : block.timerEnabled === false
                                  ? tr("Timer is disabled for this session (template setting)")
                                  : tr("Start Control Session Now")
                            }
                          >
                            <Play className="w-3 h-3 fill-current" />
                          </button>
                          <button
                            onClick={(e) => handleDeleteBlock(block, e)}
                            className="p-1.5 ui-radius-control text-rose-400 cursor-pointer"
                            title={tr("Delete Block")}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      )}

                      {/* Bottom Metadata: Cycles (hidden on narrow overlap columns) */}
                      {kind !== 'event' && labelRow && !narrow && (
                        <div className="flex items-center justify-between text-[10px] font-mono pt-1">
                          <span
                            className="px-2 py-0.5 ui-radius-control font-semibold"
                            style={{
                              backgroundColor: blockColor + '25',
                              color: `color-mix(in srgb, ${blockColor} 45%, ${currentTheme.textPrimary})`,
                            }}
                          >
                            {statusLabel}
                          </span>
                        </div>
                      )}

                      {/* Top-edge resize handle (drag to change start time) */}
                      {!compact && !blockMirrorsTask(block) && (
                        <div
                          onPointerDown={(e) => startCardDrag(e, block, 'resize-start')}
                          className="absolute top-0 left-0 right-0 h-2.5 cursor-ns-resize opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity flex items-start justify-center pt-0.5 z-10"
                          title={tr("Drag to change start time")}
                        >
                          <div className="w-8 h-1 rounded-full opacity-70" style={{ backgroundColor: blockColor }} />
                        </div>
                      )}

                      {/* Bottom-edge resize handle */}
                      {!blockMirrorsTask(block) && <div
                        onPointerDown={(e) => startCardDrag(e, block, 'resize')}
                        className="absolute bottom-0 left-0 right-0 h-3 cursor-ns-resize opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity flex items-end justify-center pb-0.5 z-10"
                        title={tr("Drag to resize")}
                      >
                        <div className="w-10 h-1 rounded-full opacity-70" style={{ backgroundColor: blockColor }} />
                      </div>}
                    </div>
                  );
                })}
                {/* Recorded sessions layer (finished control sessions) */}
                {(recordedByDay.get(selectedDate) || []).map((r, i) => (
                  <div
                    key={`rec-${r.startMins}-${i}`}
                    className="absolute pointer-events-auto"
                    style={{
                      top: minutesToY(r.startMins, START_HOUR, hourHeight),
                      height: Math.max(8, (r.mins / 60) * hourHeight - 4),
                      right: 0,
                      width: '7px',
                      borderRadius: 999,
                      backgroundColor: r.color,
                      opacity: 0.8,
                      boxShadow: `0 0 8px ${r.color}`,
                      zIndex: 5,
                    }}
                    title={`${r.title} (recorded)`}
                  />
                ))}
                {renderGhosts(selectedDate)}
              </Glide>
              </Turn>
            </div>
            </>
          )}

          {/* =========================================================================
              VIEW 2: WEEK VIEW (Apple Calendar 7-Day Columns Layout)
              ========================================================================= */}
          {calendarView === 'week' && (
            <div className="shrink-0 flex flex-col min-w-[700px]">
              {/* 7-Day Grid Body */}
              <div
                className="relative w-full"
                style={{ height: `${TOTAL_HOURS * hourHeight}px` }}
              >
                {/* Horizontal Hour Rows across week */}
                {hourSlots.map((hour, idx) => {
                  const timeLabel = formatTime12h(`${String(hour).padStart(2, '0')}:00`);
                  return (
                    <div
                      key={hour}
                      className="absolute w-full flex items-start"
                      style={{
                        top: `${idx * hourHeight}px`,
                        height: `${hourHeight}px`,
                      }}
                    >
                      {/* Left Hour Label */}
                      <div
                        className={`w-16 pr-2 text-right text-[10px] font-medium select-none shrink-0 ${idx ? '-mt-2' : ''}`}
                        style={{ color: currentTheme.textMuted }}
                      >
                        {timeLabel}
                      </div>

                      {/* 7 Column Horizontals */}
                      <div
                        className="flex-1 h-full border-t grid grid-cols-7 divide-x"
                        style={{ 
                          borderColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
                        }}
                      >
                        {weekDaysInfo.map((col) => (
                          <div
                            key={col.dateStr}
                            className="h-full relative cursor-pointer hover:bg-current/5 active:bg-current/10"
                            style={{ borderColor: 'inherit' }}
                            onClick={() => handleSlotClick(hour, 0, col.dateStr)}
                            onPointerDown={(e) => startCreateDrag(e, col.dateStr)}
                          >
                            <div
                              className="absolute w-full top-1/2 border-t border-dashed pointer-events-none"
                              style={{ borderColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)' }}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}

                <Turn at={weekNumber} className="absolute top-0 left-16 right-0 bottom-0 pointer-events-none">
                {weekDaysInfo.map((col, index) => col.isToday && (
                  <div key={col.dateStr} data-current-time={todayStr} className="planner-now"
                    style={{ top: `${currentTimeLineTop}px`, left: `${index / 7 * 100}%`, right: `${(6 - index) / 7 * 100}%` }}><span /></div>
                ))}

                {/* Blocks for all 7 Days across week */}
                <Glide rootRef={weekEventsRef} order={[plans, !!dragPreview]} scene={`week-${weekStart}-${hourHeight}`} landing={landing} className="absolute inset-0 pointer-events-none grid grid-cols-7">
                  {weekDaysInfo.map((col) => {
                    const { timed, layout, horizons } = columns[col.dateStr];
                    return (
                      <div key={col.dateStr} className="relative h-full px-1">
                        {(recordedByDay.get(col.dateStr) || []).map((r, i) => (
                          <div
                            key={`rec-${r.startMins}-${i}`}
                            className="absolute pointer-events-auto"
                            style={{
                              top: minutesToY(r.startMins, START_HOUR, hourHeight),
                              height: Math.max(8, (r.mins / 60) * hourHeight - 4),
                              right: 2,
                              width: '5px',
                              borderRadius: 999,
                              backgroundColor: r.color,
                              opacity: 0.8,
                              zIndex: 5,
                            }}
                            title={`${r.title} (recorded)`}
                          />
                        ))}
                        {timed.map((block) => {
                          const [sH, sM] = block.startTime.split(':').map(Number);
                          const [eH, eM] = block.endTime.split(':').map(Number);

                          const startAbsMins = sH * 60 + (sM || 0);
                          const endAbsMins = eH * 60 + (eM || 0);
                          const effectiveEnd = endAbsMins < startAbsMins ? 24 * 60 : endAbsMins;
                          const durationMins = Math.max(20, effectiveEnd - startAbsMins);

                          const top = minutesToY(startAbsMins, START_HOUR, hourHeight);
                          // Same rule as day view: real duration, readable floor,
                          // capped at the next event sharing this card's columns.
                          const naturalHeight = (durationMins / 60) * hourHeight - WEEK_EVENT_GAP_PX;
                          const horizon = horizons.get(block.id) ?? 24 * 60;
                          const horizonHeight = ((horizon - startAbsMins) / 60) * hourHeight - WEEK_EVENT_GAP_PX;
                          const height = Math.max(2, Math.min(Math.max(WEEK_MIN_EVENT_HEIGHT, naturalHeight), horizonHeight));

                          const mode = modes.find((m) => m.id === block.modeId);
                          const blockColor = block.modeColor || mode?.color || currentTheme.accent;
                          const place = layout[block.id] || { left: 0, width: 1, lane: 0, span: 1, lanes: 1 };
                          const compactWeek = height < 44;
                          const cycleTask = block.taskId ? (tasks || []).find((t) => t.id === block.taskId) : null;
                          const cycleDone =
                            finishedTasks.has(block.taskId ?? block.id) || block.status === 'completed' ||
                            (block.cycleIndex != null && (cycleTask?.cyclesCompleted || 0) >= (block.cycleIndex || 0));
                          const weekLeft = `calc(${(place.left * 100).toFixed(4)}% + ${WEEK_EVENT_GAP_PX}px)`;
                          const weekWidth = `calc(${(place.width * 100).toFixed(4)}% - ${WEEK_EVENT_GAP_PX * 2}px)`;

                          return (
                            <div
                              key={block.id}
                              data-glide={block.id}
                              data-glide-width
                              onClick={(e) => handleEditBlock(block, e)}
                              onPointerDown={(e) => startCardDrag(e, block, 'move')}
                              className={`absolute ui-radius-control ${compactWeek ? 'px-1 py-0.5' : 'p-1.5'} pointer-events-auto hover:z-20 cursor-grab active:cursor-grabbing overflow-hidden group flex flex-col justify-between`}
                              style={{
                                top: `${top}px`,
                                height: `${height}px`,
                                left: weekLeft,
                                width: weekWidth,
                                backgroundColor: isDark ? `${blockColor}22` : `${blockColor}18`,
                                boxShadow: `inset 2px 0 0 0 ${blockColor}`,
                                opacity: dragPreview?.blockId === block.id && dragPreview.mode !== 'create' ? 0.35 : cycleDone ? 0.6 : 1,
                              }}
                              title={
                                block.cycleIndex != null
                                  ? `Cycle ${block.cycleIndex}${block.cyclesTotal ? `/${block.cyclesTotal}` : ''}${cycleDone ? tr(" — done") : ''} · drag to move · edit on click`
                                  : tr("Drag to move · Alt-drag to copy · edit on click")
                              }
                            >
                              <button type="button" aria-label={`Edit ${stripDateSuffix(block.modeName)}, ${col.dayName} ${col.dayNum}, ${formatTimeRange12h(block.startTime, block.endTime)}`}
                                className="absolute inset-0 z-10 ui-radius-control pointer-events-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--control-accent)" />
                              {compactWeek ? (
                                <div className="flex items-center gap-1 h-full min-w-0">
                                  <span
                                    className="text-[9px] font-mono font-semibold shrink-0"
                                    style={{ color: currentTheme.textSecondary }}
                                  >
                                    {formatTime12h(block.startTime)}
                                  </span>
                                  <span
                                    className="text-[10px] font-bold block truncate"
                                    style={{ color: currentTheme.textPrimary }}
                                  >
                                    {stripDateSuffix(block.modeName)}
                                  </span>
                                </div>
                              ) : (
                              <div className="min-w-0">
                                <span
                                  className="text-[11px] font-bold block truncate"
                                  style={{ color: currentTheme.textPrimary }}
                                >
                                  {stripDateSuffix(block.modeName)}
                                </span>
                                <span
                                  className="text-[9px] font-mono block"
                                  style={{ color: currentTheme.textSecondary }}
                                >
                                  {formatTime12h(block.startTime)}
                                </span>
                              </div>
                              )}
                              {/* Top-edge resize handle (drag to change start time) */}
                              {!compactWeek && !blockMirrorsTask(block) && (
                                <div
                                  onPointerDown={(e) => startCardDrag(e, block, 'resize-start')}
                                  className="absolute top-0 left-0 right-0 h-2 cursor-ns-resize opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity flex items-start justify-center pt-px z-10"
                                  title={tr("Drag to change start time")}
                                >
                                  <div className="w-5 h-1 rounded-full opacity-70" style={{ backgroundColor: blockColor }} />
                                </div>
                              )}
                              {/* Bottom-edge resize handle */}
                              {!blockMirrorsTask(block) && <div
                                onPointerDown={(e) => startCardDrag(e, block, 'resize')}
                                className="absolute bottom-0 left-0 right-0 h-2.5 cursor-ns-resize opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity flex items-end justify-center pb-px z-10"
                                title={tr("Drag to resize")}
                              >
                                <div className="w-6 h-1 rounded-full opacity-70" style={{ backgroundColor: blockColor }} />
                              </div>}
                            </div>
                          );
                        })}
                        {renderGhosts(col.dateStr)}
                      </div>
                    );
                  })}
                </Glide>
                </Turn>
              </div>
            </div>
          )}

        </div>
        <PlannerAllDay
          key={`${calendarView}-${selectedDate}`}
          items={allDayItems}
          modes={modes}
          finishedTasks={finishedTasks}
          theme={currentTheme}
          onAdd={() => openRangeModal(selectedDate, 9 * 60, 10 * 60, true)}
          onEdit={handleEditBlock}
        />
      </div>

      {placingTask && placing && (
        <CycleCard key={placing.taskId} task={placingTask} date={selectedDate} start={placing.start} plan={taskCyclePlan(placingTask)}
          modes={modes} modeFolders={modeFolders} onPreview={setAimed} onClose={() => setPlacing(null)}
          onAdd={added => persistBlocksForDate(selectedDate, [...blocks, ...added], { expectedTask: placingTask, placingCycles: true })} />
      )}
      {card && (
        <BlockCard key={card.target.block ? card.target.block.id : `${card.target.date}-${card.target.start}`} target={card.target} anchor={card.anchor}
          modes={modes} modeFolders={modeFolders} tasks={tasks} plans={plans} persistBlocksForDate={persistBlocksForDate}
          onDraft={setDraft} onClose={() => setCard(null)} />
      )}
    </div>
  );
};
