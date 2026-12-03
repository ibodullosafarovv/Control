import { useState } from 'react';
import { ChevronDown, Play, Shield, ShieldOff, LockKeyhole, LockOpen, ShieldCheck, ShieldAlert } from 'lucide-react';
import './FocusStrictness.css';
import { FocusTunnel } from './FocusTunnel';
import type { StudyMode, TaskItem, ThemeId, FocusStrictness } from '../types';
import { stripDateSuffix } from '../services/taskTitles';
import { FocusBlockingRules } from './FocusBlockingRules';
import { ModeEditor } from './ModeEditor';
import { LiquidSegmentedControl } from './LiquidSegmentedControl';

const strictnessLevels = [
  { value: 'open', label: 'Open', color: '#3a9d80', icon: <LockOpen size={15} /> },
  { value: 'guarded', label: 'Guarded', color: '#4a92de', icon: <ShieldCheck size={15} /> },
  { value: 'strict', label: 'Strict', color: '#d99238', icon: <ShieldAlert size={15} /> },
  { value: 'locked', label: 'Locked', color: '#d56573', icon: <LockKeyhole size={15} /> },
] as const;

interface FocusLauncherProps {
  minutes: number;
  blocking: boolean;
  blockingAvailable: boolean;
  blockingEnabled: boolean;
  mode: StudyMode;
  tasks: TaskItem[];
  theme: ThemeId;
  onSaveMode: (mode: StudyMode) => void;
  starting: boolean;
  onMinutes: (minutes: number) => void;
  onBlocking: (blocking: boolean) => void;
  onStart: (minutes: number, taskId: string | null, strictness: FocusStrictness) => void;
  onOpenModes: () => void;
  selectedTask?: string | null;
  onSelectedTask?: (id: string | null) => void;
}

