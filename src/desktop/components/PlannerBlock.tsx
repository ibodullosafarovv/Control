import { tr } from '../language';
import type { CSSProperties, MouseEvent, PointerEvent } from 'react';
import { Bell, Play } from 'lucide-react';
import { blockSpan } from '../features/planner/placeTask';
import { formatTime12h, minutesToY, type OverlapPlacement } from '../services/calendarGrid';
import { blockKindOf, blockMirrorsTask } from '../services/scheduleBlockKind';
import { stripDateSuffix } from '../services/taskTitles';
import type { ScheduleBlock } from '../types';

const GAP = 2;
/** Readable height of a short entry. It never grows into the next one. */
const MIN_HEIGHT = 20;

export interface BlockHandlers {
  onOpen: (block: ScheduleBlock, event: MouseEvent<HTMLElement>) => void;
  onMenu: (block: ScheduleBlock, event: MouseEvent) => void;
  onGrab: (event: PointerEvent, block: ScheduleBlock, mode: 'move' | 'resize' | 'resize-start') => void;
  onSelect: (id: string) => void;
}

interface PlannerBlockProps extends BlockHandlers {
  block: ScheduleBlock;
  color: string;
  place?: OverlapPlacement;
  /** Minutes where the next entry in the same space starts. */
  horizon?: number;
  hourHeight: number;
  /** One narrow column of a week. */
  narrow: boolean;
  /** Its mode, when there is room for it. */
  detail?: string;
  done: boolean;
  held: boolean;
  selected: boolean;
  onStart?: () => void;
}

/** One planned thing on the hours: a colour, a name and a time. The rest is in its card and its menu. */
export function PlannerBlock({ block, color, place, horizon = 24 * 60, hourHeight, narrow, detail, done, held, selected, onStart, onOpen, onMenu, onGrab, onSelect }: PlannerBlockProps) {
  const { start, end } = blockSpan(block);
  const { left, width } = place ?? { left: 0, width: 1 };
  const room = (horizon - start) / 60 * hourHeight - GAP;
  const height = Math.max(4, Math.min(Math.max(MIN_HEIGHT, (end - start) / 60 * hourHeight - GAP), room));
  const small = height < 40;
  const title = stripDateSuffix(block.modeName);
  const time = `${formatTime12h(block.startTime)} – ${formatTime12h(block.endTime)}`;
  return (
    <div
      className="planner-block" data-glide={block.id} data-block={block.id} data-glide-width data-small={small || undefined}
      data-done={done || undefined} data-held={held || undefined} data-selected={selected || undefined}
      style={{
        '--block': color, top: minutesToY(start, 0, hourHeight), height,
        left: `calc(${left * 100}% + 1px)`, width: `calc(${width * 100}% - 3px)`,
      } as CSSProperties}
      onPointerDown={event => onGrab(event, block, 'move')}
      onContextMenu={event => onMenu(block, event)}
    >
      <button type="button" className="planner-block-open" title={title} aria-label={`${title}, ${time}`}
        onClick={event => onOpen(block, event)} onFocus={() => onSelect(block.id)}>
        <b>{blockKindOf(block) === 'reminder' && <Bell size={11} aria-hidden="true" />}{title}</b>
        <small>{narrow || small ? formatTime12h(block.startTime) : time}{detail && !small && ` · ${detail}`}</small>
      </button>
      {onStart && !narrow && height >= 26 && <button type="button" className="planner-block-play" title={tr("Start focus")} aria-label={`${tr("Start focus")}: ${title}`}
        onPointerDown={event => event.stopPropagation()} onClick={onStart}><Play size={12} fill="currentColor" aria-hidden="true" /></button>}
      {/* A task's length is set on the task, so only events stretch. */}
      {!blockMirrorsTask(block) && <>
        {!small && <i data-edge="start" title={tr("Drag to change start time")} onPointerDown={event => onGrab(event, block, 'resize-start')} />}
        <i data-edge="end" title={tr("Drag to resize")} onPointerDown={event => onGrab(event, block, 'resize')} />
      </>}
    </div>
  );
}
