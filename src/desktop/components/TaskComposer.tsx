import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Play, Plus, Sparkles, X } from 'lucide-react';
import type { GoogleTaskSyncStatus, ModeFolder, StudyMode, TaskItem, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { useModalFocus } from '../hooks/useModalFocus';
import { defaultGoogleTaskDestination } from '../services/googleTaskData';
import { groupModesByFolder } from '../services/modeFolders';
import { DEFAULT_WORK_MINUTES, DEFAULT_BREAK_MINUTES, DEFAULT_CYCLES } from '../services/sessionFlow';
import { DynamicIcon } from './DynamicIcon';
import { ModeViewToggle } from './ModeViewToggle';
import { useModeViewPref } from './useModeViewPref';

export interface TaskComposerProps {
  googleTasks?: GoogleTaskSyncStatus;
  modes: StudyMode[];
  modeFolders?: ModeFolder[];
  onAddTask: (title: string, modeId?: string, cycles?: number, workMinutes?: number, breakMinutes?: number, destination?: TaskItem['googleTask']) => TaskItem;
  onStartControlWithTask: (task: TaskItem, modeOverride?: StudyMode) => void;
  theme: ThemeId;
}

// Keep draft edits local so typing never reconciles the queue or completed rows.
export function TaskComposer({ modes, modeFolders, googleTasks, theme, onAddTask, onStartControlWithTask }: TaskComposerProps) {
  const currentTheme = THEMES[theme];
  const isDark = currentTheme.isDark;
  const [newTitle, setNewTitle] = useState('');
  const googleDestination = defaultGoogleTaskDestination(googleTasks);
  const [composerMode, setComposerMode] = useState<{
    // Undefined follows the default selection. Null is an explicit No Mode choice.
    modeId?: string | null;
    cycles?: number;
    workMinutes?: number;
    breakMinutes?: number;
  }>({});
  const previousComposerModeId = useRef<string | undefined>(undefined);
  const [modePickerView, setModePickerView] = useModeViewPref();

  // Mode Selection Modal state for adding task
  const [isModeModalOpen, setIsModeModalOpen] = useState(false);
  const taskSettingsRef = useModalFocus(isModeModalOpen);
  const [modalSelectedModeId, setModalSelectedModeId] = useState<string>();
  // Time and cycles chosen for the task being written (per-task, not per-mode).
  const [pendingTaskCycles, setPendingTaskCycles] = useState<number>(DEFAULT_CYCLES);
  const [pendingTaskWorkMinutes, setPendingTaskWorkMinutes] = useState<number>(DEFAULT_WORK_MINUTES);
  const [pendingTaskBreakMinutes, setPendingTaskBreakMinutes] = useState<number>(DEFAULT_BREAK_MINUTES);

  const selectedMode = composerMode.modeId === null
    ? undefined
    : modes.find((m) => m.id === composerMode.modeId) ?? modes[0];
  const selectedModeName = selectedMode?.name ?? 'No Mode';

  // Folder-grouped mode ordering for the pickers (flat key order untouched).
  const folderNameById = new Map((modeFolders || []).map((f) => [f.id, f.name]));
  const showFolderLabels = (modeFolders?.length || 0) > 0;
  const presetGroups = isModeModalOpen ? groupModesByFolder(modes, modeFolders || []) : [];
  const orderedModes = presetGroups.flatMap((group) => group.modes);
  const modeGroupLabel = (folderId?: string) =>
    showFolderLabels ? (folderId ? folderNameById.get(folderId) || 'Ungrouped' : 'Ungrouped') : '';
  const modePickerEntries: Array<{ label: string | null; m: StudyMode; idx: number }> = (() => {
    const entries: Array<{ label: string | null; m: StudyMode; idx: number }> = [];
    let prev: string | null = null;
    for (const m of orderedModes) {
      const label = modeGroupLabel(m.folderId);
      const show = showFolderLabels && label !== prev;
      prev = label;
      entries.push({ label: show ? label : null, m, idx: modes.indexOf(m) });
    }
    return entries;
  })();

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    onAddTask(newTitle.trim(), selectedMode?.id, composerMode.cycles, composerMode.workMinutes, composerMode.breakMinutes, googleDestination);
    setNewTitle('');
    setComposerMode({ modeId: selectedMode?.id ?? composerMode.modeId });
  };

  const openTaskModes = () => {
    setModalSelectedModeId(selectedMode?.id);
    setPendingTaskCycles(composerMode.cycles ?? DEFAULT_CYCLES);
    setPendingTaskWorkMinutes(composerMode.workMinutes ?? DEFAULT_WORK_MINUTES);
    setPendingTaskBreakMinutes(composerMode.breakMinutes ?? DEFAULT_BREAK_MINUTES);
    setIsModeModalOpen(true);
  };

  const applyTaskMode = () => {
    setComposerMode({
      modeId: modalSelectedModeId ?? null,
      cycles: pendingTaskCycles,
      workMinutes: pendingTaskWorkMinutes,
      breakMinutes: pendingTaskBreakMinutes,
    });
    setIsModeModalOpen(false);
  };

  const handleConfirmAdd = useCallback((action: 'start' | 'queue') => {
    const title = newTitle.trim();
    if (!title) return;
    const chosenMode = modes.find((m) => m.id === modalSelectedModeId);
    const newTask = onAddTask(
      title,
      chosenMode?.id,
      pendingTaskCycles,
      pendingTaskWorkMinutes,
      pendingTaskBreakMinutes,
      googleDestination,
    );
    setNewTitle('');
    setComposerMode({ modeId: chosenMode?.id ?? null });
    setIsModeModalOpen(false);

    if (action === 'start') {
      onStartControlWithTask(newTask, chosenMode);
    }
  }, [googleDestination, modalSelectedModeId, modes, newTitle, onAddTask, onStartControlWithTask, pendingTaskBreakMinutes, pendingTaskCycles, pendingTaskWorkMinutes]);

  // Keyboard navigation inside the Mode Selection Modal
  useEffect(() => {
    if (!isModeModalOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsModeModalOpen(false);
        return;
      }

      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'Enter') {
        if (!e.shiftKey && e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        if (e.shiftKey) {
          handleConfirmAdd('queue');
        } else {
          handleConfirmAdd('start');
        }
      } else if (e.key >= '1' && e.key <= '9') {
        const idx = parseInt(e.key, 10) - 1;
        if (modes[idx]) {
          setModalSelectedModeId(modes[idx].id);
        }
      } else if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(e.key)) {
        e.preventDefault();
        // No Mode is the first option. Number shortcuts still refer to saved modes.
        const currentIndex = modes.findIndex((m) => m.id === modalSelectedModeId) + 1;
        const optionCount = modes.length + 1;
        const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
        const nextIndex = (currentIndex + step + optionCount) % optionCount;
        setModalSelectedModeId(modes[nextIndex - 1]?.id);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleConfirmAdd, isModeModalOpen, modalSelectedModeId, modes]);

  return (
    <>
      <form onSubmit={handleCreate} className="task-composer">
        <input
          type="text"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="Add a task…"
          aria-label="New task"
          className="task-composer-input"
        />
        <button
          type="button"
          className="task-mode-picker"
          style={{ '--task-mode-color': selectedMode?.color || currentTheme.textSecondary } as React.CSSProperties}
          onClick={openTaskModes}
          onContextMenu={(event) => {
            event.preventDefault();
            if (selectedMode) {
              previousComposerModeId.current = selectedMode.id;
              setComposerMode((current) => ({ ...current, modeId: null }));
            } else {
              const previousMode = modes.find((mode) => mode.id === previousComposerModeId.current) ?? modes[0];
              if (previousMode) setComposerMode((current) => ({ ...current, modeId: previousMode.id }));
            }
          }}
          aria-label={`Choose task mode (current: ${selectedModeName})`}
          aria-haspopup="dialog"
          aria-expanded={isModeModalOpen}
          title={`${selectedModeName} · Right-click to ${selectedMode ? 'clear' : 'restore'} mode`}
        >
          <DynamicIcon name={selectedMode?.icon || 'Shield'} className="w-4 h-4 shrink-0" />
          <span className="truncate">{selectedModeName}</span>
          <ChevronDown size={13} className="shrink-0" aria-hidden="true" />
        </button>
        <button type="submit" disabled={!newTitle.trim()} className="task-primary-button">
          <Plus size={15} aria-hidden="true" />
          Add Task
        </button>
      </form>

      {isModeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 select-none">
          {/* Backdrop */}
          <div
            onClick={() => setIsModeModalOpen(false)}
            className="absolute inset-0 bg-transparent transition-opacity animate-in fade-in duration-200"
          />

          {/* Modal Container */}
          <div
            ref={taskSettingsRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Task settings"
            className="relative w-full max-w-xl p-6 sm:p-7 ui-radius-panel border shadow-2xl z-10 space-y-5 animate-modal-in"
            style={{
              backgroundColor: isDark ? '#0f111c' : '#ffffff',
              borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.12)',
            }}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between">
              <div className="space-y-1">
                <div className="flex items-center space-x-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-sky-500 animate-pulse shadow-[0_0_8px_rgba(56,189,248,0.8)]" />
                  <span
                    className="text-xs font-mono font-bold uppercase tracking-wider text-sky-500"
                  >
                    SELECT CONTROL MODE
                  </span>
                </div>
                <h2
                  className="text-lg font-bold"
                  style={{ color: currentTheme.textPrimary }}
                >
                  Choose How to Accomplish This Task
                </h2>
              </div>
              <button
                onClick={() => setIsModeModalOpen(false)}
                className="p-1.5 ui-radius-control hover:opacity-70 transition-opacity cursor-pointer"
                style={{ color: currentTheme.textSecondary }}
                title="Cancel (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {newTitle.trim() && (
              <div
                className="px-4 py-3 ui-radius-control liquid-glass border flex items-center space-x-2.5"
                style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
              >
                <Sparkles className="w-4 h-4 text-sky-500 shrink-0" />
                <span className="text-sm font-semibold truncate flex-1" style={{ color: currentTheme.textPrimary }}>
                  {newTitle.trim()}
                </span>
              </div>
            )}

            {/* Modes Cards Grid */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono" style={{ color: currentTheme.textSecondary }}>
                <span>AVAILABLE MODES</span>
                <span className="flex items-center gap-2">
                  {modes.length > 0 && <span className="hidden sm:inline">Press keys [1 - {Math.min(9, modes.length)}] or arrows</span>}
                  <ModeViewToggle view={modePickerView} onChange={setModePickerView} theme={theme} />
                </span>
              </div>

              <div className={modePickerView === 'grid' ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[300px] overflow-y-auto pr-1' : 'space-y-1.5 max-h-[300px] overflow-y-auto pr-1'}>
                <button
                  type="button"
                  aria-pressed={modalSelectedModeId === undefined}
                  onClick={() => setModalSelectedModeId(undefined)}
                  className="task-mode-option flex w-full items-center justify-between gap-2.5 text-xs font-bold sm:col-span-2"
                >
                  No Mode
                  {modalSelectedModeId === undefined && <Check size={14} aria-hidden="true" />}
                </button>
                {modePickerEntries.map(({ label, m, idx }) => {
                  const isSelected = m.id === modalSelectedModeId;
                  return (
                    <React.Fragment key={m.id}>
                      {label && (
                        <div
                          className="sm:col-span-2 text-[10px] font-mono font-bold uppercase tracking-widest pt-1.5"
                          style={{ color: currentTheme.textMuted }}
                        >
                          {label}
                        </div>
                      )}
                      {modePickerView === 'grid' ? (                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setModalSelectedModeId(m.id)}
                      className={`p-3.5 ui-radius-control text-left transition-all cursor-pointer border relative group ${
                        isSelected
                          ? isDark
                            ? 'bg-sky-500/15 border-sky-400 shadow-[0_0_15px_rgba(56,189,248,0.25)]'
                            : 'bg-sky-50 border-sky-500 shadow-md'
                          : 'liquid-glass border hover:scale-[1.01]'
                      }`}
                      style={{
                        borderColor: isSelected
                          ? undefined
                          : isDark
                          ? 'rgba(255,255,255,0.08)'
                          : 'rgba(0,0,0,0.06)',
                      }}
                    >
                      {/* Top Row: Icon, Name, Key Badge */}
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="flex items-center space-x-2">
                          <span
                            className="p-1 ui-radius-control"
                            style={{
                              backgroundColor: `${m.color || '#38bdf8'}20`,
                              color: m.color || '#38bdf8'
                            }}
                          >
                            <DynamicIcon name={m.icon || 'Shield'} className="w-3.5 h-3.5" />
                          </span>
                          <span
                            className="text-xs font-bold truncate"
                            style={{ color: isSelected ? undefined : currentTheme.textPrimary }}
                          >
                            {m.name}
                          </span>
                        </div>

                        <div className="flex items-center space-x-1.5">
                          {idx < 9 && (
                            <kbd
                              className="text-[10px] font-mono px-1.5 py-0.2 ui-radius-control liquid-glass opacity-70"
                              style={{ color: currentTheme.textSecondary }}
                            >
                              {idx + 1}
                            </kbd>
                          )}
                          <span
                            className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center ${
                              isSelected ? 'border-sky-500 bg-sky-500 text-white' : 'border-zinc-500/40'
                            }`}
                          >
                            {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </span>
                        </div>
                      </div>

                      {/* Mode Details */}
                      <div className="flex items-center space-x-2 text-[11px] font-mono opacity-80" style={{ color: currentTheme.textSecondary }}>
                        <span>{modeGroupLabel(m.folderId) || 'Ungrouped'}</span>
                        <span>·</span>
                        <span>{m.blocklist.length + (m.blockedApps?.length || 0)} blocked</span>
                      </div>
                    </button>
                      ) : (
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setModalSelectedModeId(m.id)}
                        className={`w-full p-2.5 ui-radius-control flex items-center gap-2.5 text-left transition-all cursor-pointer border ${
                          isSelected
                            ? isDark
                              ? 'bg-sky-500/15 border-sky-400'
                              : 'bg-sky-50 border-sky-500'
                            : 'liquid-glass border'
                        }`}
                        style={{
                          borderColor: isSelected
                            ? undefined
                            : isDark
                            ? 'rgba(255,255,255,0.08)'
                            : 'rgba(0,0,0,0.06)',
                        }}
                      >
                        <span
                          className="p-1 ui-radius-control shrink-0"
                          style={{
                            backgroundColor: `${m.color || '#38bdf8'}20`,
                            color: m.color || '#38bdf8',
                          }}
                        >
                          <DynamicIcon name={m.icon || 'Shield'} className="w-3.5 h-3.5" />
                        </span>
                        <span className="flex-1 min-w-0">
                          <span
                            className="text-xs font-bold block truncate"
                            style={{ color: currentTheme.textPrimary }}
                          >
                            {m.name}
                          </span>
                          <span
                            className="text-[11px] font-mono opacity-70"
                            style={{ color: currentTheme.textSecondary }}
                          >
                            {modeGroupLabel(m.folderId) || 'Ungrouped'} · {m.blocklist.length + (m.blockedApps?.length || 0)} blocked
                          </span>
                        </span>
                        {idx < 9 && (
                          <kbd
                            className="text-[10px] font-mono px-1.5 py-0.2 ui-radius-control liquid-glass opacity-70 shrink-0"
                            style={{ color: currentTheme.textSecondary }}
                          >
                            {idx + 1}
                          </kbd>
                        )}
                        <span
                          className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
                            isSelected ? 'border-sky-500 bg-sky-500 text-white' : 'border-zinc-500/40'
                          }`}
                        >
                          {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                        </span>
                      </button>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            {/* Time and cycles for this task (chosen here, stored on the task) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {([
                { label: 'Focus', hint: 'Minutes per control block.', value: pendingTaskWorkMinutes, set: setPendingTaskWorkMinutes, min: 1, max: 180, fallback: DEFAULT_WORK_MINUTES },
                { label: 'Break', hint: 'Minutes between blocks.', value: pendingTaskBreakMinutes, set: setPendingTaskBreakMinutes, min: 0, max: 60, fallback: DEFAULT_BREAK_MINUTES },
                { label: 'Cycles', hint: 'How many blocks run.', value: pendingTaskCycles, set: setPendingTaskCycles, min: 1, max: 12, fallback: DEFAULT_CYCLES },
              ] as const).map((field) => (
                <div
                  key={field.label}
                  className="px-3 py-2.5 ui-radius-control liquid-glass border"
                  style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
                >
                  <span className="text-xs font-bold block" style={{ color: currentTheme.textPrimary }}>
                    {field.label === 'Cycles' ? field.label : `${field.label} (min)`}
                  </span>
                  <span className="text-[11px] block mb-2" style={{ color: currentTheme.textSecondary }}>
                    {field.hint}
                  </span>
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => field.set((c) => Math.max(field.min, c - 1))}
                      disabled={field.value <= field.min}
                      className="w-7 h-7 ui-radius-control liquid-glass border text-sm font-bold transition-all active:scale-95 cursor-pointer disabled:opacity-30"
                      style={{ color: currentTheme.textPrimary }}
                      title={`Less ${field.label.toLowerCase()}`}
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min={field.min}
                      max={field.max}
                      value={field.value}
                      onChange={(e) => field.set(Math.max(field.min, Math.min(field.max, parseInt(e.target.value, 10) || field.fallback)))}
                      className="w-14 bg-transparent text-sm font-mono font-bold text-center outline-none"
                      style={{ color: currentTheme.textPrimary }}
                    />
                    <button
                      type="button"
                      onClick={() => field.set((c) => Math.min(field.max, c + 1))}
                      disabled={field.value >= field.max}
                      className="w-7 h-7 ui-radius-control liquid-glass border text-sm font-bold transition-all active:scale-95 cursor-pointer disabled:opacity-30"
                      style={{ color: currentTheme.textPrimary }}
                      title={`More ${field.label.toLowerCase()}`}
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Modal Bottom Actions */}
            <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 border-t"
              style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
            >
              <button type="button" className="control-quiet-button" onClick={applyTaskMode}>
                <Check size={15} aria-hidden="true" />
                Apply settings
              </button>

              <div className="flex items-center space-x-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => handleConfirmAdd('queue')}
                  disabled={!newTitle.trim()}
                  className="flex-1 sm:flex-initial px-4 py-2.5 ui-radius-control liquid-glass border text-xs font-semibold hover:opacity-85 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-default flex items-center justify-center space-x-1.5"
                  style={{ color: currentTheme.textPrimary }}
                  title="Add to queue (Shift+Enter)"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add to Queue</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleConfirmAdd('start')}
                  disabled={!newTitle.trim()}
                  className="flex-1 sm:flex-initial px-5 py-2.5 ui-radius-control text-xs font-bold transition-all active:scale-95 shadow-lg cursor-pointer disabled:opacity-50 disabled:cursor-default flex items-center justify-center space-x-1.5"
                  style={{
                    backgroundColor: currentTheme.accent,
                    color: currentTheme.accentText,
                  }}
                  title="Start control session now (Enter)"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Start Control Now</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
