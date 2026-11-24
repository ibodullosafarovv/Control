import { Play, Shield, ShieldOff } from 'lucide-react';

interface FocusLauncherProps {
  minutes: number;
  blocking: boolean;
  blockingAvailable: boolean;
  preset: string;
  starting: boolean;
  onMinutes: (minutes: number) => void;
  onBlocking: (blocking: boolean) => void;
  onStart: () => void;
  onOpenPresets: () => void;
}

const durations = [15, 25, 45, 60, 90];

export function FocusLauncher({
  minutes, blocking, blockingAvailable, preset, starting,
  onMinutes, onBlocking, onStart, onOpenPresets,
}: FocusLauncherProps) {
  const choices = durations.includes(minutes) ? durations : [...durations, minutes].sort((a, b) => a - b);
  const protectedSession = blocking && blockingAvailable;
  const ShieldIcon = protectedSession ? Shield : ShieldOff;

  return (
    <section className="focus-launcher control-scroll-under-toolbar" aria-label="Start a focus session">
      <div className="focus-launcher-content">
        <h1>Focus</h1>
        <div className="focus-launcher-time" aria-hidden="true">{minutes}:00</div>
        <button type="button" className="focus-start" onClick={onStart} disabled={starting}>
          <Play size={17} fill="currentColor" aria-hidden="true" />
          {starting ? 'Starting…' : 'Start Focus'}
        </button>
        <div className="focus-options">
          <select aria-label="Focus duration" value={minutes} onChange={(event) => onMinutes(Number(event.target.value))} disabled={starting}>
            {choices.map((duration) => <option key={duration} value={duration}>{duration} min</option>)}
          </select>
          <button type="button" aria-label="Blocking for quick focus" aria-pressed={protectedSession}
            title={blockingAvailable ? undefined : 'Blocking is disabled in Settings or in the active preset'}
            disabled={starting || !blockingAvailable} onClick={() => onBlocking(!blocking)}>
            <ShieldIcon size={15} aria-hidden="true" />
            Blocking {protectedSession ? 'on' : 'off'}
          </button>
        </div>
        <button type="button" className="focus-preset-link" onClick={onOpenPresets} title={`Current preset: ${preset}`}>
          Presets
        </button>
      </div>
    </section>
  );
}
