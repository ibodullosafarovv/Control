import { useEffect, useState, type ReactNode } from 'react';

const MIDDLE = 200;
const RADIUS = 158;
/** The C opens to the right. It fills clockwise from its lower end, so its upper end empties first. */
const [x, low, high] = [MIDDLE + RADIUS * Math.SQRT1_2, MIDDLE + RADIUS * Math.SQRT1_2, MIDDLE - RADIUS * Math.SQRT1_2];
const C = `M${x} ${low}A${RADIUS} ${RADIUS} 0 1 1 ${x} ${high}`;

/** The C. It is as full as `share`, from 0 to 1. */
export function TimerC({ share }: { share: number }) {
  return (
    <svg className="timer-c" viewBox="0 0 400 400" aria-hidden="true">
      <path className="timer-c-body" d={C} />
      <path className="timer-c-fill" d={C} pathLength="1" style={{ strokeDasharray: `${share} 2`, opacity: share ? undefined : 0 }} />
    </svg>
  );
}

interface TimerDialProps {
  share: number;
  /** Where the C starts, to move from there to its share. */
  from?: number;
  paused?: boolean;
  children: ReactNode;
}

/** The big C with something in the middle. */
export function TimerDial({ share, from, paused, children }: TimerDialProps) {
  const [start, setStart] = useState(from);
  useEffect(() => {
    // Two frames, so the start is on screen before it moves.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setStart(undefined)); });
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div className="timer-dial" data-paused={paused || undefined}>
      <TimerC share={start ?? share} />
      <div className="timer-middle">{children}</div>
    </div>
  );
}

function Digit({ value }: { value: string }) {
  const [{ now, before }, setShown] = useState({ now: value, before: '' });
  if (now !== value) setShown({ now: value, before: now });
  return (
    <span className="rolling-digit">
      <i key={value} data-new={before ? '' : undefined}>{value}</i>
      {before && <i key={`${before}-${value}`} data-old="">{before}</i>}
    </span>
  );
}

/** Digits that roll to their new value. Counted from the right, so a new first digit moves nothing else. */
export function Rolling({ children }: { children: string }) {
  return (
    <span className="rolling" aria-hidden="true">
      {[...children].map((part, index) => /\d/.test(part)
        ? <Digit key={children.length - index} value={part} />
        : <span key={children.length - index}>{part}</span>)}
    </span>
  );
}
