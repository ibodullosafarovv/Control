import { useState } from 'react';
import { Play, Shield, ShieldOff, Sliders } from 'lucide-react';
import type { StudyMode, ThemeId } from '../types';
import { FocusBlockingRules } from './FocusBlockingRules';
import { ModeEditor } from './ModeEditor';

interface FocusLauncherProps {
  minutes: number;
  blocking: boolean;
  blockingAvailable: boolean;
  mode: StudyMode;
  theme: ThemeId;
  onSaveMode: (mode: StudyMode) => void;
  starting: boolean;
  onMinutes: (minutes: number) => void;
  onBlocking: (blocking: boolean) => void;
  onStart: () => void;
  onOpenModes: () => void;
}

const durations = [15, 25, 45, 60, 90];

export function FocusLauncher({
  minutes, blocking, blockingAvailable, mode, theme, onSaveMode, starting,
  onMinutes, onBlocking, onStart, onOpenModes,
}: FocusLauncherProps) {
  const [editing, setEditing] = useState(false);
  const choices = durations.includes(minutes) ? durations : [...durations, minutes].sort((a, b) => a - b);
  const protectedSession = blocking && blockingAvailable;
  const ShieldIcon = protectedSession ? Shield : ShieldOff;

  return (
    <section className="focus-launcher control-scroll-under-toolbar" aria-labelledby="focus-heading">
      <div className="focus-launcher-content control-scroll-inset">
        <header className="task-hero">
          <h1 id="focus-heading" className="task-hero-title">Focus</h1>
          <button type="button" className="control-quiet-button" onClick={onOpenModes}>
            <Sliders size={15} aria-hidden="true" /> Modes
          </button>
        </header>
        <div className="focus-timer-panel task-session-panel">
          <div key={minutes} className="focus-launcher-time control-display" aria-hidden="true">{minutes}:00</div>
          <div className="focus-options">
            <select className="control-quiet-button" aria-label="Focus duration" value={minutes} onChange={(event) => onMinutes(Number(event.target.value))} disabled={starting}>
              {choices.map((duration) => <option key={duration} value={duration}>{duration} min</option>)}
            </select>
            <button type="button" className="control-quiet-button" aria-label="Blocking for quick focus" aria-pressed={protectedSession}
              title={blockingAvailable ? undefined : 'Blocking is disabled in Settings or in this mode'}
              disabled={starting || !blockingAvailable} onClick={() => onBlocking(!blocking)}>
              <ShieldIcon size={15} aria-hidden="true" />
              Blocking {protectedSession ? 'on' : 'off'}
            </button>
            <button type="button" className="task-primary-button" onClick={onStart} disabled={starting}>
              <Play size={15} fill="currentColor" aria-hidden="true" />
              {starting ? 'Starting…' : 'Start Focus'}
            </button>
          </div>
        </div>
        <FocusBlockingRules mode={mode.name} rules={mode} onEdit={() => setEditing(true)}
          status={protectedSession ? 'Applies when you start' : 'Off for the next session'} />
        {editing && <ModeEditor mode={mode} theme={theme} onClose={() => setEditing(false)}
          onSave={(updated) => { onSaveMode(updated); setEditing(false); }} />}
      </div>
    </section>
  );
}
