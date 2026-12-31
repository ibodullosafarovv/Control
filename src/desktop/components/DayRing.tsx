import { tr } from '../language';
import { useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { usePlannerClock } from '../features/planner/usePlannerClock';
import { usePlannerBlocks, type PlannerSaveOptions } from '../features/planner/usePlannerBlocks';
import {
  blockSpan, cyclePlanFor, dayWindow, freeSpans, nearestStart, needsPlacing, placementsByTask, placeTask, stepStart, type Span,
} from '../features/planner/placeTask';
import { useModalFocus } from '../hooks/useModalFocus';
import { DRAG_THRESHOLD_PX, formatTime12h, layoutOverlappingBlocks, minutesToHHMM, snapMinutes, toLocalDateStr } from '../services/calendarGrid';
import { priorityQueue } from '../services/taskPriorityQueue';
import { formatTiming, taskTiming, withoutCycleLabel } from '../services/taskTiming';
import { stripDateSuffix } from '../services/taskTitles';
import { THEMES } from '../styles/themes';
import type { DayPlan, ScheduleBlock, StudyMode, TaskItem, ThemeId } from '../types';
import { LiquidSegmentedControl, type LiquidSegment } from './LiquidSegmentedControl';
import './DayRing.css';

interface DayRingProps {
  tasks: TaskItem[];
  modes: StudyMode[];
  plans: Record<string, DayPlan>;
  autoStartEnabled: boolean;
  onSavePlan: (date: string, plan: DayPlan, options?: PlannerSaveOptions) => void;
  onClose: () => void;
  /** Called with the planned day after its blocks are saved. */
  onPlanned: (date: string) => void;
  theme: ThemeId;
}

type Drag = { x: number; y: number; moved: boolean } & ({ task: TaskItem } | { block: ScheduleBlock });

const SIZE = 480;
const MIDDLE = SIZE / 2;
const RADIUS = 166;
const BAND = 40;
/** The C opens to the right. A day runs clockwise from its lower end to its upper one. */
const FIRST_ANGLE = 45;
const SWEEP = 270;
const TASK_COLOR = '#ff5a1f';
const EVENT_COLOR = '#94a3b8';

const days = (): readonly LiquidSegment<'today' | 'tomorrow'>[] => [
  { value: 'today', label: tr("Today"), color: 'var(--control-planner-accent)' },
  { value: 'tomorrow', label: tr("Tomorrow"), color: 'var(--control-planner-accent)' },
];

const clock = (minutes: number) => formatTime12h(minutesToHHMM(minutes));

function point(angle: number, radius: number): [number, number] {
  const radians = angle * Math.PI / 180;
  return [MIDDLE + radius * Math.cos(radians), MIDDLE + radius * Math.sin(radians)];
}

function arc(from: number, to: number, radius: number): string {
  const [x1, y1] = point(from, radius);
  const [x2, y2] = point(to, radius);
  return `M${x1} ${y1}A${radius} ${radius} 0 ${Math.abs(to - from) > 180 ? 1 : 0} ${to > from ? 1 : 0} ${x2} ${y2}`;
}

/** A piece of the ring. Its outline, drawn in the same color, rounds the corners. */
function piece(from: number, to: number, radius: number, band: number) {
  const length = (to - from) * Math.PI / 180 * radius;
  const round = Math.max(.5, Math.min(7, length / 2 - 1.5, band / 2 - 1));
  const inset = Math.min((to - from) / 2 - .01, (round + 1) / radius * 180 / Math.PI);
  const [a, b, outer, inner] = [from + inset, to - inset, radius + band / 2 - round, radius - band / 2 + round];
  return { d: `${arc(a, b, outer)}L${point(b, inner).join(' ')}${arc(b, a, inner).replace('M', 'L')}Z`, strokeWidth: round * 2, length };
}

/** Black or white, whichever reads better on a #rrggbb color. */
function inkOn(color: string): string {
  const parts = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color)?.slice(1).map(part => {
    const value = parseInt(part, 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  return !parts || .2126 * parts[0] + .7152 * parts[1] + .0722 * parts[2] > .179 ? '#0c0e14' : '#ffffff';
}

/** Digits roll to their new value. Screen readers get the plain sentence instead. */
function Rolling({ value }: { value: number }) {
  const digits = String(value).split('');
  return digits.map((digit, index) => (
    <span className="day-ring-digit" key={digits.length - index}>
      <span style={{ translate: `0 ${-Number(digit) * 10}%` }}>{'0123456789'.split('').map(item => <i key={item}>{item}</i>)}</span>
    </span>
  ));
}

export function DayRing({ tasks, modes, plans, autoStartEnabled, onSavePlan, onClose, onPlanned, theme }: DayRingProps) {
  const id = useId();
  const dialogRef = useModalFocus(true);
  const svgRef = useRef<SVGSVGElement>(null);
  const { date: today, minutes: now } = usePlannerClock();
  const nextDay = new Date(`${today}T12:00:00`);
  nextDay.setDate(nextDay.getDate() + 1);
  const tomorrow = toLocalDateStr(nextDay);
  // Late at night there is nothing left of today to plan.
  const [day, setDay] = useState<'today' | 'tomorrow'>(() => now > 23 * 60 ? 'tomorrow' : 'today');
  const date = day === 'today' ? today : tomorrow;
  const [draft, setDraft] = useState<ScheduleBlock[]>([]);
  const [shown, setShown] = useState<string>();
  const [message, setMessage] = useState('');
  const dragRef = useRef<Drag | null>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; title: string; ghost: ScheduleBlock[]; blockId?: string }>();
  const suppressClick = useRef(false);
  const { blocks: saved, persistBlocksForDate } = usePlannerBlocks({ plans, selectedDate: date, onSavePlan });

  const isToday = day === 'today';
  const timed = saved.filter(block => !block.allDay);
  const drafted = draft.filter(block => block.date === date);
  const visible = [...timed, ...drafted];
  const hours = dayWindow(timed, isToday ? now : undefined);
  const open: Span = { start: isToday ? Math.min(hours.end, Math.max(hours.start, Math.ceil(now / 5) * 5)) : hours.start, end: hours.end };
  const busyWithout = (blockId?: string) => visible.filter(block => block.id !== blockId).map(blockSpan);
  const freeMinutes = freeSpans(busyWithout(), open).reduce((sum, span) => sum + span.end - span.start, 0);
  const savedBlocks = useMemo(() => Object.values(plans).flatMap(plan => plan.blocks), [plans]);
  const savedPlacements = useMemo(() => placementsByTask(savedBlocks), [savedBlocks]);
  const placements = placementsByTask([...savedBlocks, ...draft]);
  const queue = priorityQueue(tasks, today, '').ordered.filter(task =>
    needsPlacing(task, modes, savedPlacements) && (!task.scheduledDate || task.scheduledDate <= date));

  const angle = (minutes: number) => FIRST_ANGLE + SWEEP * (minutes - hours.start) / (hours.end - hours.start);
  const lanes = layoutOverlappingBlocks(visible);
  const place = (task: TaskItem, wanted?: number) =>
    placeTask(task, { date, modes, placements, busy: busyWithout(), within: open, wanted });

  const add = (task: TaskItem, blocks: ScheduleBlock[]) => {
    const title = stripDateSuffix(task.title);
    if (!blocks.length) { setMessage(`There’s no free spot long enough for “${title}”.`); return; }
    setDraft(current => [...current, ...blocks]);
    const missing = cyclePlanFor(task, modes, placements).remaining - blocks.length;
    const plain = !modes.some(mode => mode.id === task.modeId);
    setMessage(missing > 0 && !plain ? `${blocks.length} of ${blocks.length + missing} cycles fit.` : `“${title}” starts at ${formatTime12h(blocks[0].startTime)}.`);
  };
  const remove = (task: TaskItem) => {
    setDraft(current => current.filter(block => block.taskId !== task.id));
    setMessage(`“${stripDateSuffix(task.title)}” is off the plan.`);
  };
  const move = (block: ScheduleBlock, start: number) => {
    const { start: from, end } = blockSpan(block);
    setDraft(current => current.map(item => item.id === block.id
      ? { ...item, startTime: minutesToHHMM(start), endTime: minutesToHHMM(start + end - from) } : item));
    setMessage(`“${withoutCycleLabel(block.modeName)}” starts at ${clock(start)}.`);
  };

  /** The time under the pointer, or undefined when it is nowhere near the ring. */
  const timeAt = (x: number, y: number): number | undefined => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box) return undefined;
    const scale = SIZE / box.width;
    const [dx, dy] = [(x - box.left) * scale - MIDDLE, (y - box.top) * scale - MIDDLE];
    const distance = Math.hypot(dx, dy);
    if (distance < 60 || distance > MIDDLE + 20) return undefined;
    const turned = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
    const along = turned < FIRST_ANGLE ? 0 : Math.min(1, (turned - FIRST_ANGLE) / SWEEP);
    return snapMinutes(hours.start + along * (hours.end - hours.start), 5);
  };
  const ghostAt = (item: Drag, x: number, y: number): ScheduleBlock[] => {
    const wanted = timeAt(x, y);
    if (wanted === undefined) return [];
    if ('task' in item) return place(item.task, wanted);
    const { start, end } = blockSpan(item.block);
    const found = nearestStart(freeSpans(busyWithout(item.block.id), open), end - start, wanted);
    return found === undefined ? [] : [{ ...item.block, startTime: minutesToHHMM(found), endTime: minutesToHHMM(found + end - start) }];
  };
  type Grabbed = { task: TaskItem } | { block: ScheduleBlock };
  const grab = (item: Grabbed) => ({
    onPointerDown: (event: PointerEvent<Element>) => {
      if (event.button !== 0) return;
      suppressClick.current = false;
      dragRef.current = { ...item, x: event.clientX, y: event.clientY, moved: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<Element>) => {
      const held = dragRef.current;
      if (!held) return;
      if (!held.moved && Math.hypot(event.clientX - held.x, event.clientY - held.y) < DRAG_THRESHOLD_PX) return;
      held.moved = true;
      setDrag({
        x: event.clientX, y: event.clientY, ghost: ghostAt(held, event.clientX, event.clientY),
        title: 'task' in held ? stripDateSuffix(held.task.title) : withoutCycleLabel(held.block.modeName),
        blockId: 'block' in held ? held.block.id : undefined,
      });
    },
    onPointerUp: (event: PointerEvent<Element>) => {
      const held = dragRef.current;
      dragRef.current = null;
      setDrag(undefined);
      if (!held?.moved) return;
      suppressClick.current = true;
      const ghost = ghostAt(held, event.clientX, event.clientY);
      if ('task' in held) { if (timeAt(event.clientX, event.clientY) !== undefined) add(held.task, ghost); }
      else if (ghost.length) move(held.block, blockSpan(ghost[0]).start);
    },
    onPointerCancel: () => { dragRef.current = null; setDrag(undefined); },
  });

  const moveWithKeys = (event: KeyboardEvent, block: ScheduleBlock) => {
    const { start, end } = blockSpan(block);
    const step = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 60, PageDown: -60 }[event.key];
    if (step) {
      event.preventDefault();
      move(block, stepStart(freeSpans(busyWithout(block.id), open), end - start, start, step));
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      setDraft(current => current.filter(item => item.id !== block.id));
      setMessage(`“${withoutCycleLabel(block.modeName)}” at ${clock(start)} is off the plan.`);
      dialogRef.current?.querySelector<HTMLElement>(`[data-ring-task="${CSS.escape(block.taskId ?? '')}"]`)?.focus();
    }
  };

  const save = () => {
    if (!draft.length) { onClose(); return; }
    for (const planned of new Set(draft.map(block => block.date))) {
      persistBlocksForDate(planned, [...(plans[planned]?.blocks ?? []), ...draft.filter(block => block.date === planned)], { placingCycles: true });
    }
    onPlanned(drafted.length ? date : draft[0].date);
  };

  const colorOf = (block: ScheduleBlock) => block.modeColor || modes.find(mode => mode.id === block.modeId)?.color ||
    (block.taskId ? TASK_COLOR : EVENT_COLOR);
  const focused = drag?.ghost[0] ?? visible.find(block => block.id === shown);
  const renderPiece = (block: ScheduleBlock, className: string) => {
    const { start, end } = blockSpan(block);
    const lane = lanes[block.id] ?? { left: 0, width: 1 };
    const band = BAND * lane.width;
    const radius = RADIUS + BAND / 2 - BAND * lane.left - band / 2;
    const [from, to] = [angle(start), Math.max(angle(end), angle(start) + 1.2)];
    const shape = piece(from, to, radius, band);
    const color = colorOf(block);
    const name = withoutCycleLabel(block.modeName || modes.find(mode => mode.id === block.modeId)?.name || tr("Planned"));
    const room = Math.floor((shape.length - 18) / 7);
    const label = band < 18 || (name.length > room && room < 7) ? '' : name.length > room ? `${name.slice(0, room - 1).trimEnd()}…` : name;
    // Text on the lower half runs the other way, so it is never upside down.
    const below = (from + to) / 2 < 180;
    const path = `${id}-${block.id}`;
    const mine = draft.includes(block);
    return (
      <g
        key={block.id} className={`day-ring-block ${className}`} data-past={(isToday && end <= now) || block.status === 'completed' || undefined}
        style={{ '--block': color, '--ink': inkOn(color) } as CSSProperties}
        onPointerEnter={() => setShown(block.id)} onPointerLeave={() => setShown(undefined)}
        {...(mine ? {
          role: 'slider', tabIndex: 0, 'aria-label': name, 'aria-valuemin': open.start, 'aria-valuemax': open.end, 'aria-valuenow': start,
          'aria-valuetext': `${clock(start)} to ${clock(end)}`, onFocus: () => setShown(block.id), onBlur: () => setShown(undefined),
          onKeyDown: (event: KeyboardEvent) => moveWithKeys(event, block), ...grab({ block }),
        } : { role: 'img', 'aria-label': `${name}, ${clock(start)} to ${clock(end)}` })}
      >
        <path className="day-ring-focus" d={shape.d} strokeWidth={shape.strokeWidth + 5} />
        <path className="day-ring-fill" d={shape.d} strokeWidth={shape.strokeWidth} />
        {label && <>
          <path id={path} d={below ? arc(to, from, radius) : arc(from, to, radius)} fill="none" />
          <text dy=".34em" aria-hidden="true"><textPath href={`#${path}`} startOffset="50%">{label}</textPath></text>
        </>}
      </g>
    );
  };
  const hourStep = hours.end - hours.start > 16 * 60 ? 180 : 120;
  const ticks: number[] = [];
  for (let minutes = Math.ceil(hours.start / hourStep) * hourStep; minutes <= hours.end; minutes += hourStep) ticks.push(minutes);
  const colors = THEMES[theme];

  return (
    <div className="day-ring-screen">
      <div className="day-ring-shade" onClick={() => { if (!draft.length) onClose(); }} />
      <div
        ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} data-section="planner"
        className="day-ring ui-radius-panel animate-modal-in" data-dark={colors.isDark || undefined} style={{ color: colors.textPrimary }}
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}
      >
        <header>
          <h2 id={`${id}-title`}>{tr("Plan my day")}</h2>
          <LiquidSegmentedControl segments={days()} value={day} onChange={value => { setDay(value); setMessage(''); }} aria-label={tr("Day to plan")} />
          <button type="button" className="control-icon-button" aria-label={tr("Close without saving")} onClick={onClose}><X size={16} aria-hidden="true" /></button>
        </header>

        <div className="day-ring-dial">
          <svg ref={svgRef} viewBox={`0 0 ${SIZE} ${SIZE}`} role="group" aria-label={`${isToday ? tr("Today") : tr("Tomorrow")}, ${clock(hours.start)} to ${clock(hours.end)}`}>
            <defs><linearGradient id={`${id}-body`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--ring-top)" /><stop offset="1" stopColor="var(--ring-bottom)" /></linearGradient></defs>
            <path className="day-ring-body" d={arc(FIRST_ANGLE, FIRST_ANGLE + SWEEP, RADIUS)} stroke={`url(#${id}-body)`} />
            {isToday && open.start > hours.start && <path className="day-ring-gone" d={arc(FIRST_ANGLE, angle(open.start), RADIUS)} />}
            {ticks.map(minutes => {
              const [x, y] = point(angle(minutes), RADIUS + 47);
              return <text key={minutes} className="day-ring-hour" x={x} y={y} dy=".35em" aria-hidden="true">{clock(minutes)}</text>;
            })}
            {timed.map(block => renderPiece(block, ''))}
            {drafted.map(block => renderPiece(block, drag?.blockId === block.id && drag.ghost.length ? 'is-moving' : 'is-mine'))}
            {drag?.ghost.map(block => renderPiece({ ...block, id: `ghost-${block.id}` }, 'is-ghost'))}
            {isToday && now >= hours.start && now <= hours.end && (() => {
              const [x, y] = point(angle(now), RADIUS - 39);
              return <circle className="day-ring-now" cx={x} cy={y} r="6" role="img" aria-label={`Now, ${clock(now)}`} />;
            })()}
          </svg>
          <div className="day-ring-middle">
            {focused ? <>
              <strong>{withoutCycleLabel(focused.modeName || tr("Planned"))}</strong>
              <span>{formatTime12h(focused.startTime)} – {formatTime12h(focused.endTime)}</span>
            </> : <>
              <b aria-hidden="true"><Rolling value={Math.floor(freeMinutes / 60)} /><small>h</small><Rolling value={freeMinutes % 60} /><small>min</small></b>
              <span aria-hidden="true">{isToday ? tr("still free today") : tr("free tomorrow")}</span>
              <span className="sr-only">{Math.floor(freeMinutes / 60)} hours {freeMinutes % 60} {tr("minutes free")}</span>
            </>}
          </div>
        </div>

        <div className="day-ring-side">
          <h3>{tr("To place")}</h3>
          {queue.length ? <ul>{queue.map(task => {
            const mine = draft.filter(block => block.taskId === task.id);
            const elsewhere = mine.length > 0 && mine[0].date !== date ? (isToday ? tr("Tomorrow, ") : tr("Today, ")) : '';
            const title = stripDateSuffix(task.title);
            const color = modes.find(mode => mode.id === task.modeId)?.color || TASK_COLOR;
            return <li key={task.id}>
              <button
                type="button" data-ring-task={task.id} aria-pressed={mine.length > 0} title={title} {...(mine.length ? {} : grab({ task }))}
                onClick={() => { if (suppressClick.current) { suppressClick.current = false; return; } if (mine.length) remove(task); else add(task, place(task)); }}
              >
                <i style={{ background: color }} aria-hidden="true" />
                <span><b>{title}</b><small>{mine.length ? elsewhere + mine.map(block => formatTime12h(block.startTime)).join(', ') : formatTiming(taskTiming(task, modes))}</small></span>
                {mine.length ? <X size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}
              </button>
            </li>;
          })}</ul> : <p>{tasks.some(task => !task.completed) ? tr("Every task already has a time.") : tr("No tasks yet. Add one on the Tasks page first.")}</p>}
          <footer>
            <p role="status">{message || (queue.length ? tr("Drag a task onto the C, or click it to use the first free spot.") : '')}</p>
            {autoStartEnabled && draft.some(block => block.modeId) && <p>{tr("Tasks with a mode start by themselves at their time.")}</p>}
            <button type="button" className="control-filled-button ui-radius-control" onClick={save}>{draft.length ? tr("Add to planner") : tr("Done")}</button>
          </footer>
        </div>
      </div>
      {/* Outside the panel: its entrance transform would shift a fixed child. */}
      {drag && <div className="day-ring-carried" style={{ left: drag.x, top: drag.y }} aria-hidden="true">{drag.title}</div>}
    </div>
  );
}
