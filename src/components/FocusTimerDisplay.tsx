import { useId, type CSSProperties } from 'react';

interface FocusTimerDisplayProps {
  secondsLeft: number;
  progress: number;
  accent: string;
  color?: string;
}

const ticks = Array.from({ length: 60 }, (_, index) => (
  <line key={index} x1="200" y1={index % 5 === 0 ? '12' : '17'} x2="200" y2="23"
    transform={`rotate(${index * 6} 200 200)`} className={index % 5 === 0 ? 'focus-orbit__major' : 'focus-orbit__minor'} />
));

export function FocusTimerDisplay({ secondsLeft, progress, accent, color }: FocusTimerDisplayProps) {
  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;
  const time = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  const maskId = useId();

  return (
    <div className="focus-orbit" style={{ '--orbit-accent': accent } as CSSProperties}>
      <svg className="focus-orbit__scale" viewBox="0 0 400 400" aria-hidden="true">
        <circle className="focus-orbit__track" cx="200" cy="200" r="180" />
        <mask id={maskId}>
          <circle className="focus-orbit__progress-mask" cx="200" cy="200" r="180" pathLength="1"
            style={{ strokeDashoffset: 1 - Math.min(1, Math.max(0, progress)) }} />
        </mask>
        <circle className="focus-orbit__progress" cx="200" cy="200" r="180" pathLength="1" mask={`url(#${maskId})`} />
        {ticks}
      </svg>
      <span className="control-display focus-orbit__time select-all cursor-default" style={{ color }} aria-label={time}>
        {Array.from(time, (digit, index) => <span key={index} aria-hidden="true" className={digit === ':' ? 'focus-orbit__colon' : 'focus-orbit__digit'}>{digit}</span>)}
      </span>
      <progress
        className="sr-only"
        style={{ '--control-accent': accent } as CSSProperties}
        max={1}
        value={Math.min(1, Math.max(0, progress))}
        aria-label="Session phase progress"
      />
    </div>
  );
}
