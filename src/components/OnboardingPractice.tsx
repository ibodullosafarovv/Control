import { useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { isCalendarRangeDrag, isNextSectionSwipe, isTaskDrop } from '../features/onboarding/practice';
import { ArrowLeftRight, CalendarDays, Check, GripVertical, ListTodo } from 'lucide-react';

type PracticeKind = 'tasks' | 'draw' | 'schedule' | 'swipe';

interface Props {
  kind: PracticeKind;
  onSuccess: () => void;
}

/** Isolated examples: practicing never changes the user's tasks or calendar. */
export function OnboardingPractice({ kind, onSuccess }: Props) {
  const [done, setDone] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const target = useRef<HTMLDivElement>(null);
  const wheel = useRef({ x: 0, y: 0, time: 0 });

  const succeed = () => {
    if (done) return;
    setDone(true);
    onSuccess();
  };
  const start = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    pointer.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
    setOffset({ x: 0, y: 0 });
    setDragging(true);
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    if (pointer.current) setOffset({ x: event.clientX - pointer.current.x, y: event.clientY - pointer.current.y });
  };
  const end = (event: PointerEvent<HTMLElement>) => {
    const origin = pointer.current;
    pointer.current = null;
    setDragging(false);
    if (!origin) return;
    if (kind === 'draw' && isCalendarRangeDrag(origin.y, event.clientY)) succeed();
    if (kind === 'schedule') {
      const rect = target.current?.getBoundingClientRect();
      if (isTaskDrop(event.clientX, event.clientY, rect ?? null)) succeed();
    }
  };
  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (event.deltaMode !== 0 || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return;
    if (event.timeStamp - wheel.current.time > 150) wheel.current = { x: 0, y: 0, time: event.timeStamp };
    wheel.current.x += event.deltaX;
    wheel.current.y += Math.abs(event.deltaY);
    wheel.current.time = event.timeStamp;
    if (isNextSectionSwipe(wheel.current.x, wheel.current.y)) succeed();
  };

  if (kind === 'tasks') return (
    <div className="onboarding-practice onboarding-task-example">
      <div className="onboarding-practice-heading"><ListTodo size={18} /> Tasks</div>
      <div className="onboarding-task-row"><button type="button" className="onboarding-check" onClick={succeed} aria-label="Complete example task: Read a chapter" aria-pressed={done}>{done && <Check size={11} />}</button> Read a chapter <span>25 min</span></div>
      <div className="onboarding-task-row"><span className="onboarding-check" /> Prepare a project <span>45 min</span></div>
      <div className="onboarding-task-hint" aria-live="polite">{done ? 'Nice work! This was just practice.' : 'Try checking off the example task.'}</div>
    </div>
  );

  if (kind === 'swipe') return (
    <div className="onboarding-practice onboarding-swipe-example" onWheel={handleWheel}>
      <div className="onboarding-practice-heading"><ArrowLeftRight size={18} /> Move between sections</div>
      <div className="onboarding-swipe-tabs"><span>Tasks</span><span className={done ? '' : 'active'}>Planner</span><span className={done ? 'active' : ''}>Focus</span></div>
      <p aria-live="polite">{done ? 'Nice! You moved to the next section.' : 'Swipe left with two fingers here.'}</p>
      <button type="button" className="onboarding-practice-alternative" onClick={succeed}>Try the Focus button instead</button>
    </div>
  );

  return (
    <div className="onboarding-practice onboarding-planner-example">
      <div className="onboarding-practice-heading"><CalendarDays size={18} /> Planner practice <span>Example only</span></div>
      <div className="onboarding-practice-layout">
        {kind === 'schedule' && <div className="onboarding-practice-backlog">
          <span>Tasks</span>
          <button type="button" className="onboarding-practice-task" onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={() => { pointer.current = null; setDragging(false); }} style={{ opacity: dragging ? .8 : 1, transform: dragging ? `translate(${offset.x}px, ${offset.y}px)` : undefined, zIndex: dragging ? 2 : undefined }}>
            <GripVertical size={14} /> Read a chapter
          </button>
        </div>}
        <div ref={target} className="onboarding-practice-grid" onPointerDown={kind === 'draw' ? start : undefined} onPointerMove={kind === 'draw' ? move : undefined} onPointerUp={kind === 'draw' ? end : undefined} onPointerCancel={() => { pointer.current = null; setDragging(false); }}>
          <span>9:00</span><span>10:00</span><span>11:00</span>
          {done && <div className="onboarding-practice-event"><Check size={14} /> {kind === 'draw' ? 'New event' : 'Read a chapter'}</div>}
          {dragging && kind === 'draw' && <div className="onboarding-practice-event onboarding-practice-event-preview">Selecting time…</div>}
          {!done && !dragging && <div className="onboarding-practice-placeholder">{kind === 'draw' ? 'Drag down to select time' : 'Drop the task here'}</div>}
        </div>
      </div>
      <div className="onboarding-practice-footer" aria-live="polite">{done ? 'You did it! This was just practice.' : kind === 'draw' ? 'Press and drag down the calendar.' : 'Drag the task into the calendar.'}</div>
      <button type="button" className="onboarding-practice-alternative" onClick={succeed}>{kind === 'draw' ? 'Or select a time with a click' : 'Or use Schedule in Tasks'}</button>
    </div>
  );
}
