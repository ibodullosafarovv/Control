import { tr } from '../language';
import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { motionOff } from '../hooks/motionOff';
import './Timer.css';

/** What the timer grows out of when it first shows: something that was pressed, or its bar. */
export type TimerOrigin = DOMRect | 'bar' | null;

interface TimerStageProps {
  label: string;
  color: string;
  /** Fills the window. Otherwise only the bar at the bottom shows. */
  open: boolean;
  origin: TimerOrigin;
  onLeave: () => void;
  /** Beside the arrow. */
  corner?: ReactNode;
  bar: ReactNode;
  children: ReactNode;
}

const shell = () => document.querySelector('.control-shell') ?? document.body;

/** Leave a picture of something that is about to disappear, and fade it. */
function fadeAway(element: HTMLElement) {
  const copy = element.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  copy.classList.add('is-gone');
  copy.querySelectorAll('[id]').forEach(item => item.removeAttribute('id'));
  shell().append(copy);
  const fade = copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'ease-out' });
  fade.onfinish = fade.oncancel = () => copy.remove();
}

/**
 * The timer fills the window and slides down into a bar at the bottom of the
 * other pages. The slide is a CSS transition, so it can turn around halfway.
 */
export function TimerStage({ label, color, open, origin, onLeave, corner, bar, children }: TimerStageProps) {
  const screenRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const first = useRef({ open, origin });

  useLayoutEffect(() => {
    const screen = screenRef.current!;
    const { open, origin } = first.current;
    if (!open || !origin || motionOff()) return;
    screen.dataset.placing = '';
    if (origin === 'bar') screen.dataset.open = 'false';
    else screen.style.clipPath = `inset(${origin.top}px ${window.innerWidth - origin.right}px ${window.innerHeight - origin.bottom}px ${origin.left}px round 14px)`;
    // Read once, so the browser has a start to move from.
    void getComputedStyle(screen).clipPath;
    delete screen.dataset.placing;
    if (origin === 'bar') screen.dataset.open = 'true';
    else screen.style.clipPath = '';
  }, []);

  useLayoutEffect(() => {
    const parts = [screenRef.current!, barRef.current!];
    return () => { if (!motionOff()) parts.filter(part => !part.inert).forEach(fadeAway); };
  }, []);

  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) screenRef.current!.focus({ preventScroll: true });
    else if (wasOpen.current) barRef.current!.querySelector<HTMLElement>('.timer-bar-open')?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);

  return <>
    <section ref={screenRef} className="timer-screen" data-open={open} inert={!open} tabIndex={-1} aria-label={label} style={{ '--timer-color': color } as CSSProperties}>
      <div className="timer-content">
        <header className="window-drag-region">
          {corner}
          <button type="button" className="control-icon-button" aria-label={tr("Back to the app")} title={tr("Back to the app")} onClick={onLeave}><ChevronDown size={20} aria-hidden="true" /></button>
        </header>
        {children}
      </div>
    </section>
    <div ref={barRef} role="group" aria-label={label} className="timer-bar" data-shown={!open || undefined} inert={open} style={{ '--timer-color': color } as CSSProperties}>{bar}</div>
  </>;
}
