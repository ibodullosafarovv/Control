import { language, modeLabel, tr } from '../language';
import React, { useState, useEffect, useRef } from 'react';
import {
  Search, CheckSquare, Timer, Calendar, Sliders, BarChart3, Settings,
  Play, Plus, Volume2, Sparkles, X, ArrowRight, StickyNote
} from 'lucide-react';
import { DayPlan, Note, ScheduleBlock, StudyMode, TaskItem, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { useModalFocus } from '../hooks/useModalFocus';
import { findEvents, findNotes, searchCommands } from '../services/commandSearch';
import { formatTime12h } from '../services/calendarGrid';
import { nearDay } from '../services/formatDate';
import { readNewTask, type NewTask } from '../services/newTask';
import { localDayKey } from '../services/progress';
import { stripDateSuffix } from '../services/taskTitles';
import { shortcutLabel } from '../services/platform';
import { NavTab } from './Header';
import { shortcutForTab } from './navigation';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectTab: (tab: NavTab) => void;
  modes: StudyMode[];
  tasks: TaskItem[];
  notes?: Note[];
  plans: Record<string, DayPlan>;
  theme: ThemeId;
  focusMinutes: number;
  onStartSession: (mode: StudyMode) => void;
  onAddTask: (title: string, options?: NewTask) => void;
  onOpenTask: (task: TaskItem) => void;
  onStartTask: (task: TaskItem) => void;
  onOpenNote: (noteId: string) => void;
  onOpenEvent: (block: ScheduleBlock) => void;
}

