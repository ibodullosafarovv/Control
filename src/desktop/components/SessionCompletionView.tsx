import { language, modeLabel, tr } from '../language';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { floatingCopy } from '../features/planner/carry';
import { motionOff } from '../hooks/motionOff';
import { stripDateSuffix } from '../services/taskTitles';
import type { ControlSession, TaskItem } from '../types';
import { TimerBar } from './TimerBar';
import { Rolling, TimerDial } from './TimerDial';
import { TimerStage } from './TimerStage';

interface SessionCompletionViewProps {
  session: ControlSession;
  color: string;
  /** How full the C was when the session ended. It fills up from there. */
  share?: number;
  /** The first task of the session that is still open. */
  openTask?: TaskItem;
  /** The session's block in the day beside Tasks. The C flies back to it. */
  blockId?: string | null;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onFinishTask?: (task: TaskItem) => void;
  onViewHistory: () => void;
  onClose: () => void;
}

/** Send the C to its block. It shrinks on the way and is gone when it lands. */
function flyBack(dial: HTMLElement, blockId: string) {
  const block = document.querySelector<HTMLElement>(`.day-column [data-block="${CSS.escape(blockId)}"]`);
  const scroller = block?.closest('.day-column-scroll')?.getBoundingClientRect();
  if (!block || !scroller?.width || motionOff()) return;
  let to = block.getBoundingClientRect();
  if (to.top < scroller.top || to.bottom > scroller.bottom) {
    block.scrollIntoView({ block: 'center' });
    to = block.getBoundingClientRect();
  }
  const from = dial.getBoundingClientRect();
  const copy = floatingCopy(dial, from, 'timer-flying');
  copy.style.setProperty('--timer-color', getComputedStyle(dial).getPropertyValue('--timer-color'));
  dial.style.visibility = 'hidden';
  const move = `translate(${to.left + to.width / 2 - from.left - from.width / 2}px, ${to.top + to.height / 2 - from.top - from.height / 2}px)`;
  const flight = copy.animate([
    { transform: 'none', opacity: 1 },
    { opacity: 1, offset: .55 },
    { transform: `${move} scale(${Math.max(20, Math.min(to.height, 44)) / from.height})`, opacity: 0 },
  ], { duration: 520, easing: 'cubic-bezier(.32, .72, 0, 1)' });
  flight.onfinish = flight.oncancel = () => copy.remove();
}

/** A finished session: the C fills up around the minutes. */
export function SessionCompletionView({ session, color, share = 0, openTask, blockId, open = true, onOpenChange, onFinishTask, onViewHistory, onClose }: SessionCompletionViewProps) {
  const dialRef = useRef<HTMLDivElement>(null);
  // It fills up when it is first looked at.
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);

  const minutes = String(session.actualWorkMinutes || (session.actualWorkSeconds ? '<1' : 0));
  const count = Number(minutes.replace('<', ''));
  const title = stripDateSuffix(session.taskTitles?.[0] ?? '') || (session.modeId ? modeLabel({ id: session.modeId, name: session.modeName }) : tr("Focus"));
  const unit = language === 'ru' ? 'мин' : count === 1 ? 'minute' : 'minutes';
  const extra = Object.values(session.extraCycles ?? {}).reduce((sum, cycles) => sum + cycles, 0);
  const details = [
    session.finishedEarly && tr("Ended early"),
    (session.tasksTotal ?? 0) > 1 && (language === 'ru' ? `Выполнено задач: ${session.tasksCompleted ?? 0} из ${session.tasksTotal}` : `${session.tasksCompleted ?? 0} of ${session.tasksTotal} tasks done`),
    extra > 0 && (language === 'ru' ? `Дополнительных циклов: ${extra}` : `${extra} extra cycle${extra === 1 ? '' : 's'}`),
  ].filter(Boolean).join(' · ');

  const close = () => {
    if (open && blockId && dialRef.current) flyBack(dialRef.current, blockId);
    onClose();
  };
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (!['Enter', 'Escape', ' '].includes(event.key) || document.querySelector('[role="dialog"], [role="menu"]')) return;
    // A focused button does its own thing.
    if (event.key !== 'Escape' && event.target instanceof Element && event.target.closest('button')) return;
    event.preventDefault();
    close();
  });
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => handleKey(event);
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  return (
    <TimerStage label={tr("Session finished")} color={color} open={open} origin={null} onLeave={close}
      bar={<TimerBar share={1} title={title} note={`${minutes} ${unit}`} onOpen={() => onOpenChange?.(true)} onDismiss={onClose} />}>
      <div className="timer-main">
        <div ref={dialRef} className="timer-finished">
          <TimerDial key={String(seen)} share={seen ? 1 : share} from={share}>
            <b className="control-display"><Rolling>{minutes}</Rolling><span className="sr-only">{minutes}</span></b>
            <span title={title}>{unit}<br />{title}</span>
          </TimerDial>
        </div>
        <div className="timer-controls">
          {openTask && onFinishTask && <button type="button" onClick={() => onFinishTask(openTask)}><Check size={16} aria-hidden="true" />{tr("Finished it")}</button>}
          <button type="button" className="is-main" onClick={close}>{openTask ? tr("Not yet") : tr("Done")}</button>
          <button type="button" onClick={onViewHistory}>{tr("Stats")}</button>
        </div>
        <p className="timer-note" role="status">{details}</p>
      </div>
    </TimerStage>
  );
}
