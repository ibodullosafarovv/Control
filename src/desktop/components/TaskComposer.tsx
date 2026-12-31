import { language, modeLabel, tr } from '../language';
import React, { useState } from 'react';
import { ChevronDown, Plus, X } from 'lucide-react';
import type { ModeFolder, StudyMode, TaskItem, TaskPriority } from '../types';
import { formatTime12h } from '../services/calendarGrid';
import { nearDay } from '../services/formatDate';
import { groupModesByFolder } from '../services/modeFolders';
import { readNewTask, type NewTask } from '../services/newTask';
import type { QuickPart } from '../services/quickAdd';
import { formatTiming, taskTiming, type TaskTiming } from '../services/taskTiming';
import { Menu, type MenuGroup } from './Menu';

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

  const { title, options, parts, mode, typedMode } = readNewTask(text, modes, { picked, ignored });

  const add = (start: boolean) => {
    if (!title) return;
    const task = onAddTask(title, options);
    if (typedMode) setPicked(typedMode);
    setText('');
    setIgnored(nothing);
    if (start) onStartControlWithTask(task);
  };

  // The mode has its own button beside these.
  const chips = parts.filter(({ part }) => part !== 'mode');

  const choose = (id: string) => {
    setPicked(id);
    // A mode picked by hand wins over one that was typed.
    if (typedMode) setIgnored(new Set([...ignored, 'mode']));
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
      {chips.length > 0 && <span className="task-composer-parts">
        {chips.map(({ part, label }) => (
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
      <button type="submit" disabled={!title} className="task-primary-button">{tr("Add")}</button>
      {menuAt && <Menu label={tr("Mode")} at={menuAt} groups={groups} onClose={() => setMenuAt(null)} />}
    </form>
  );
}
