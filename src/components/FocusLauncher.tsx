import { useState } from 'react';
import { ChevronDown, Play, Shield, ShieldOff, Sliders } from 'lucide-react';
import type { StudyMode, TaskItem, ThemeId, FocusStrictness } from '../types';
import { stripDateSuffix } from '../services/taskTitles';
import { FocusBlockingRules } from './FocusBlockingRules';
import { ModeEditor } from './ModeEditor';

interface FocusLauncherProps {
  minutes: number;
  blocking: boolean;
  blockingAvailable: boolean;
  mode: StudyMode;
  tasks: TaskItem[];
  theme: ThemeId;
  onSaveMode: (mode: StudyMode) => void;
  starting: boolean;
  onMinutes: (minutes: number) => void;
  onBlocking: (blocking: boolean) => void;
  onStart: (minutes: number, taskId: string | null, strictness: FocusStrictness) => void;
  onOpenModes: () => void;
}

export function FocusLauncher({
  minutes, blocking, blockingAvailable, mode, tasks, theme, onSaveMode, starting,
  onMinutes, onBlocking, onStart, onOpenModes,
}: FocusLauncherProps) {
  const [editing, setEditing] = useState(false);
  const [strictness, setStrictness] = useState<FocusStrictness>('open');
  const [durationDraft, setDurationDraft] = useState<string | null>(null);
  const [taskId, setTaskId] = useState('');
  const openTasks = tasks.filter((task) => !task.completed);
  const selectedTaskId = openTasks.find((task) => task.id === taskId)?.id ?? '';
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
          <h1 id="focus-heading" className="control-page-title">Focus</h1>
          <button type="button" className="control-quiet-button" onClick={onOpenModes}>
            <Sliders size={15} aria-hidden="true" /> Modes
          </button>
        </header>
        <div className="focus-launcher-card">
          <div className="focus-timer-panel task-session-panel">
            <div className="focus-launcher-time control-display">
              <input type="text" inputMode="numeric" className="focus-duration-digits" aria-label="Focus duration in minutes"
                title="Edit focus duration in minutes (1–1440)"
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
                }} />
              <span aria-hidden="true">:00</span>
            </div>
            <div className="focus-launcher-actions">
              {openTasks.length > 0 && (
                <div className="focus-task-picker">
                  <select aria-label="Focus task" value={selectedTaskId} disabled={starting}
                    onChange={(event) => setTaskId(event.target.value)}>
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
          </div>
        </div>
        <div className="focus-launcher-card" style={{ padding: '16px' }}>
          <label htmlFor="focus-strictness">Session strictness</label>
          <select id="focus-strictness" value={strictness} disabled={starting}
            onChange={(event) => setStrictness(event.target.value as FocusStrictness)} style={{ display: 'block', marginTop: 8 }}>
            <option value="locked">Locked</option>
            <option value="strict">Strict</option>
            <option value="guarded">Guarded</option>
            <option value="open">Open</option>
          </select>
          <p style={{ marginTop: 8 }}>
            {strictness === 'locked' ? 'Blocking is required and skipping is disabled. Force quitting or restarting may interrupt protection.' :
              strictness === 'strict' ? 'Blocking is required; skipping and ending early are disabled.' :
              strictness === 'guarded' ? 'Blocking is required. Skip or finish after a 15-second cooldown.' :
              'Blocking is optional. You can skip a phase or finish early.'}
          </p>
          {strictness !== 'open' && !blockingAvailable && <p role="status">Enable blocking in Settings and choose a mode with blocking to start.</p>}
        </div>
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
