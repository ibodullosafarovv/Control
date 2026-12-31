import { modeLabel, tr } from '../language';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Play, Plus, X } from 'lucide-react';
import type { GoogleTaskSyncStatus, ModeFolder, StudyMode, TaskItem, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { useModalFocus } from '../hooks/useModalFocus';
import { defaultGoogleTaskDestination } from '../services/googleTaskData';
import { groupModesByFolder } from '../services/modeFolders';
import { taskTiming, type TaskTiming } from '../services/taskTiming';
import { TaskTimeFields } from './TaskTimeFields';
import { DynamicIcon } from './DynamicIcon';
import { ModeList } from './ModeList';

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
    timing?: TaskTiming;
  }>({});
  const previousComposerModeId = useRef<string | undefined>(undefined);

  // Mode Selection Modal state for adding task
  const [isModeModalOpen, setIsModeModalOpen] = useState(false);
  const taskSettingsRef = useModalFocus(isModeModalOpen);
  const [modalSelectedModeId, setModalSelectedModeId] = useState<string>();
  const selectedModeRow = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (isModeModalOpen) selectedModeRow.current?.focus();
  }, [isModeModalOpen, modalSelectedModeId]);
  // Time and cycles chosen for the task being written (per-task, not per-mode).
  const [pendingTiming, setPendingTiming] = useState<TaskTiming>(() => taskTiming({}, modes));

  const selectedMode = composerMode.modeId === null
    ? undefined
    : modes.find((m) => m.id === composerMode.modeId) ?? modes[0];
  // Always written on the task, so what is shown here is what runs.
  const composerTiming = composerMode.timing ?? taskTiming({ modeId: selectedMode?.id }, modes);
  const selectedModeName = selectedMode ? modeLabel(selectedMode) : tr("No Mode");

  const presetGroups = React.useMemo(
    () => isModeModalOpen ? groupModesByFolder(modes, modeFolders ?? []) : [],
    [isModeModalOpen, modes, modeFolders],
  );

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    onAddTask(newTitle.trim(), selectedMode?.id, composerTiming.cycles, composerTiming.work, composerTiming.rest, googleDestination);
    setNewTitle('');
    setComposerMode({ modeId: selectedMode?.id ?? composerMode.modeId });
  };

  const openTaskModes = () => {
    setModalSelectedModeId(selectedMode?.id);
    setPendingTiming(composerTiming);
    setIsModeModalOpen(true);
  };

  const applyTaskMode = () => {
    setComposerMode({
      modeId: modalSelectedModeId ?? null,
      timing: pendingTiming,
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
      pendingTiming.cycles,
      pendingTiming.work,
      pendingTiming.rest,
      googleDestination,
    );
    setNewTitle('');
    setComposerMode({ modeId: chosenMode?.id ?? null });
    setIsModeModalOpen(false);

    if (action === 'start') {
      onStartControlWithTask(newTask, chosenMode);
    }
  }, [googleDestination, modalSelectedModeId, modes, newTitle, onAddTask, onStartControlWithTask, pendingTiming]);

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
        // Arrows follow the rows as displayed, with No mode first.
        const ordered = presetGroups.flatMap(group => group.modes);
        const currentIndex = ordered.findIndex(m => m.id === modalSelectedModeId) + 1;
        const optionCount = ordered.length + 1;
        const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
        const nextIndex = (currentIndex + step + optionCount) % optionCount;
        setModalSelectedModeId(ordered[nextIndex - 1]?.id);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleConfirmAdd, isModeModalOpen, modalSelectedModeId, modes, presetGroups]);

  return (
    <>
      <form onSubmit={handleCreate} className="task-composer">
        <input
          type="text"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder={tr("Add a task…")}
          aria-label={tr("New task")}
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
          {tr("Add Task")}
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
            aria-label={tr("Task settings")}
            className="relative w-full max-w-xl max-h-[calc(100vh-2*var(--control-toolbar-height))] overflow-y-auto px-6 py-5 ui-radius-panel border shadow-2xl z-10 space-y-4 animate-modal-in"
            style={{
              backgroundColor: isDark ? '#0f111c' : '#ffffff',
              borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.12)',
            }}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-lg font-bold">{tr("Task settings")}</h2>
                {newTitle.trim() && <p className="text-sm truncate text-(--control-secondary)">{newTitle.trim()}</p>}
              </div>
              <button
                onClick={() => setIsModeModalOpen(false)}
                className="p-1.5 ui-radius-control cursor-pointer"
                style={{ color: currentTheme.textSecondary }}
                title={tr("Cancel (Esc)")}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono" style={{ color: currentTheme.textSecondary }}>
                <span className="font-semibold">{tr("Control mode")}</span>
                {modes.length > 0 && <span>{tr("Press")} {modes.length === 1 ? '1' : `1–${Math.min(9, modes.length)}`} {tr("or use ↑ ↓")}</span>}
              </div>
              <ModeList
                groups={presetGroups}
                selectedId={modalSelectedModeId}
                selectedRef={selectedModeRow}
                onSelect={mode => setModalSelectedModeId(mode?.id)}
                shortcutOrder={modes}
              />
            </div>

            {/* Time and cycles for this task (chosen here, stored on the task) */}
            <div style={{ color: currentTheme.textPrimary }}>
              <TaskTimeFields value={pendingTiming} onChange={setPendingTiming} />
            </div>

            {/* Modal Bottom Actions */}
            <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 border-t"
              style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
            >
              <button type="button" className="control-quiet-button" onClick={applyTaskMode}>
                <Check size={15} aria-hidden="true" />
                {tr("Apply settings")}
              </button>

              <div className="flex items-center space-x-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => handleConfirmAdd('queue')}
                  disabled={!newTitle.trim()}
                  className="flex-1 sm:flex-initial px-4 py-2.5 ui-radius-control liquid-glass border text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-default flex items-center justify-center space-x-1.5"
                  style={{ color: currentTheme.textPrimary }}
                  title={tr("Add to queue (Shift+Enter)")}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{tr("Add to Queue")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleConfirmAdd('start')}
                  disabled={!newTitle.trim()}
                  className="flex-1 sm:flex-initial px-5 py-2.5 ui-radius-control text-xs font-bold shadow-lg cursor-pointer disabled:opacity-50 disabled:cursor-default flex items-center justify-center space-x-1.5 control-filled-button"
                  style={{
                    backgroundColor: currentTheme.accent,
                    color: currentTheme.accentText,
                  }}
                  title={tr("Start control session now (Enter)")}
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>{tr("Start Control Now")}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
