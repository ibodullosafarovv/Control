import { useState } from 'react';
import { CheckSquare, CalendarDays, Timer, Shield, X } from 'lucide-react';
import { WebsiteBlockingSetup } from './WebsiteBlockingSetup';
import type { ThemeId } from '../types';
import './Onboarding.css';

interface OnboardingProps {
  theme: ThemeId;
  onComplete: () => void;
}

export function Onboarding({ theme, onComplete }: OnboardingProps) {
  const [step, setStep] = useState<'overview' | 'blocking'>('overview');
  return (
    <aside className="control-tour" data-theme-mode={theme === 'dark' ? 'dark' : 'light'} aria-label="Control introduction">
      <button type="button" className="control-tour-close" onClick={onComplete} aria-label="Close introduction"><X size={17} /></button>
      {step === 'overview' ? <>
        <h2>Make space for your work.</h2>
        <p>Bring your tasks, plans, and focus sessions together in Control.</p>
        <div className="control-tour-flow" aria-label="How Control works">
          <div><CheckSquare size={20} /><strong>Capture</strong><span>Add a task</span></div>
          <div><CalendarDays size={20} /><strong>Plan</strong><span>Make time</span></div>
          <div><Timer size={20} /><strong>Focus</strong><span>Start a session</span></div>
        </div>
        <div className="control-tour-actions">
          <button type="button" className="control-tour-back" onClick={onComplete}>Skip introduction</button>
          <button type="button" className="control-tour-next" onClick={() => setStep('blocking')}>Continue</button>
        </div>
      </> : <>
        <div className="control-tour-shield"><Shield size={24} /></div>
        <h2>Focus with fewer distractions.</h2>
        <p>Control can block websites in your mode during a focus session. Setup is optional and can be changed later in Settings.</p>
        <div className="control-tour-setup"><WebsiteBlockingSetup /></div>
        <div className="control-tour-actions">
          <button type="button" className="control-tour-back" onClick={() => setStep('overview')}>Back</button>
          <button type="button" className="control-tour-next" onClick={onComplete}>Open Control</button>
        </div>
      </>}
    </aside>
  );
}
