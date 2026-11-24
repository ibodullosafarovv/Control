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
  onStart: (minutes: number) => void;
  onOpenModes: () => void;
}

export function FocusLauncher({
  minutes, blocking, blockingAvailable, mode, theme, onSaveMode, starting,
  onMinutes, onBlocking, onStart, onOpenModes,
}: FocusLauncherProps) {
  const [editing, setEditing] = useState(false);
  const [durationDraft, setDurationDraft] = useState<string | null>(null);
  const durationText = durationDraft ?? String(minutes).padStart(2, '0');
  const enteredMinutes = Number(durationText);
  const validDuration = enteredMinutes >= 1 && enteredMinutes <= 1440;

  const commitDuration = () => {
    setDurationDraft(null);
    if (!validDuration) return minutes;
    if (enteredMinutes !== minutes) onMinutes(enteredMinutes);
    return enteredMinutes;
  };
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
              <button type="button" className="task-primary-button" onClick={() => onStart(commitDuration())} disabled={starting}>
                <Play size={15} fill="currentColor" aria-hidden="true" />
                {starting ? 'Starting…' : 'Start Focus'}
              </button>
              <button type="button" className="control-quiet-button focus-shield-toggle" aria-label="Blocking for quick focus"
                aria-pressed={protectedSession}
                title={blockingAvailable ? (protectedSession ? 'Blocking on' : 'Blocking off') : 'Blocking is disabled in Settings or in this mode'}
                disabled={starting || !blockingAvailable} onClick={() => onBlocking(!blocking)}>
                <ShieldIcon size={17} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
        <div className="focus-launcher-card">
          <FocusBlockingRules mode={mode.name} rules={mode} onEdit={() => setEditing(true)}
            status={protectedSession ? 'Applies when you start' : 'Off for the next session'} />
        </div>
        {editing && <ModeEditor mode={mode} theme={theme} onClose={() => setEditing(false)}
          onSave={(updated) => { onSaveMode(updated); setEditing(false); }} />}
      </div>
    </section>
  );
}