interface PaletteItem {
  id: string;
  category: 'Modes' | 'Navigation' | 'Tasks' | 'Notes' | 'Events';
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  action: () => void;
  startsSession?: boolean;
  badge?: string;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  onSelectTab,
  modes,
  tasks,
  notes = [],
  plans,
  theme,
  focusMinutes,
  onStartSession,
  onStartTask,
  onAddTask,
  onOpenTask,
  onOpenNote,
  onOpenEvent,
}) => {
  const currentTheme = THEMES[theme];
  const isDark = currentTheme.isDark;

  const [query, setQuery] = useState('');
  // Null means nothing chosen by hand yet, so the safe default applies.
  const [chosenIndex, setChosenIndex] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useModalFocus(isOpen);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setChosenIndex(null);
      inputRef.current?.focus();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const openTasks = tasks.filter((t) => !t.completed);
  // Build all searchable commands
  const allItems: PaletteItem[] = [
    // 1. Navigation (badges follow the header section order)
    {
      id: 'nav-timer',
      category: 'Navigation',
      title: tr("Focus"),
      icon: <Timer className="w-4 h-4 text-emerald-500" />,
      action: () => { onSelectTab('timer'); onClose(); },
      badge: shortcutLabel(shortcutForTab('timer') ?? ''),
    },
    {
      id: 'nav-tasks',
      category: 'Navigation',
      title: tr("Tasks"),
      icon: <CheckSquare className="w-4 h-4 text-sky-500" />,
      action: () => { onSelectTab('tasks'); onClose(); },
      badge: shortcutLabel(shortcutForTab('tasks') ?? ''),
    },
    {
      id: 'nav-planner',
      category: 'Navigation',
      title: tr("Planner"),
      icon: <Calendar className="w-4 h-4 text-violet-500" />,
      action: () => { onSelectTab('planner'); onClose(); },
      badge: shortcutLabel(shortcutForTab('planner') ?? ''),
    },
    {
      id: 'nav-notes',
      category: 'Navigation',
      title: tr("Notes"),
      icon: <StickyNote className="w-4 h-4 text-amber-500" />,
      action: () => { onSelectTab('notes'); onClose(); },
      badge: shortcutLabel(shortcutForTab('notes') ?? ''),
    },
    {
      id: 'nav-history',
      category: 'Navigation',
      title: tr("Stats"),
      icon: <BarChart3 className="w-4 h-4 text-cyan-500" />,
      action: () => { onSelectTab('history'); onClose(); },
      badge: shortcutLabel(shortcutForTab('history') ?? ''),
    },
    {
      id: 'nav-settings',
      category: 'Navigation',
      title: tr("Settings"),
      icon: <Settings className="w-4 h-4 text-slate-400" />,
      action: () => { onSelectTab('settings'); onClose(); },
      badge: shortcutLabel(shortcutForTab('settings') ?? ''),
    },
    {
      id: 'nav-modes',
      category: 'Navigation',
      title: tr("Modes"),
      icon: <Sliders className="w-4 h-4 text-pink-500" />,
      action: () => { onSelectTab('modes'); onClose(); },
      badge: tr("Modes"),
    },

    // 2. Study Modes Quick Launch
    ...modes.map((m) => ({
      id: `mode-${m.id}`,
      category: "Modes" as const,
      title: `${language === 'ru' ? 'Запустить' : 'Start'} ${modeLabel(m)}`,
      startsSession: true,
      subtitle: language === 'ru' ? `${focusMinutes} мин · Сайтов: ${m.blocklist.length} · Приложений: ${(m.blockedApps || []).length}` : `${focusMinutes} min · ${m.blocklist.length} sites · ${(m.blockedApps || []).length} apps blocked`,
      icon: <Play className="w-4 h-4 text-emerald-500 fill-current" />,
      action: () => {
        onStartSession(m);
        onClose();
      },
      badge: tr("Launch"),
    })),

    // Tasks open first. Starting one is a separate, clearly named choice.
    ...openTasks.map((t) => ({
      id: `open-${t.id}`,
      category: "Tasks" as const,
      title: stripDateSuffix(t.title),
      icon: <CheckSquare className="w-4 h-4 text-sky-500" />,
      action: () => { onOpenTask(t); onClose(); },
      badge: tr("Open"),
    })),
    ...findEvents(plans, query, localDayKey(new Date())).map((block) => ({
      id: `event-${block.id}`,
      category: "Events" as const,
      title: block.modeName,
      subtitle: [nearDay(block.date), !block.allDay && formatTime12h(block.startTime), block.location].filter(Boolean).join(', '),
      icon: <Calendar className="w-4 h-4 text-violet-500" />,
      action: () => { onOpenEvent(block); onClose(); },
      badge: tr("Open"),
    })),
    ...findNotes(notes, query).map(({ note, title, preview }) => ({
      id: `note-${note.id}`,
      category: "Notes" as const,
      title,
      subtitle: preview,
      icon: <StickyNote className="w-4 h-4 text-amber-500" />,
      action: () => { onOpenNote(note.id); onClose(); },
      badge: tr("Open"),
    })),
    ...(query.trim() ? openTasks : []).map((t) => ({
      id: `task-${t.id}`,
      startsSession: true,
      category: "Tasks" as const,
      title: language === 'ru' ? `Начать: ${stripDateSuffix(t.title)}` : `Start: ${stripDateSuffix(t.title)}`,
      icon: <Play className="w-4 h-4 text-emerald-500 fill-current" />,
      action: () => {
        onStartTask(t);
        onClose();
      },
      badge: tr("Start timer"),
    })),
  ];

  const { results: filtered, selected } = searchCommands(allItems, query);
  const written = readNewTask(query, modes);
  // "tomorrow" on its own leaves no title, so it stays the title.
  const newTitle = written.title || query.trim();
  const newParts = written.title ? written.parts : [];
  // Adding a task comes last. Enter only does it by default when nothing was found and the words clearly describe a task.
  const createIndex = newTitle ? filtered.length : -1;
  const count = filtered.length + (newTitle ? 1 : 0);
  const selectedIndex = chosenIndex ?? (!filtered.length && newParts.length ? createIndex : selected);
  const addTask = () => { onAddTask(newTitle, written.title ? written.options : undefined); onClose(); };

  // Keyboard navigation inside palette
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (count) setChosenIndex((selectedIndex + 1) % count);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (count) setChosenIndex(selectedIndex <= 0 ? count - 1 : selectedIndex - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // A held key must not run whatever the list shows next.
      if (e.repeat || e.nativeEvent.isComposing) return;
      if (selectedIndex === createIndex) addTask();
      else filtered[selectedIndex]?.action();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 p-4 select-none">
      {/* Backdrop */}
      <div 
        onClick={onClose}
        className="absolute inset-0 bg-transparent transition-opacity duration-200"
      />

      {/* Palette Card */}
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={tr("Commands")}
        className="relative w-full max-w-2xl ui-radius-panel border shadow-2xl z-10 overflow-hidden flex flex-col animate-modal-in max-h-[75vh]"
        style={{
          backgroundColor: isDark ? '#0e101a' : '#ffffff',
          borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.12)',
        }}
      >
        {/* Search Input Bar */}
        <div 
          className="flex items-center px-5 py-4 border-b space-x-3"
          style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
        >
          <Search className="w-5 h-5 text-sky-500 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label={tr("Search everything")}
            aria-expanded={count > 0}
            aria-controls="command-palette-results"
            aria-autocomplete="list"
            aria-activedescendant={selectedIndex >= 0 && selectedIndex < count ? `command-option-${selectedIndex}` : undefined}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setChosenIndex(null);
            }}
            onKeyDown={handleKeyDown}
            placeholder={tr("Search tasks, events, notes…")}
            className="flex-1 bg-transparent text-base font-semibold outline-none placeholder-slate-500"
            style={{ color: currentTheme.textPrimary }}
          />
          <kbd 
            className="text-[10px] font-mono px-2 py-1 ui-radius-control liquid-glass border font-bold"
            style={{ color: currentTheme.textMuted }}
          >
            ESC
          </kbd>
        </div>

        {/* Results List */}
        <div id="command-palette-results" role="listbox" aria-label={tr("Results")} className="flex-1 overflow-y-auto p-3 space-y-1">
          {filtered.map((item, index) => {
            const isSelected = selectedIndex === index;

            return (
              <div
                key={item.id}
                id={`command-option-${index}`}
                role="option"
                aria-selected={isSelected}
                onClick={item.action}
                onMouseMove={() => setChosenIndex(index)}
                className={`p-3 ui-radius-control flex items-center justify-between cursor-pointer transition-all ${
                  isSelected
                    ? isDark
                      ? 'bg-white/15 border border-white/20 shadow-md'
                      : 'bg-black/8 border border-black/10 shadow-sm'
                    : 'border border-transparent hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                <div className="flex items-center space-x-3.5 min-w-0">
                  <div 
                    className="p-2 ui-radius-control liquid-glass shrink-0"
                    style={{ color: currentTheme.textPrimary }}
                  >
                    {item.icon}
                  </div>
                  <div className="min-w-0">
                    <span 
                      className="text-sm font-bold block truncate"
                      style={{ color: currentTheme.textPrimary }}
                    >
                      {item.title}
                    </span>
                    {item.subtitle && (
                      <span 
                        className="text-xs block truncate"
                        style={{ color: currentTheme.textSecondary }}
                      >
                        {item.subtitle}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center space-x-2 shrink-0 ml-3">
                  {item.badge && (
                    <span 
                      className="text-[10px] font-mono px-2 py-0.5 rounded-full liquid-glass border font-semibold"
                      style={{ color: currentTheme.textSecondary }}
                    >
                      {item.badge}
                    </span>
                  )}
                  {isSelected && (
                    <ArrowRight className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  )}
                </div>
              </div>
            );
          })}

          {/* Adding a task, always last and always explicit */}
          {newTitle && (
            <div
              id={`command-option-${createIndex}`}
              role="option"
              aria-selected={selectedIndex === createIndex}
              onClick={addTask}
              onMouseMove={() => setChosenIndex(createIndex)}
              className={`p-3 ui-radius-control flex items-center justify-between cursor-pointer transition-all ${
                selectedIndex === createIndex
                  ? isDark
                    ? 'bg-sky-500/20 text-sky-800 dark:text-sky-300 border border-sky-400/40 shadow-sm'
                    : 'bg-sky-50 text-sky-900 border border-sky-300 shadow-sm'
                  : 'hover:bg-black/5 dark:hover:bg-white/5'
              }`}
            >
              <div className="flex items-center space-x-3">
                <div className="p-2 ui-radius-control bg-sky-700 text-white shadow-md">
                  <Plus className="w-4 h-4" />
                </div>
                <div>
                  <span 
                    className="text-sm font-bold block"
                    style={{ color: currentTheme.textPrimary }}
                  >
                    {tr("Add task “")}{newTitle}”
                  </span>
                  <span 
                    className="text-xs"
                    style={{ color: currentTheme.textSecondary }}
                  >
                    {newParts.map(({ label }) => label).join(' · ') || tr("Adds it to Tasks without starting a timer")}
                  </span>
                </div>
              </div>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-500 font-bold">
                {tr("Add")}
              </span>
            </div>
          )}
        </div>

        {/* Footer Shortcut Bar */}
        <div 
          className="px-5 py-2.5 border-t flex items-center justify-between text-[11px] font-mono"
          style={{ 
            borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
            color: currentTheme.textMuted 
          }}
        >
          <div className="flex items-center space-x-3">
            <span>{tr("↑↓ Navigate")}</span>
            <span>·</span>
            <span>{selectedIndex < 0 ? tr("↓ Choose first") : tr("↵ Select")}</span>
            <span>·</span>
            <span>{tr("ESC Close")}</span>
          </div>
          <span>{tr("Control Spotlight")}</span>
        </div>
      </div>
    </div>
  );
};
