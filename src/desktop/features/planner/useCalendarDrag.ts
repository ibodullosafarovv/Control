import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { DayPlan, ScheduleBlock } from '../../types';
import {
  createRange, DRAG_THRESHOLD_PX, hhmmToMinutes, makeCopy, minutesToHHMM, moveRange,
  resizeRange, resizeStartRange, snapMinutes,
} from '../../services/calendarGrid';
import { blockMirrorsTask } from '../../services/scheduleBlockKind';
import { edgeHold, sideAt } from './edgeHold';
import { edgeScroll } from './edgeScroll';
import { canBeWholeDay, toWholeDay } from './wholeDay';
import type { PlannerSaveOptions } from './usePlannerBlocks';

interface DragPreviewState {
  mode: 'move' | 'resize' | 'resize-start' | 'create';
  blockId?: string;
  date: string;
  start: number; // minutes since midnight
  end: number;
  title: string;
  altCopy: boolean;
  /** Held over the row for the whole day. */
  allDay?: boolean;
  /** Held outside the calendar, where letting go takes it off. */
  away?: { x: number; y: number };
}
interface DragSession {
  mode: 'move' | 'resize' | 'resize-start' | 'create';
  block: ScheduleBlock | null;
  origDate: string;
  origStart: number;
  origEnd: number;
  anchorStart: number; // snapped minutes at pointerdown (create mode)
  grabOffset: number; // pointer minutes minus block top at grab (move mode)
  startX: number;
  startY: number;
  active: boolean;
}

const dragCursors: Record<DragPreviewState['mode'], string> = {
  move: 'grabbing',
  resize: 'ns-resize',
  'resize-start': 'ns-resize',
  create: 'crosshair',
};

interface CalendarDragOptions {
  calendarView: 'day' | 'week';
  weekDaysInfo: readonly { dateStr: string }[];
  hourHeightRef: RefObject<number>;
  selectedDate: string;
  plans: Record<string, DayPlan>;
  blocks: ScheduleBlock[];
  persistBlocksForDate: (date: string, blocks: ScheduleBlock[], options?: PlannerSaveOptions) => void;
  openRangeModal?: (date: string, start: number, end: number) => void;
  /** Scrolls while a block is held near its top or bottom. */
  scrollRef?: RefObject<HTMLElement | null>;
  /** Filled with the place each block was let go, so it settles from there. */
  landing?: RefObject<Map<string, DOMRect>>;
  /** Whether letting go here takes the block off the calendar. */
  isAway?: (block: ScheduleBlock, x: number, y: number) => boolean;
  onTakeOff?: (block: ScheduleBlock) => void;
  /** Minutes under the pointer when the day is not drawn as rows of hours. */
  timeAt?: (x: number, y: number) => number | null;
  /** Turns to the next or previous day or week while something is held at that edge. */
  onTurn?: (direction: -1 | 1) => void;
  wholeDay?: {
    rowRef: RefObject<HTMLElement | null>;
    /** The block with a time, once it is dropped on the hours. */
    timed: (block: ScheduleBlock, date: string, start: number) => ScheduleBlock | undefined;
  };
}

/** Something for the whole day has no place under the pointer, so it hangs a little below it. */
const HOLD = 8;
/** Days slide while they change. Their frame stays where it is. */
const frameOf = (element: HTMLElement) => (element.closest('.control-turn') ?? element).getBoundingClientRect();

