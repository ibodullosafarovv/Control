import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { Calendar, CheckCircle2, ChevronUp, Plus } from 'lucide-react';
import { blockMirrorsTask } from '../services/scheduleBlockKind';
import { stripDateSuffix } from '../services/taskTitles';
import type { ThemeColors } from '../styles/themes';
import type { ScheduleBlock, StudyMode } from '../types';

interface PlannerAllDayProps {
  items: { block: ScheduleBlock; dayLabel?: string }[];
  modes: StudyMode[];
  theme: ThemeColors;
  onAdd: () => void;
  onEdit: (block: ScheduleBlock, event: MouseEvent<HTMLButtonElement>) => void;
}

export function PlannerAllDay({ items, modes, theme, onAdd, onEdit }: PlannerAllDayProps) {
  const [showItems, setShowItems] = useState(false);
  const controlRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const open = showItems && items.length > 0;

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (controlRef.current?.contains((controlRef.current.getRootNode() as Document | ShadowRoot).activeElement)) triggerRef.current?.focus();
      setShowItems(false);
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [open]);

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-2 z-[35] flex justify-center">
      <div
        ref={controlRef}
        className="pointer-events-auto relative flex items-center rounded-full border pl-1 pr-0.5"
        style={{ backgroundColor: theme.bgSecondary, borderColor: theme.border, color: theme.textSecondary }}
        onPointerEnter={event => { if (event.pointerType === 'mouse') setShowItems(true); }}
        onPointerLeave={event => {
          if (event.pointerType === 'mouse' && !event.currentTarget.contains((event.currentTarget.getRootNode() as Document | ShadowRoot).activeElement)) setShowItems(false);
        }}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) setShowItems(false);
        }}
      >
        <button
          ref={triggerRef}
          type="button"
          className="flex h-6 items-center gap-1.5 rounded-full px-1.5 text-[11px] enabled:cursor-pointer enabled:hover:bg-black/5 dark:enabled:hover:bg-white/10"
          disabled={items.length === 0}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setShowItems(visible => !visible)}
        >
          All day
          {items.length > 0 && (
            <>
              <span
                className="rounded-full px-1 text-[10px] font-medium tabular-nums"
                style={{ backgroundColor: `color-mix(in srgb, ${theme.accent} 15%, transparent)`, color: theme.textPrimary }}
              >
                {items.length}<span className="sr-only"> {items.length === 1 ? 'item' : 'items'}</span>
              </span>
              <ChevronUp aria-hidden="true" className={`h-3 w-3 ${open ? 'rotate-180' : ''}`} />
            </>
          )}
        </button>
        <div id={panelId} hidden={!open} className="absolute bottom-full left-1/2 w-max max-w-[min(22rem,calc(100vw-2rem))] -translate-x-1/2 pb-1.5">
          <div
            className="max-h-[min(18rem,40vh)] space-y-0.5 overflow-y-auto rounded-xl border p-1 shadow-lg"
            style={{ backgroundColor: theme.bgSecondary, borderColor: theme.border }}
          >
            {open && items.map(({ block, dayLabel }) => {
              const color = block.modeColor || modes.find(mode => mode.id === block.modeId)?.color || theme.accent;
              const Icon = blockMirrorsTask(block) ? CheckCircle2 : Calendar;
              const title = stripDateSuffix(block.modeName);
              return (
                <button
                  key={block.id}
                  type="button"
                  title={title}
                  onClick={event => { setShowItems(false); onEdit(block, event); }}
                  className="flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs font-medium hover:bg-black/5 dark:hover:bg-white/10"
                  style={{ color: theme.textPrimary }}
                >
                  <Icon aria-hidden="true" className="h-3 w-3 shrink-0" style={{ color }} />
                  <span className="flex-1 truncate">{title}</span>
                  {dayLabel && <span className="shrink-0 text-[10px]" style={{ color: theme.textSecondary }}>{dayLabel}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <button
          type="button"
          aria-label="Add all-day item"
          title="Add all-day item"
          className="grid h-6 w-6 cursor-pointer place-items-center rounded-full hover:bg-black/5 dark:hover:bg-white/10"
          onClick={() => { setShowItems(false); onAdd(); }}
        >
          <Plus aria-hidden="true" className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
