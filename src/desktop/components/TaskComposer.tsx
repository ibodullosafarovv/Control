import { language, modeLabel, tr } from '../language';
import React, { useState } from 'react';
import { ChevronDown, Plus, X } from 'lucide-react';
import type { ModeFolder, StudyMode, TaskItem, TaskPriority } from '../types';
import { formatTime12h } from '../services/calendarGrid';
import { nearDay } from '../services/formatDate';
import { groupModesByFolder } from '../services/modeFolders';
import { parseQuickTask, type QuickPart } from '../services/quickAdd';
import { formatTiming, taskTiming, type TaskTiming } from '../services/taskTiming';
import { Menu, type MenuGroup } from './Menu';

/** Everything that can be chosen while a task is being written. */
export interface NewTask {
  modeId?: string;
  timing?: TaskTiming;
  priority?: TaskPriority;
  date?: string;
  time?: string;
}

export interface TaskComposerProps {
  modes: StudyMode[];
  modeFolders?: ModeFolder[];
  onAddTask: (title: string, options?: NewTask) => TaskItem;
  onStartControlWithTask: (task: TaskItem) => void;
}

const nothing: ReadonlySet<QuickPart> = new Set();

/** One line for a new task. It understands a length, a day, a time, #mode and !high. */
export function TaskComposer({ modes, modeFolders, onAddTask, onStartControlWithTask }: TaskComposerProps) {
  // Typing stays in here, so it never redraws the list below.
  const [text, setText] = useState('');
  const [ignored, setIgnored] = useState(nothing);
  // Undefined follows the first mode. An empty one is an explicit "No mode".
  const [picked, setPicked] = useState<string>();
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);

  const parsed = parseQuickTask(text, modes, new Date(), ignored);
  const modeId = parsed.modeId ?? picked ?? modes[0]?.id;
  const mode = modes.find(item => item.id === modeId);
  const base = taskTiming({ modeId: mode?.id }, modes);
  const timing = parsed.minutes === undefined ? base : { ...base, work: parsed.minutes, cycles: parsed.cycles ?? 1 };

  const add = (start: boolean) => {
    if (!parsed.title) return;
    const task = onAddTask(parsed.title, { modeId: mode?.id, timing, priority: parsed.priority, date: parsed.date, time: parsed.time });
    if (parsed.modeId) setPicked(parsed.modeId);
    setText('');
    setIgnored(nothing);
    if (start) onStartControlWithTask(task);
  };

  const parts: { part: QuickPart; label: string }[] = [];
  if (parsed.minutes !== undefined) parts.push({ part: 'length', label: formatTiming(timing) });
  if (parsed.date) parts.push({ part: 'date', label: nearDay(parsed.date) });
  if (parsed.time) parts.push({ part: 'time', label: formatTime12h(parsed.time) });
  if (parsed.priority) parts.push({ part: 'priority', label: parsed.priority === 'high' ? tr("High") : parsed.priority === 'low' ? tr("Low") : tr("Medium") });

  const choose = (id: string) => {
    setPicked(id);
    // A mode picked by hand wins over one that was typed.
    if (parsed.modeId) setIgnored(new Set([...ignored, 'mode']));
  };
  const groups: MenuGroup[] = groupModesByFolder(modes, modeFolders ?? []).filter(group => group.modes.length).map((group, _, all) => ({
    name: all.some(item => item.folder) ? group.folder?.name ?? tr("Ungrouped") : undefined,
    items: group.modes.map(item => ({ label: modeLabel(item), color: item.color, checked: item.id === mode?.id, onSelect: () => choose(item.id) })),
  }));
  groups.push({ items: [{ label: tr("No mode"), color: 'color-mix(in srgb, currentColor 30%, transparent)', checked: !mode, onSelect: () => choose('') }] });

  return (
    <form className="task-composer" onSubmit={event => { event.preventDefault(); add(false); }}>
      <Plus size={16} aria-hidden="true" className="task-composer-plus" />
      <input
        type="text" value={text} aria-label={tr("New task")} autoComplete="off" className="task-composer-input"
        placeholder={tr("Add a task, like “Maths 30m tomorrow 16:00”")}
        onChange={event => { setText(event.target.value); if (!event.target.value) setIgnored(nothing); }}
        onKeyDown={event => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); add(true); }
          else if (event.key === 'Escape' && text) { event.stopPropagation(); setText(''); setIgnored(nothing); }
        }}
      />
      {parts.length > 0 && <span className="task-composer-parts">
        {parts.map(({ part, label }) => (
          <button key={part} type="button" title={tr("Keep it as words")} aria-label={language === 'ru' ? `${label}: оставить словами` : `${label}: keep it as words`}
            onClick={() => setIgnored(new Set([...ignored, part]))}>{label}<X size={11} aria-hidden="true" /></button>
        ))}
      </span>}
      <button type="button" className="task-mode-picker" aria-haspopup="menu" aria-expanded={!!menuAt}
        aria-label={`${tr("Mode")}: ${mode ? modeLabel(mode) : tr("No mode")}`}
        onClick={event => { const box = event.currentTarget.getBoundingClientRect(); setMenuAt({ x: box.left, y: box.bottom + 6 }); }}>
        <i style={{ background: mode?.color ?? 'color-mix(in srgb, currentColor 30%, transparent)' }} aria-hidden="true" />
        <span>{mode ? modeLabel(mode) : tr("No mode")}</span>
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      <button type="submit" disabled={!parsed.title} className="task-primary-button">{tr("Add")}</button>
      {menuAt && <Menu label={tr("Mode")} at={menuAt} groups={groups} onClose={() => setMenuAt(null)} />}
    </form>
  );
}
