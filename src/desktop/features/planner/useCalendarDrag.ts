import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { DayPlan, ScheduleBlock } from '../../types';
import {
  createRange, DRAG_THRESHOLD_PX, hhmmToMinutes, makeCopy, minutesToHHMM, moveRange,
  resizeRange, resizeStartRange, snapMinutes,
} from '../../services/calendarGrid';
import { blockMirrorsTask } from '../../services/scheduleBlockKind';
import type { PlannerSaveOptions } from './usePlannerBlocks';

interface DragPreviewState {
  mode: 'move' | 'resize' | 'resize-start' | 'create';
  blockId?: string;
  date: string;
  start: number; // minutes since midnight
  end: number;
  title: string;
  altCopy: boolean;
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
  openRangeModal: (date: string, start: number, end: number) => void;
}

export function useCalendarDrag({
  calendarView, weekDaysInfo, hourHeightRef, selectedDate, plans, blocks,
  persistBlocksForDate, openRangeModal,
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

  const dateFromClientX = (clientX: number): string | null => {
    if (calendarView !== 'week') return selectedDateRef.current;
    const el = weekEventsRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const idx = Math.max(0, Math.min(6, Math.floor(((clientX - rect.left) / rect.width) * 7)));
    return weekDaysInfo[idx]?.dateStr ?? null;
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
    altCopy: boolean
  ) => {
    const startTime = minutesToHHMM(start);
    const endTime = minutesToHHMM(end);
    const persist = persistRef.current;
    const currentPlans = plansRef.current;
    const selDate = selectedDateRef.current;
    const source = currentPlans[block.date]?.blocks.find(item => item.id === block.id);
    if (!source) return;
    const target = currentPlans[toDate]?.blocks || (toDate === selDate ? blocksRef.current : []);
    if (altCopy) {
      const copy = makeCopy(
        source,
        toDate,
        startTime,
        endTime,
        () => `block-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`
      );
      persist(toDate, [...target, copy]);
      return;
    }
    const moved = { ...source, date: toDate, startTime, endTime };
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
    const raw = minutesFromClientY(event.clientY);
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
          altCopy: event.altKey,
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

  const handleDragMove = (e: PointerEvent) => {
    const s = dragRef.current;
    if (!s) return;
    const dx = e.clientX - s.startX;
    const dy = e.clientY - s.startY;
    if (!s.active) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      s.active = true;
      document.body.style.userSelect = 'none';
    }
    const preview = previewAt(s, e);
    if (!preview) return;
    document.body.style.cursor = preview.altCopy ? 'copy' : dragCursors[preview.mode];
    setDragPreview(preview);
  };

  const handleDragEnd = (e: PointerEvent) => {
    const session = dragRef.current;
    dragRef.current = null;
    detachDragListeners();
    setDragPreview(null);
    if (!session?.active) return;
    suppressClick();
    const preview = previewAt(session, e);
    if (!preview) return;
    if (preview.mode === 'create') {
      openRangeModal(preview.date, preview.start, preview.end);
    } else if (session.block) {
      if (preview.mode === 'move') {
        commitMove(session.block, preview.date, preview.start, preview.end, preview.altCopy);
      } else {
        commitResize(session.block, preview.mode, preview.mode === 'resize' ? preview.end : preview.start);
      }
    }
  };

  const handleDragCancel = () => {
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
      window.removeEventListener('pointermove', handleDragMove);
      window.removeEventListener('pointerup', handleDragEnd);
      window.removeEventListener('pointercancel', handleDragCancel);
      window.removeEventListener('keydown', handleDragKey, true);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  };

  const startCardDrag = (e: ReactPointerEvent, block: ScheduleBlock, mode: 'move' | 'resize' | 'resize-start') => {
    const raw = minutesFromClientY(e.clientY);
    beginDrag(e, {
      mode,
      block,
      origDate: block.date,
      origStart: hhmmToMinutes(block.startTime),
      origEnd: hhmmToMinutes(block.endTime),
      grabOffset: mode === 'move' && raw !== null ? raw - hhmmToMinutes(block.startTime) : 0,
    });
  };

  const startCreateDrag = (e: ReactPointerEvent, date: string) => {
    const raw = minutesFromClientY(e.clientY);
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
    isClickSuppressed, startCardDrag, startCreateDrag,
  };
}
