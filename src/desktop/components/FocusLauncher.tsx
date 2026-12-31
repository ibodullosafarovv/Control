import { language, modeLabel, tr } from '../language';
import { useState } from 'react';
import { ChevronDown, Play, Shield, ShieldOff, Sliders, LockKeyhole, LockOpen, ShieldCheck, ShieldAlert } from 'lucide-react';
import './FocusStrictness.css';
import type { StudyMode, TaskItem, ThemeId, FocusStrictness } from '../types';
import { stripDateSuffix } from '../services/taskTitles';
import { FocusBlockingRules } from './FocusBlockingRules';
import { ModeEditor } from './ModeEditor';
import { remainingTaskCycles } from '../services/sessionFlow';
import { taskTiming } from '../services/taskTiming';
import { modeFor, NO_MODE } from '../services/sessionRules';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';

const strictnessLevels = () => [
  { value: 'open', label: language === 'ru' ? 'Свободный' : 'Open', color: '#3a9d80', icon: <LockOpen size={15} /> },
  { value: 'guarded', label: tr("Guarded"), color: '#4a92de', icon: <ShieldCheck size={15} /> },
  { value: 'strict', label: tr("Strict"), color: '#d99238', icon: <ShieldAlert size={15} /> },
  { value: 'locked', label: tr("Locked"), color: '#d56573', icon: <LockKeyhole size={15} /> },
] as const;

interface FocusLauncherProps {
  minutes: number;
  blocking: boolean;
  blockingEnabled: boolean;
  mode: StudyMode;
  tasks: TaskItem[];
  modes: StudyMode[];
  theme: ThemeId;
  onSaveMode: (mode: StudyMode) => void;
  starting: boolean;
  onMinutes: (minutes: number) => void;
  onBlocking: (blocking: boolean) => void;
  onStart: (minutes: number, taskId: string | null, mode: StudyMode) => void;
  strictness: FocusStrictness;
  onStrictness: (strictness: FocusStrictness) => void;
  onOpenModes: () => void;
}

