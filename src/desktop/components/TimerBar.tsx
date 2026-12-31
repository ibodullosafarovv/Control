import { tr } from '../language';
import { Check, ChevronUp, Pause, Play, X } from 'lucide-react';
import { Rolling, TimerC } from './TimerDial';

interface TimerBarProps {
  share: number;
  title: string;
  /** Why something is being held back, or what the timer is doing when it is not focusing. */
  note?: string;
  /** Left on the clock. A finished session has none. */
  time?: string;
  paused?: boolean;
  onTogglePause?: () => void;
  onOpen: () => void;
  onDismiss?: () => void;
}

/** The timer while another page is in use. */
export function TimerBar({ share, title, note, time, paused, onTogglePause, onOpen, onDismiss }: TimerBarProps) {
  return <>
    {onTogglePause ? (
      <button type="button" className="timer-bar-c" aria-label={paused ? tr("Resume") : tr("Pause")} title={paused ? tr("Resume") : tr("Pause")} onClick={onTogglePause}>
        <TimerC share={share} />
        {paused ? <Play size={13} fill="currentColor" aria-hidden="true" /> : <Pause size={13} fill="currentColor" strokeWidth={0} aria-hidden="true" />}
      </button>
    ) : <span className="timer-bar-c"><TimerC share={share} /><Check size={14} strokeWidth={3} aria-hidden="true" /></span>}
    <button type="button" className="timer-bar-open" title={tr("Open the timer")} onClick={onOpen}>
      <span className="timer-bar-text"><b>{title}</b>{note && <small role="status">{note}</small>}</span>
      {time && <time><span className="sr-only">{time}</span><Rolling>{time}</Rolling></time>}
      <ChevronUp size={18} aria-hidden="true" />
      <span className="sr-only">{tr("Open the timer")}</span>
    </button>
    {onDismiss && <button type="button" className="control-icon-button" aria-label={tr("Dismiss")} onClick={onDismiss}><X size={16} aria-hidden="true" /></button>}
  </>;
}
