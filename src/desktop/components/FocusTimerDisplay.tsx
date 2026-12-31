import { tr } from '../language';
import type { CSSProperties } from 'react';

interface FocusTimerDisplayProps {
  secondsLeft: number;
  progress: number;
  accent: string;
  color?: string;
}

export function FocusTimerDisplay({ secondsLeft, progress, accent, color }: FocusTimerDisplayProps) {
  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;

  return (
    <>
      <span className="control-display text-[clamp(76px,15vh,144px)] select-all cursor-default" style={{ color }}>
        {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
      </span>
      <progress
        className="control-progress h-1.5 w-3/4 max-w-96"
        style={{ '--control-accent': accent } as CSSProperties}
        max={1}
        value={Math.min(1, Math.max(0, progress))}
        aria-label={tr("Session phase progress")}
      />
    </>
  );
}