export function FocusLauncher({
  minutes, blocking, blockingAvailable, blockingEnabled, mode, tasks, theme, onSaveMode, starting,
  onMinutes, onBlocking, onStart, selectedTask, onSelectedTask,
}: FocusLauncherProps) {
  const [editing, setEditing] = useState(false);
  const [strictness, setStrictness] = useState<FocusStrictness>('guarded');
  const [durationDraft, setDurationDraft] = useState<string | null>(null);
  const [durationError, setDurationError] = useState(false);
  const [taskId, setTaskId] = useState('');
  const openTasks = tasks.filter((task) => !task.completed);
  const selectedTaskId = openTasks.find((task) => task.id === (selectedTask === undefined ? taskId : selectedTask))?.id ?? '';
  const durationText = durationDraft ?? String(minutes).padStart(2, '0');
  const enteredMinutes = Number(durationText);
  const validDuration = enteredMinutes >= 1 && enteredMinutes <= 1440;

  const commitDuration = () => {
    setDurationDraft(null);
    if (!validDuration) {
      setDurationError(durationDraft !== null);
      return minutes;
    }
    setDurationError(false);
    if (enteredMinutes !== minutes) onMinutes(enteredMinutes);
    return enteredMinutes;
  };
  const protectedSession = (strictness !== 'open' || blocking) && blockingAvailable;
  const ShieldIcon = protectedSession ? Shield : ShieldOff;

  return (
    <section className="focus-launcher control-scroll-under-toolbar" aria-labelledby="focus-heading">
      <div className="focus-launcher-content control-scroll-inset control-page-flow">
        <header className="control-page-header">
          <h1 id="focus-heading" className="control-page-title">Focus</h1>

        </header>
        <div className="focus-launcher-card">
          <div className="focus-timer-panel task-session-panel">
            <div className="focus-launcher-time control-display">
              <input type="text" inputMode="numeric" className="focus-duration-digits" aria-label="Focus duration in minutes"
                title="Edit focus duration in minutes (1–1440)"
                aria-invalid={durationError || (durationDraft !== null && !validDuration)}
                aria-describedby={durationError ? 'focus-duration-error' : undefined}
                value={durationText}
                size={Math.max(2, durationText.length)}
                style={{ width: `${Math.max(2, durationText.length) + .2}ch` }}
                disabled={starting}
                onFocus={(event) => event.currentTarget.select()}
                onMouseDown={(event) => {
                  const input = event.currentTarget;
                  if (event.button === 0 && (input.getRootNode() as Document | ShadowRoot).activeElement !== input) {
                    event.preventDefault();
                    input.focus();
                    input.select();
                  }
                }}
                onChange={(event) => {
                  const next = event.target.value;
                  if (/^[0-9]{0,4}$/.test(next)) {
                    setDurationDraft(next);
                    setDurationError(false);
                  }
                }}
                onBlur={commitDuration}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                  if (event.key === 'Escape') {
                    event.stopPropagation();
                    setDurationDraft(null);
                    setDurationError(false);
                  }
                }} />
              <span aria-hidden="true">:00</span>
            </div>
            {durationError && <p id="focus-duration-error" className="focus-strictness-warning" role="alert">Enter a duration from 1 to 1440 minutes.</p>}
            <div className="focus-launcher-actions">
              {openTasks.length > 0 && (
                <div className="focus-task-picker">
                  <select aria-label="Focus task" value={selectedTaskId} disabled={starting}
                    onChange={(event) => { setTaskId(event.target.value); onSelectedTask?.(event.target.value || null); }}>
                    <option value="">{selectedTaskId ? 'No task' : 'Choose a task'}</option>
                    {openTasks.map((task) => (
                      <option key={task.id} value={task.id}>{stripDateSuffix(task.title) || 'Untitled task'}</option>
                    ))}
                  </select>
                  <ChevronDown size={13} aria-hidden="true" />
                </div>
              )}
              <button type="button" className="task-primary-button" onClick={() => onStart(commitDuration(), selectedTaskId || null, strictness)} disabled={starting || (strictness !== 'open' && !blockingAvailable)}>
                <Play size={15} fill="currentColor" aria-hidden="true" />
                {starting ? 'Starting…' : 'Start Focus'}
              </button>
              <button type="button" className="control-quiet-button focus-shield-toggle" aria-label="Blocking for quick focus"
                aria-pressed={protectedSession}
                title={blockingAvailable ? (protectedSession ? 'Blocking on' : 'Blocking off') : 'Blocking is disabled in Settings or in this mode'}
                disabled={starting || !blockingAvailable || strictness !== 'open'} onClick={() => onBlocking(!blocking)}>
                <ShieldIcon size={17} aria-hidden="true" />
              </button>
            </div>
            <div id="tour-focus-dock" className="tour-focus-dock" aria-hidden="true" hidden><div id="tour-focus-card" /></div>
          </div>
        </div>
        <section className="focus-strictness task-session-panel" aria-labelledby="focus-strictness-title">
          <header className="focus-blocking-heading">
            <span className="focus-shield-icon"><LockKeyhole size={17} aria-hidden="true" /></span>
            <div className="focus-blocking-title">
              <h2 id="focus-strictness-title" className="control-section-title">Session strictness</h2>
              <div className="focus-blocking-mode">Choose how much flexibility you want</div>
            </div>
          </header>
          <div className="focus-strictness-control" inert={starting} aria-disabled={starting || undefined}>
            <LiquidSegmentedControl segments={strictnessLevels} value={strictness} onChange={setStrictness}
              aria-label="Session strictness" className="focus-strictness-segmented" />
          </div>
          <FocusTunnel strictness={strictness} color={strictnessLevels.find(level => level.value === strictness)!.color}
            apps={[...mode.blockedApps, ...mode.blocklist].slice(0, 4)} />
          <p id="focus-strictness-description" className="focus-strictness-description" aria-live="polite">
            {strictness === 'locked' ? 'Blocking is required and skipping is disabled. Force quitting or restarting may interrupt protection.' :
              strictness === 'strict' ? 'Blocking is required; skipping and ending early are disabled.' :
              strictness === 'guarded' ? 'Blocking is required. Skip or finish after a 15-second cooldown.' :
              'Blocking is optional. You can skip a phase or finish early.'}
          </p>
          {strictness !== 'open' && !blockingAvailable && <p className="focus-strictness-warning" role="status">{!blockingEnabled ? 'Enable blocking in Settings → General to start.' : 'Choose a mode with blocking to start.'}</p>}
        </section>
        <div className="focus-launcher-card">
          <FocusBlockingRules mode={mode.name} rules={mode} onEdit={() => setEditing(true)}
            active={protectedSession} />
        </div>
        {editing && <ModeEditor mode={mode} theme={theme} onClose={() => setEditing(false)}
          onSave={(updated) => { onSaveMode(updated); setEditing(false); }} />}
      </div>
    </section>
  );
}
