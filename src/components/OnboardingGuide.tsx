import React, { useEffect } from 'react';
import { ArrowRight, CalendarDays, Check, ListChecks, ShieldPlus, X } from 'lucide-react';
import { ThemeId } from '../types';
import { THEMES } from '../styles/themes';

export type OnboardingGuideStep = 'modes' | 'tasks' | 'planner';

interface OnboardingGuideProps {
  step: OnboardingGuideStep;
  theme: ThemeId;
  createdModeName?: string;
  createdTaskName?: string;
  createdTaskId?: string;
  isComplete: boolean;
  onNext: () => void;
  onFinish: () => void;
  onClose: () => void;
}

const CONTENT = {
  modes: {
    number: 1,
    icon: ShieldPlus,
    eyebrow: 'Build your boundaries',
    title: 'Create your own blocking mode',
    body: 'Select “Create Mode,” give it a name, then choose the websites and apps you want Control to block while you focus.',
    action: 'Add a task with this mode',
  },
  tasks: {
    number: 2,
    icon: ListChecks,
    eyebrow: 'Choose the work',
    title: 'Add tasks for your mode',
    body: 'Add what you want to finish, then use the mode selector on each task to connect it to the blocking mode you created.',
    action: 'Show me the Planner',
  },
  planner: {
    number: 3,
    icon: CalendarDays,
    eyebrow: 'Optional planning',
    title: 'Give important work a time',
    body: 'The Planner is optional. Use it when you want to place tasks on your day and turn intentions into scheduled focus blocks.',
    action: 'Celebrate & finish',
  },
} as const;

export const OnboardingGuide: React.FC<OnboardingGuideProps> = ({
  step,
  theme,
  createdModeName,
  createdTaskName,
  createdTaskId,
  isComplete,
  onNext,
  onFinish,
  onClose,
}) => {
  const colors = THEMES[theme] || THEMES.serika;
  const content = CONTENT[step];
  const Icon = content.icon;

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const target = step === 'modes'
        ? document.querySelector<HTMLElement>('[data-onboarding-target="mode-editor"]') ||
          document.querySelector<HTMLElement>('[data-onboarding-target="create-mode"]')
        : step === 'tasks'
          ? document.querySelector<HTMLElement>('[data-onboarding-target="task-creator"]')
          : (createdTaskId
              ? document.querySelector<HTMLElement>(`[data-onboarding-task-id="${createdTaskId}"]`)
              : null) || document.querySelector<HTMLElement>('[data-onboarding-target="planner-board"]');
      if (!target) return;
      target.classList.add('onboarding-highlight');
      target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 120);
    return () => {
      window.clearTimeout(timeout);
      document.querySelectorAll('.onboarding-highlight').forEach((element) =>
        element.classList.remove('onboarding-highlight')
      );
    };
  }, [step, createdModeName, createdTaskId]);

  return (
    <aside
      className="onboarding-guide"
      style={{
        color: colors.textPrimary,
        borderColor: colors.border,
        backgroundColor: colors.isDark ? 'rgba(13,15,22,.94)' : 'rgba(255,255,255,.95)',
      }}
      aria-live="polite"
      aria-label={`Getting started, step ${content.number} of 3`}
    >
      <div className="onboarding-guide-accent" style={{ backgroundColor: colors.accent }} />
      <button
        type="button"
        onClick={onClose}
        className="onboarding-guide-close"
        aria-label="Close getting started guide"
        title="Close guide"
      >
        <X size={15} />
      </button>

      <div className="onboarding-guide-topline">
        <span className="onboarding-guide-icon" style={{ color: colors.accent, backgroundColor: `${colors.accent}18` }}>
          <Icon size={18} />
        </span>
        <div>
          <p style={{ color: colors.accent }}>{content.eyebrow}</p>
          <small>Step {content.number} of 3</small>
        </div>
      </div>

      <h2>{content.title}</h2>
      <p className="onboarding-guide-body" style={{ color: colors.textSecondary }}>
        {content.body}
      </p>

      {step === 'modes' && createdModeName && (
        <div className="onboarding-guide-success" style={{ color: colors.accent }}>
          <Check size={14} /> “{createdModeName}” is ready to use.
        </div>
      )}

      {step === 'tasks' && createdTaskName && (
        <div className="onboarding-guide-success" style={{ color: colors.accent }}>
          <Check size={14} /> “{createdTaskName}” is connected and ready.
        </div>
      )}

      {step === 'planner' && isComplete && (
        <div className="onboarding-guide-success" style={{ color: colors.accent }}>
          <Check size={14} /> Your first focus block is on the plan.
        </div>
      )}

      <div className="onboarding-guide-actions">
        {step === 'tasks' && (
          <button type="button" onClick={onFinish} className="onboarding-guide-skip">
            Skip Planner & finish
          </button>
        )}
        {step === 'planner' && !isComplete && (
          <button type="button" onClick={onFinish} className="onboarding-guide-skip">
            Skip for now
          </button>
        )}
        <button
          type="button"
          onClick={step === 'planner' ? onFinish : onNext}
          disabled={!isComplete}
          className="onboarding-guide-next disabled:opacity-40 disabled:cursor-not-allowed"
          style={{ backgroundColor: colors.accent, color: colors.accentText }}
        >
          {isComplete ? content.action : step === 'modes' ? 'Create a mode above' : step === 'tasks' ? 'Add a task above' : 'Schedule your task'}
          {isComplete && (step === 'planner' ? <Check size={15} /> : <ArrowRight size={15} />)}
        </button>
      </div>
    </aside>
  );
};

export default OnboardingGuide;
