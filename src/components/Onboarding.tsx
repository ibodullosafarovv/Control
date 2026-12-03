import { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { ArrowLeft, ArrowRight, Check, X } from 'lucide-react';
import type { ControlAppData, ThemeId } from '../types';
import type { NavTab } from './navigation';
import { findNewBlock, findNewTask } from '../features/onboarding/tour';
import './Onboarding.css';

type TourStep = 'welcome' | 'tasks' | 'modes' | 'planner' | 'swipe' | 'focus' | 'notes' | 'stats' | 'ready';
const STEPS: { id: TourStep; title: string; tab?: NavTab; text: string }[] = [
  { id: 'welcome', title: 'Welcome to Control', text: 'Let’s take a look around. You can use the app as we go, and skip or end the tour whenever you like.' },
  { id: 'tasks', title: 'Add something to do', tab: 'tasks', text: 'Type a real task in the “Add a task…” field and choose Add Task. You can pick a mode for it or start a focus session later.' },
  { id: 'modes', title: 'Make modes your own', tab: 'modes', text: 'A mode groups focus settings and blocking rules. Default is an everyday starting point; Study leaves more room for collaboration, while Deep Work blocks more. Open a mode to edit its websites and apps, or create your own. Blocking only applies when enabled and set up.' },
  { id: 'planner', title: 'Give your task a time', tab: 'planner', text: 'Drag a task from Tasks Backlog onto the calendar, then confirm the details to save it. You can also use the + button, or drag on empty time to create an event. A planner block can have no mode.' },
  { id: 'swipe', title: 'Move between sections', tab: 'planner', text: 'Try swiping horizontally with two fingers on your trackpad to move between sections. You can also use the navigation buttons at the top.' },
  { id: 'focus', title: 'Start a focus session', tab: 'timer', text: 'Choose a duration and mode here when you’re ready to focus. You’re always in control of when a session starts.' },
  { id: 'notes', title: 'Keep your thoughts nearby', tab: 'notes', text: 'Use Notes to capture ideas and keep them alongside your work.' },
  { id: 'stats', title: 'See your progress', tab: 'history', text: 'Stats shows your completed focus sessions over time. It will fill in as you use Control.' },
  { id: 'ready', title: 'Make Control yours', tab: 'tasks', text: 'Your task and any planner blocks you created are real and will stay here. Change your modes and settings whenever you like.' },
];

interface OnboardingProps {
  theme: ThemeId;
  reducedMotion: boolean;
  data: ControlAppData;
  swipeCount: number;
  onSelectTab: (tab: NavTab) => void;
  onComplete: () => void;
}

export function Onboarding({ theme, reducedMotion, data, swipeCount, onSelectTab, onComplete }: OnboardingProps) {
  const [step, setStep] = useState(0);
  const [completed, setCompleted] = useState<Partial<Record<TourStep, boolean>>>({});
  const initialTaskIds = useRef(new Set(data.tasks.map(task => task.id)));
  const initialBlockIds = useRef(new Set(Object.values(data.plans).flatMap(plan => plan.blocks.map(block => block.id))));
  const initialSwipeCount = useRef(swipeCount);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rewarded = useRef(new Set<TourStep>());
  const current = STEPS[step];

  const reward = (id: TourStep) => {
    if (rewarded.current.has(id)) return;
    rewarded.current.add(id);
    setCompleted(previous => previous[id] ? previous : { ...previous, [id]: true });
    if (!reducedMotion && !window.matchMedia('(prefers-reduced-motion: reduce)').matches && canvasRef.current) {
      confetti.create(canvasRef.current, { resize: true, useWorker: false })({ particleCount: 65, spread: 70, origin: { x: .8, y: .7 }, disableForReducedMotion: true });
    }
  };

  useEffect(() => {
    if (current.id === 'tasks' && !completed.tasks && findNewTask(data.tasks, initialTaskIds.current)) reward('tasks');
    if (current.id === 'planner' && !completed.planner && findNewBlock(data.plans, initialBlockIds.current)) reward('planner');
    if (current.id === 'swipe' && !completed.swipe && swipeCount > initialSwipeCount.current) reward('swipe');
  }, [data.tasks, data.plans, swipeCount, current.id, completed, reducedMotion]);

  const go = (next: number) => {
    const target = STEPS[next];
    if (!target) return;
    if (target.id === 'swipe') initialSwipeCount.current = swipeCount;
    setStep(next);
    if (target.tab) onSelectTab(target.tab);
  };

  return (
    <>
      <canvas className="tour-confetti" ref={canvasRef} aria-hidden="true" />
      <aside className="control-tour" data-theme-mode={theme === 'dark' ? 'dark' : 'light'} aria-label="Control introduction">
        <div className="control-tour-top"><span>Getting started · {step + 1} of {STEPS.length}</span><button type="button" onClick={onComplete} aria-label="End introduction"><X size={17} /></button></div>
        <div className="control-tour-copy" aria-live="polite">
          <h2>{current.title}</h2>
          <p>{current.text}</p>
          {completed[current.id] && <p className="control-tour-success"><Check size={15} /> Nice work!</p>}
          {(current.id === 'tasks' || current.id === 'planner' || current.id === 'swipe') && !completed[current.id] && <p className="control-tour-hint">Try it in the app, or continue when you’re ready.</p>}
        </div>
        <div className="control-tour-actions">
          {step > 0 && <button type="button" className="control-tour-back" onClick={() => go(step - 1)}><ArrowLeft size={14} /> Back</button>}
          <button type="button" className="control-tour-next" onClick={() => step === STEPS.length - 1 ? onComplete() : go(step + 1)}>
            {step === 0 ? 'Start tour' : step === STEPS.length - 1 ? 'Finish' : 'Continue'} <ArrowRight size={14} />
          </button>
        </div>
      </aside>
    </>
  );
}