export function FocusLauncher({
  minutes, blocking, blockingEnabled, mode: defaultMode, tasks, modes, theme, onSaveMode, starting,
  onMinutes, onBlocking, onStart, strictness, onStrictness, onOpenModes,
}: FocusLauncherProps) {
  const [editing, setEditing] = useState(false);
  const [durationDraft, setDurationDraft] = useState<string | null>(null);
  const [taskId, setTaskId] = useState('');
  const openTasks = tasks.filter((task) => !task.completed);
  const selectedTask = openTasks.find((task) => task.id === taskId);
  const selectedTaskId = selectedTask?.id ?? '';
  // A task brings its own mode, so what is shown below is what gets blocked.
  const mode = selectedTask ? modeFor([selectedTask.modeId], modes, defaultMode) : defaultMode;
  const noMode = mode === NO_MODE;
  const needsBlocking = strictness !== 'open' && !noMode;
  const blockingAvailable = blockingEnabled && mode.blockingStrategy !== 'none';
  // A task brings its own time; minutes are typed here only without one.
  const timing = selectedTask && taskTiming(selectedTask, modes);
  const cycles = timing ? remainingTaskCycles({ ...selectedTask, cycles: timing.cycles }) : 1;
  const durationText = durationDraft ?? String(minutes).padStart(2, '0');
  const enteredMinutes = Number(durationText);
  const validDuration = enteredMinutes >= 1 && enteredMinutes <= 1440;

  const commitDuration = () => {
    setDurationDraft(null);
    if (!validDuration) return minutes;
    if (enteredMinutes !== minutes) onMinutes(enteredMinutes);
    return enteredMinutes;
  };
  const protectedSession = (strictness !== 'open' || blocking) && blockingAvailable;
  const ShieldIcon = protectedSession ? Shield : ShieldOff;

  return (
    <section className="focus-launcher control-scroll-under-toolbar" aria-labelledby="focus-heading">
      <div className="focus-launcher-content control-scroll-inset control-page-flow">
        <header className="control-page-header">
          <h1 id="focus-heading" className="control-page-title">{tr("Focus")}</h1>
          <button type="button" className="control-quiet-button" onClick={onOpenModes}>
            <Sliders size={15} aria-hidden="true" /> {tr("Modes")}
          </button>
        </header>
        <div className="focus-launcher-card">
          <div className="focus-timer-panel task-session-panel">
            <div className="focus-launcher-time control-display">
              {timing ? <span role="text" aria-label={language === 'ru' ? `${timing.work} мин, задано в задаче` : `${timing.work} minutes, set on the task`}>{String(timing.work).padStart(2, '0')}</span>
              : <input type="text" inputMode="numeric" className="focus-duration-digits" aria-label={tr("Focus duration in minutes")}
                title={tr("Edit focus duration in minutes (1–1440)")}
                aria-invalid={durationDraft !== null && !validDuration}
                value={durationText}
                disabled={starting}
                onFocus={(event) => event.currentTarget.select()}
                onMouseDown={(event) => {
                  const input = event.currentTarget;
                  if (event.button === 0 && document.activeElement !== input) {
                    event.preventDefault();
                    input.focus();
                    input.select();
                  }
                }}
                onChange={(event) => {
                  const next = event.target.value;
                  if (/^[0-9]{0,4}$/.test(next)) setDurationDraft(next);
                }}
                onBlur={commitDuration}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    setDurationDraft(null);
                  }
                }} />}
              <span aria-hidden="true">:00</span>
            </div>
            {timing && (
              <p className="focus-task-time" role="status">
                {cycles > 1 ? language === 'ru' ? `Блоков: ${cycles} по ${timing.work} мин, перерыв ${timing.rest} мин. ` : `${cycles} blocks of ${timing.work} min, ${timing.rest} min breaks. ` : ''}{tr("Set on the task. Change it in Tasks.")}
              </p>
            )}
            <div className="focus-launcher-actions">
              {openTasks.length > 0 && (
                <div className="focus-task-picker">
                  <select aria-label={tr("Focus task")} value={selectedTaskId} disabled={starting}
                    onChange={(event) => setTaskId(event.target.value)}>
                    <option value="">{selectedTaskId ? tr("No task") : tr("Choose a task")}</option>
                    {openTasks.map((task) => (
                      <option key={task.id} value={task.id}>{stripDateSuffix(task.title) || tr("Untitled task")}</option>
                    ))}
                  </select>
                  <ChevronDown size={13} aria-hidden="true" />
                </div>
              )}
              <button type="button" className="task-primary-button task-start-button" onClick={() => onStart(timing ? timing.work : commitDuration(), selectedTaskId || null, mode)} disabled={starting || (needsBlocking && !blockingAvailable)}>
                <Play size={15} fill="currentColor" aria-hidden="true" />
                {starting ? tr("Starting…") : tr("Start Focus")}
              </button>
              <button type="button" className="control-quiet-button focus-shield-toggle" aria-label={tr("Blocking for quick focus")}
                aria-pressed={protectedSession}
                title={blockingAvailable ? (protectedSession ? tr("Blocking on") : tr("Blocking off")) : tr("Blocking is disabled in Settings or in this mode")}
                disabled={starting || !blockingAvailable || strictness !== 'open'} onClick={() => onBlocking(!blocking)}>
                <ShieldIcon size={17} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
        <section className="focus-strictness task-session-panel" aria-labelledby="focus-strictness-title">
          <header className="focus-blocking-heading">
            <span className="focus-shield-icon"><LockKeyhole size={17} aria-hidden="true" /></span>
            <div className="focus-blocking-title">
              <h2 id="focus-strictness-title" className="control-section-title">{tr("Session strictness")}</h2>
              <div className="focus-blocking-mode">{tr("Applies to every session you start, here, in Tasks or in the Planner")}</div>
            </div>
          </header>
          <div className="focus-strictness-control" inert={starting} aria-disabled={starting || undefined}>
            <LiquidSegmentedControl segments={strictnessLevels()} value={strictness} onChange={onStrictness}
              aria-label={tr("Session strictness")} className="focus-strictness-segmented" />
          </div>
          <p id="focus-strictness-description" className="focus-strictness-description" aria-live="polite">
            {strictness === 'locked' ? tr("Blocking is required and skipping is disabled. Force quitting or restarting may interrupt protection.") :
              strictness === 'strict' ? tr("Blocking is required; skipping and ending early are disabled.") :
              strictness === 'guarded' ? tr("Blocking is required. Skip or finish after a 15-second cooldown.") :
              tr("Blocking is optional. You can skip a phase or finish early.")}
          </p>
          {noMode && <p className="focus-strictness-description" role="status">{tr("This task has no mode, so nothing will be blocked.")}</p>}
          {needsBlocking && !blockingAvailable && <p className="focus-strictness-warning" role="status">{!blockingEnabled ? tr("Enable blocking in Settings → General to start.") : tr("Choose a mode with blocking to start.")}</p>}
        </section>
        <div className="focus-launcher-card">
          <FocusBlockingRules mode={modeLabel(mode)} rules={mode} onEdit={noMode ? undefined : () => setEditing(true)}
            active={protectedSession} />
        </div>
        {editing && <ModeEditor mode={mode} theme={theme} onClose={() => setEditing(false)}
          onSave={(updated) => { onSaveMode(updated); setEditing(false); }} />}
      </div>
    </section>
  );
}