export function useCalendarDrag({
  calendarView, weekDaysInfo, hourHeightRef, selectedDate, plans, blocks,
  persistBlocksForDate, openRangeModal, scrollRef, landing, isAway, onTakeOff, timeAt, onTurn, wholeDay,
}: CalendarDragOptions) {
  const dragRef = useRef<DragSession | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreviewState | null>(null);
  const suppressClickUntil = useRef(0);
  const dayEventsRef = useRef<HTMLDivElement | null>(null);
  const weekEventsRef = useRef<HTMLDivElement | null>(null);
  // Cleanup for the exact listeners installed at dragstart (they close over
  // that render). Runs on drop/cancel and on unmount mid-drag.
  const dragCleanupRef = useRef<() => void>(() => {});
  useEffect(() => {
    return () => {
      dragRef.current = null;
      dragCleanupRef.current();
    };
  }, []);
  // Fresh-state mirrors: window listeners installed at dragstart close over
  // one render, so commits read through refs instead of stale closures.
  const plansRef = useRef(plans);
  plansRef.current = plans;
  const blocksRef = useRef(blocks);
  blocksRef.current = blocks;
  const selectedDateRef = useRef(selectedDate);
  selectedDateRef.current = selectedDate;
  const daysRef = useRef(weekDaysInfo);
  daysRef.current = weekDaysInfo;
  const persistRef = useRef(persistBlocksForDate);
  persistRef.current = persistBlocksForDate;

  const suppressClick = () => {
    suppressClickUntil.current = Date.now() + 350;
  };
  const isClickSuppressed = () => Date.now() < suppressClickUntil.current;

  const minutesFromClientY = (clientY: number): number | null => {
    const el = calendarView === 'week' ? weekEventsRef.current : dayEventsRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return ((clientY - rect.top) / hourHeightRef.current) * 60;
  };

  const minutesAt = ({ clientX, clientY }: { clientX: number; clientY: number }) => timeAt ? timeAt(clientX, clientY) : minutesFromClientY(clientY);

  const dateFromClientX = (clientX: number): string | null => {
    if (calendarView !== 'week') return selectedDateRef.current;
    const el = weekEventsRef.current;
    if (!el) return null;
    const rect = frameOf(el);
    if (rect.width <= 0) return null;
    const idx = Math.max(0, Math.min(6, Math.floor(((clientX - rect.left) / rect.width) * 7)));
    return daysRef.current[idx]?.dateStr ?? null;
  };

  const detachDragListeners = () => {
    dragCleanupRef.current();
    dragCleanupRef.current = () => {};
  };

  const commitMove = (
    block: ScheduleBlock,
    toDate: string,
    start: number,
    end: number,
    altCopy: boolean,
    allDay = false,
  ) => {
    const persist = persistRef.current;
    const currentPlans = plansRef.current;
    const selDate = selectedDateRef.current;
    const source = currentPlans[block.date]?.blocks.find(item => item.id === block.id);
    if (!source) return;
    // The preview is never shorter than a quarter hour, but a move keeps the real length.
    const length = hhmmToMinutes(source.endTime) - hhmmToMinutes(source.startTime);
    const moved = allDay ? toWholeDay(source, toDate)
      : source.allDay ? wholeDay?.timed(source, toDate, start)
      : { ...source, date: toDate, startTime: minutesToHHMM(start), endTime: minutesToHHMM(length > 0 ? start + length : end) };
    if (!moved) return;
    const target = currentPlans[toDate]?.blocks || (toDate === selDate ? blocksRef.current : []);
    if (altCopy) {
      const copy = makeCopy(
        moved,
        toDate,
        moved.startTime,
        moved.endTime,
        () => `block-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`
      );
      persist(toDate, [...target, copy]);
      return;
    }
    if (toDate === source.date) {
      persist(toDate, target.map(item => item.id === source.id ? moved : item));
    } else {
      persist(toDate, [...target, moved], { movedFrom: { date: source.date, blockId: source.id }, editedBlock: source });
    }
  };

  const commitResize = (block: ScheduleBlock, mode: 'resize' | 'resize-start', edge: number) => {
    const list = plansRef.current[block.date]?.blocks || [];
    // A task's length is set on the task, so only events stretch.
    if (blockMirrorsTask(block) || !list.some(item => item.id === block.id)) return;
    const time = minutesToHHMM(edge);
    persistRef.current(block.date, list.map(item => {
      if (item.id !== block.id) return item;
      return mode === 'resize'
        ? { ...item, endTime: time }
        : { ...item, startTime: time };
    }));
  };

  const previewAt = (session: DragSession, event: PointerEvent): DragPreviewState | null => {
    const raw = minutesAt(event);
    if (raw === null) return null;
    const snapped = snapMinutes(raw);
    if (session.mode === 'create') {
      const date = dateFromClientX(event.clientX) || session.origDate;
      return { mode: 'create', date, ...createRange(session.anchorStart, snapped), title: '', altCopy: false };
    }
    if (!session.block) return null;
    const block = session.block;
    const shared = { blockId: block.id, title: block.modeName };
    switch (session.mode) {
      case 'move':
        return {
          ...shared, mode: 'move', date: dateFromClientX(event.clientX) || session.origDate,
          ...moveRange(session.origStart, session.origEnd, snapMinutes(raw - session.grabOffset) - session.origStart),
          allDay: !!wholeDay?.rowRef.current && canBeWholeDay(block) && event.clientY < wholeDay.rowRef.current.getBoundingClientRect().bottom,
          altCopy: event.altKey,
          away: isAway?.(block, event.clientX, event.clientY) ? { x: event.clientX, y: event.clientY } : undefined,
        };
      case 'resize':
        return {
          ...shared, mode: 'resize', date: session.origDate, start: session.origStart,
          end: resizeRange(session.origStart, snapped), altCopy: false,
        };
      case 'resize-start':
        return {
          ...shared, mode: 'resize-start', date: session.origDate,
          start: resizeStartRange(session.origEnd, snapped), end: session.origEnd, altCopy: false,
        };
    }
  };

  // Where the block is on screen as it is let go or dropped back.
  const rememberPlace = (blockId?: string) => {
    const grid = calendarView === 'week' ? weekEventsRef.current : dayEventsRef.current;
    const ghost = (grid?.closest('[data-calendar]') ?? grid)?.querySelector('[data-calendar-ghost]');
    if (blockId && ghost) landing?.current.set(blockId, ghost.getBoundingClientRect());
  };

  const turn = useRef(onTurn);
  turn.current = onTurn;
  const [holdAt] = useState(() => edgeHold(direction => turn.current?.(direction)));
  const scrollFrame = useRef(0);
  const lastMove = useRef<PointerEvent | null>(null);
  const handleDragMove = (e: PointerEvent) => {
    const s = dragRef.current;
    if (!s) return;
    lastMove.current = e;
    const dx = e.clientX - s.startX;
    const dy = e.clientY - s.startY;
    if (!s.active) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      s.active = true;
      document.body.style.userSelect = 'none';
      const scroll = () => {
        const last = lastMove.current;
        if (!dragRef.current || !last) return;
        // Above the hours lies the row for the whole day, which is a place to drop and not an edge.
        const above = !!wholeDay && last.clientY < (scrollRef?.current?.getBoundingClientRect().top ?? 0);
        if (!above && edgeScroll(scrollRef?.current, last.clientX, last.clientY)) handleDragMove(last);
        scrollFrame.current = requestAnimationFrame(scroll);
      };
      scrollFrame.current = requestAnimationFrame(scroll);
    }
    const preview = previewAt(s, e);
    if (!preview) return;
    const grid = weekEventsRef.current ?? dayEventsRef.current;
    if (onTurn && grid && s.mode === 'move') holdAt(preview.away ? 0 : sideAt(frameOf(grid), e.clientX));
    document.body.style.cursor = preview.altCopy ? 'copy' : dragCursors[preview.mode];
    // Most moves stay inside the same quarter hour and change nothing on screen.
    setDragPreview(current => current && current.start === preview.start && current.end === preview.end && current.date === preview.date &&
      current.altCopy === preview.altCopy && current.allDay === preview.allDay && !current.away && !preview.away ? current : preview);
  };

  // The days changed under a still hand.
  const aimAgain = useEffectEvent(() => { if (dragRef.current?.active && lastMove.current) handleDragMove(lastMove.current); });
  useLayoutEffect(() => aimAgain(), [selectedDate]);

  const handleDragEnd = (e: PointerEvent) => {
    const session = dragRef.current;
    dragRef.current = null;
    if (session?.active && !e.altKey) rememberPlace(session.block?.id);
    detachDragListeners();
    setDragPreview(null);
    if (!session?.active) return;
    suppressClick();
    const preview = previewAt(session, e);
    if (!preview) return;
    if (preview.away && session.block) {
      onTakeOff?.(session.block);
    } else if (preview.mode === 'create') {
      openRangeModal?.(preview.date, preview.start, preview.end);
    } else if (session.block) {
      if (preview.mode === 'move') {
        commitMove(session.block, preview.date, preview.start, preview.end, preview.altCopy, preview.allDay);
      } else {
        commitResize(session.block, preview.mode, preview.mode === 'resize' ? preview.end : preview.start);
      }
    }
  };

  const handleDragCancel = () => {
    if (dragRef.current?.active) rememberPlace(dragRef.current.block?.id);
    dragRef.current = null;
    detachDragListeners();
    setDragPreview(null);
    suppressClick();
  };

  const handleDragKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && dragRef.current) {
      e.stopPropagation();
      handleDragCancel();
    }
  };

  const beginDrag = (
    e: ReactPointerEvent,
    session: Omit<DragSession, 'startX' | 'startY' | 'active' | 'grabOffset' | 'anchorStart'> & {
      grabOffset?: number;
      anchorStart?: number;
    }
  ) => {
    if (e.pointerType === 'touch') return; // touch keeps native scroll
    if (e.button !== 0 || dragRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    dragRef.current = {
      ...session,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      grabOffset: session.grabOffset ?? 0,
      anchorStart: session.anchorStart ?? 0,
    };
    window.addEventListener('pointermove', handleDragMove);
    window.addEventListener('pointerup', handleDragEnd);
    window.addEventListener('pointercancel', handleDragCancel);
    window.addEventListener('keydown', handleDragKey, true);
    dragCleanupRef.current = () => {
      cancelAnimationFrame(scrollFrame.current);
      holdAt(0);
      window.removeEventListener('pointermove', handleDragMove);
      window.removeEventListener('pointerup', handleDragEnd);
      window.removeEventListener('pointercancel', handleDragCancel);
      window.removeEventListener('keydown', handleDragKey, true);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  };

  const startCardDrag = (e: ReactPointerEvent, block: ScheduleBlock, mode: 'move' | 'resize' | 'resize-start') => {
    const raw = minutesAt(e);
    const times = block.allDay ? wholeDay?.timed(block, block.date, 0) : block;
    if (!times) return;
    beginDrag(e, {
      mode,
      block,
      origDate: block.date,
      origStart: hhmmToMinutes(times.startTime),
      origEnd: hhmmToMinutes(times.endTime),
      grabOffset: block.allDay ? HOLD : mode === 'move' && raw !== null ? raw - hhmmToMinutes(times.startTime) : 0,
    });
  };

  const startCreateDrag = (e: ReactPointerEvent, date: string) => {
    const raw = minutesAt(e);
    if (raw === null) return;
    beginDrag(e, {
      mode: 'create',
      block: null,
      origDate: date,
      origStart: 0,
      origEnd: 0,
      anchorStart: snapMinutes(raw),
    });
  };

  return {
    dragPreview, dayEventsRef, weekEventsRef, minutesFromClientY, dateFromClientX,
    isClickSuppressed, startCardDrag, startCreateDrag, moveBlock: commitMove,
  };
}
