import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ListChecks,
  ShieldCheck,
  Sparkles,
  Target,
  TimerReset,
} from 'lucide-react';
import { ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import appIconLight from '../assets/icon-light.png';
import appIconDark from '../assets/icon-dark.png';

interface SetupWizardProps {
  theme: ThemeId;
  onComplete: (name: string) => void;
  initialName?: string;
  onDismiss?: () => void;
}

const STEPS = [
  { label: 'Welcome', icon: Sparkles },
  { label: 'How it works', icon: Target },
  { label: 'Make it yours', icon: Check },
];

/** A short, first-run introduction shown before the main workspace. */
export const SetupWizard: React.FC<SetupWizardProps> = ({
  theme,
  onComplete,
  initialName = '',
  onDismiss,
}) => {
  const currentTheme = THEMES[theme] || THEMES.serika;
  const isDark = currentTheme.isDark;
  const appIcon = isDark ? appIconDark : appIconLight;
  const [step, setStep] = useState(0);
  const [name, setName] = useState(initialName);
  const inputRef = useRef<HTMLInputElement>(null);
  const trimmed = name.trim().slice(0, 40);

  useEffect(() => {
    if (step === 2) window.setTimeout(() => inputRef.current?.focus(), 180);
  }, [step]);

  const finish = () => {
    if (!trimmed) {
      inputRef.current?.focus();
      return;
    }
    onComplete(trimmed);
  };

  const next = () => setStep((current) => Math.min(current + 1, STEPS.length - 1));
  const back = () => setStep((current) => Math.max(current - 1, 0));

  return (
    <main
      data-theme-mode={isDark ? 'dark' : 'light'}
      className="setup-shell h-screen overflow-hidden font-semibold relative"
      style={{ backgroundColor: currentTheme.bgPrimary, color: currentTheme.textPrimary }}
      aria-label="Welcome to Control"
    >
      <div className="setup-grid" aria-hidden="true" />
      <div className="setup-glow setup-glow-one" aria-hidden="true" />
      <div className="setup-glow setup-glow-two" aria-hidden="true" />

      <section className="setup-frame">
        <header className="setup-header window-drag-region">
          <div className="flex items-center gap-3">
            <img src={appIcon} alt="" className="w-10 h-10 rounded-xl object-cover shadow-lg" />
            <div>
              <p className="text-[15px] font-extrabold tracking-tight">Control</p>
              <p className="text-[11px]" style={{ color: currentTheme.textMuted }}>
                Your focus workspace
              </p>
            </div>
          </div>

          {onDismiss ? (
            <button
              type="button"
              onClick={onDismiss}
              className="setup-text-button"
              style={{ color: currentTheme.textMuted }}
            >
              Close introduction
            </button>
          ) : step < 2 && (
            <button
              type="button"
              onClick={() => setStep(2)}
              className="setup-text-button"
              style={{ color: currentTheme.textMuted }}
            >
              Skip tour
            </button>
          )}
        </header>

        <div className="setup-content" key={step}>
          {step === 0 && (
            <div className="setup-panel setup-enter">
              <div className="setup-eyebrow" style={{ color: currentTheme.accent }}>
                <Sparkles size={14} /> A calmer way to get things done
              </div>
              <h1 className="setup-title">
                Decide what matters.
                <br />
                <span style={{ color: currentTheme.accent }}>Protect the time for it.</span>
              </h1>
              <p className="setup-lede" style={{ color: currentTheme.textMuted }}>
                Tasks, plans, and focus sessions in one place.
              </p>

              <div className="setup-feature-row">
                <Feature icon={ListChecks} label="Choose a task" detail="Know exactly what comes next" />
                <Feature icon={TimerReset} label="Start a session" detail="Work in a clear, timed sprint" />
                <Feature icon={ShieldCheck} label="Stay protected" detail="Keep distracting apps out" />
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="setup-panel setup-enter">
              <div className="setup-eyebrow" style={{ color: currentTheme.accent }}>
                <Target size={14} /> Your first focused block
              </div>
              <h1 className="setup-title setup-title-small">Three steps. One clear outcome.</h1>
              <p className="setup-lede" style={{ color: currentTheme.textMuted }}>
                You can fine-tune everything later. For now, this is all you need to begin.
              </p>

              <div className="setup-workflow">
                <WorkflowItem
                  number="01"
                  title="Add what you want to finish"
                  detail="Capture a task in seconds, then choose it for your session."
                  color={currentTheme.accent}
                />
                <WorkflowItem
                  number="02"
                  title="Pick a focus mode"
                  detail="Use Deep Work, Study, or create a mode with your own boundaries."
                  color={currentTheme.accent}
                />
                <WorkflowItem
                  number="03"
                  title="Press start—and let Control help"
                  detail="The timer, progress, and optional distraction blocking work together."
                  color={currentTheme.accent}
                />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="setup-panel setup-panel-name setup-enter">
              <div className="setup-finish-icon" style={{ color: currentTheme.accent }}>
                <Check size={24} strokeWidth={2.5} />
              </div>
              <div className="text-center">
                <h1 className="setup-title setup-title-small">Let’s make Control yours.</h1>
                <p className="setup-lede mx-auto" style={{ color: currentTheme.textMuted }}>
                  What should we call you?
                </p>
              </div>

              <div className="w-full max-w-sm">
                <label htmlFor="setup-name" className="sr-only">
                  Your name
                </label>
                <input
                  id="setup-name"
                  ref={inputRef}
                  type="text"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  onKeyDown={(event) => event.key === 'Enter' && finish()}
                  placeholder="Your name"
                  maxLength={40}
                  className="setup-name-input"
                  style={{ color: currentTheme.textPrimary, borderColor: `${currentTheme.accent}66` }}
                  autoComplete="name"
                />
                <p className="mt-3 text-center text-[11px]" style={{ color: currentTheme.textMuted }}>
                  Used only for greetings and summaries. Change it anytime in Settings.
                </p>
              </div>
            </div>
          )}
        </div>

        <footer className="setup-footer">
          <div className="setup-progress" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
            {STEPS.map((item, index) => (
              <button
                key={item.label}
                type="button"
                onClick={() => setStep(index)}
                className={`setup-progress-step ${index === step ? 'is-current' : ''} ${index < step ? 'is-done' : ''}`}
                aria-label={`Go to ${item.label}`}
                aria-current={index === step ? 'step' : undefined}
                style={index <= step ? { backgroundColor: currentTheme.accent } : undefined}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {step > 0 && (
              <button type="button" onClick={back} className="setup-secondary-button">
                <ArrowLeft size={16} /> Back
              </button>
            )}
            {step < 2 ? (
              <button
                type="button"
                onClick={next}
                className="setup-primary-button"
                style={{ backgroundColor: currentTheme.accent }}
              >
                {step === 0 ? 'Show me around' : 'Personalize Control'} <ArrowRight size={16} />
              </button>
            ) : (
              <button
                type="button"
                onClick={finish}
                disabled={!trimmed}
                className="setup-primary-button disabled:opacity-40 disabled:cursor-not-allowed"
                style={{ backgroundColor: currentTheme.accent }}
              >
                Enter Control <ArrowRight size={16} />
              </button>
            )}
          </div>
        </footer>

        <p className="setup-privacy" style={{ color: currentTheme.textMuted }}>
          <ShieldCheck size={13} /> Your tasks and sessions stay on this device.
        </p>
      </section>
    </main>
  );
};

const Feature: React.FC<{
  icon: React.ComponentType<{ size?: number }>;
  label: string;
  detail: string;
}> = ({ icon: Icon, label, detail }) => (
  <div className="setup-feature">
    <span className="setup-feature-icon"><Icon size={19} /></span>
    <strong>{label}</strong>
    <small>{detail}</small>
  </div>
);

const WorkflowItem: React.FC<{ number: string; title: string; detail: string; color: string }> = ({
  number,
  title,
  detail,
  color,
}) => (
  <div className="setup-workflow-item">
    <span className="setup-workflow-number" style={{ color }}>{number}</span>
    <div>
      <h2>{title}</h2>
      <p>{detail}</p>
    </div>
  </div>
);

export default SetupWizard;
