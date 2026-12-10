import { CheckSquare, CalendarDays, Timer, Shield, X } from 'lucide-react';
import type { ThemeId } from '../types';
import './Onboarding.css';

interface OnboardingProps {
  theme: ThemeId;
  onComplete: () => void;
  onOpenBlockingSetup: () => void;
}

export function Onboarding({ theme, onComplete, onOpenBlockingSetup }: OnboardingProps) {
  return (
    <aside className="control-tour" data-theme-mode={theme === 'dark' ? 'dark' : 'light'} aria-label="Control introduction">
      <button type="button" className="control-tour-close" onClick={onComplete} aria-label="Close introduction"><X size={17} /></button>
      <h2>Make space for your work.</h2>
      <p>Bring your tasks, plans, and focus sessions together in Control.</p>
      <div className="control-tour-flow" aria-label="How Control works">
        <div><CheckSquare size={20} /><strong>Capture</strong><span>Add a task</span></div>
        <div><CalendarDays size={20} /><strong>Plan</strong><span>Make time</span></div>
        <div><Timer size={20} /><strong>Focus</strong><span>Start a session</span></div>
      </div>
      <div className="control-tour-blocking"><Shield size={19} /><span><strong>Keep distractions out</strong><br />Set up website blocking when you’re ready.</span></div>
      <div className="control-tour-actions">
        <button type="button" className="control-tour-back" onClick={onOpenBlockingSetup}>Set up blocking</button>
        <button type="button" className="control-tour-next" onClick={onComplete}>Open Control</button>
      </div>
    </aside>
  );
}
