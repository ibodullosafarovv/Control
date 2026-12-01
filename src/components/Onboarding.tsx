import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, ArrowRight, Pause, ShieldCheck, X } from 'lucide-react';
import type { StudyMode, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { blockerClient } from '../services/blockerClient';
import { IS_MAC } from '../services/platform';
import { FocusBlockingRules } from './FocusBlockingRules';
import { FocusTimerDisplay } from './FocusTimerDisplay';
import appIconLight from '../assets/icon-light.png';
import appIconDark from '../assets/icon-dark.png';
import './Onboarding.css';

const STEPS = [
  { id: 'welcome', title: 'Welcome to Control.' },
  { id: 'modes', title: 'Make space for what matters.' },
  { id: 'blocking', title: 'Protect your attention.' },
  { id: 'ready', title: 'Your time is yours.' },
] as const;

const DEMO_RULES = {
  blockingStrategy: 'dynamic_hosts',
  blocklist: ['youtube.com', 'reddit.com', 'x.com'],
  blockedApps: ['Discord', 'Slack', 'Steam'],
} satisfies Pick<StudyMode, 'blockingStrategy' | 'blocklist' | 'blockedApps'>;

const PREVIEW_SECONDS = 25 * 60;

function TimerPreview({ accent, reducedMotion }: { accent: string; reducedMotion: boolean }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let seconds = 0;
    const timer = window.setInterval(() => {
      seconds += 1;
      setElapsed(seconds);
      if (seconds === 8) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [reducedMotion]);

  return (
    <div className="onboarding-timer focus-timer-panel task-session-panel">
      <div className="control-eyebrow onboarding-timer-status">
        <span className="control-session-dot" /> Focusing
      </div>
      <FocusTimerDisplay secondsLeft={PREVIEW_SECONDS - elapsed} progress={elapsed / PREVIEW_SECONDS} accent={accent} />
      <span className="onboarding-timer-pause"><Pause size={15} fill="currentColor" /></span>
    </div>
  );
}

interface OnboardingProps {
  theme: ThemeId;
  reducedMotion: boolean;
  firstLaunch: boolean;
  onComplete: (blockingSelected: boolean) => void;
  onDismiss?: () => void;
}

export function Onboarding({ theme, reducedMotion, firstLaunch, onComplete, onDismiss }: OnboardingProps) {
  const colors = THEMES[theme];
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState(0);
  const [blockingSelected, setBlockingSelected] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const [setupError, setSetupError] = useState('');
  const { id, title } = STEPS[step];
  void firstLaunch;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useLayoutEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, [step]);

  const goToReady = (selected: boolean) => {
    setBlockingSelected(selected);
    setSetupError('');
    setStep(3);
  };

  const setUpBlocking = async () => {
    if (!IS_MAC) {
      goToReady(true);
      return;
    }

    setSettingUp(true);
    setSetupError('');
    setStep(2);
    try {
      const result = await blockerClient.installHelper();
      if (!result.success) {
        setSetupError('Website blocking setup wasn’t completed. You can try again or continue without it.');
        return;
      }
      goToReady(true);
    } catch {
      setSetupError('Website blocking setup wasn’t completed. You can try again or continue without it.');
    } finally {
      setSettingUp(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="onboarding"
      data-theme-mode={colors.isDark ? 'dark' : 'light'}
      data-reduced-motion={reducedMotion}
      data-section="timer"
      aria-labelledby="onboarding-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!settingUp) onDismiss?.();
      }}
      style={{
        '--onboarding-bg': colors.bgPrimary,
        '--control-surface': colors.bgCard,
        '--control-border': colors.border,
        '--control-secondary': colors.textSecondary,
        '--control-accent': colors.accent,
        '--control-on-accent': colors.accentText,
        color: colors.textPrimary,
        colorScheme: colors.isDark ? 'dark' : 'light',
      } as CSSProperties}
    >
      <div className="onboarding-chrome">
        {step > 0 && (
          <button type="button" className="onboarding-icon-button" aria-label="Back" disabled={settingUp}
            onClick={() => { setSetupError(''); setStep(step - 1); }}>
            <ArrowLeft size={18} />
          </button>
        )}
        {onDismiss && (
          <button type="button" className="onboarding-icon-button onboarding-close" aria-label="Close introduction"
            disabled={settingUp} onClick={onDismiss}>
            <X size={18} />
          </button>
        )}
      </div>

      <div className="onboarding-content">
        <div className="onboarding-stage" data-scene={id} key={`stage-${id}`} inert aria-hidden="true">
          {id === 'welcome' && (
            <div className="onboarding-mark">
              <img src={colors.isDark ? appIconDark : appIconLight} alt="" draggable={false} />
            </div>
          )}
          {id === 'modes' && (
            <div className="onboarding-modes">
              <div><strong>Default</strong><span>Everyday focus</span></div>
              <div><strong>Study</strong><span>Room for collaboration</span></div>
              <div><strong>Deep Work</strong><span>Fewer distractions</span></div>
              <div><strong>Break</strong><span>Time to recharge</span></div>
            </div>
          )}
          {id === 'blocking' && (
            <div className="onboarding-blocking">
              <FocusBlockingRules mode="Focus session" rules={DEMO_RULES} active />
              <span className="onboarding-shield"><ShieldCheck size={20} /></span>
            </div>
          )}
          {id === 'ready' && <TimerPreview accent={colors.accent} reducedMotion={reducedMotion} />}
        </div>

        <div className="onboarding-copy" key={`copy-${id}`}>
          <h1 id="onboarding-title" ref={titleRef} tabIndex={-1}>{title}</h1>
          {id === 'welcome' && <p>Plan your day, focus on a task, and make time for breaks.</p>}
          {id === 'modes' && <p>Modes bring your focus settings together. New installs include these examples; edit them or create your own.</p>}
          {id === 'blocking' && !setupError && <p>{IS_MAC ? 'Optional: website blocking requires one-time administrator approval from macOS. You can set it up later.' : 'Optional: set up blocking now, or choose later.'}</p>}
          {id === 'ready' && <p>Choose a mode, start a session, and adjust your settings as you go.</p>}
          {id === 'blocking' && setupError && <p role="status">{setupError}</p>}
        </div>

        <div className="onboarding-actions" aria-busy={settingUp}>
          {(id === 'welcome' || id === 'modes') && (
            <button type="button" className="onboarding-primary" onClick={() => setStep(step + 1)}>
              {id === 'welcome' ? 'Get started' : 'Continue'} <ArrowRight size={16} aria-hidden="true" />
            </button>
          )}
          {id === 'blocking' && (
            <>
              <button type="button" className="onboarding-primary" disabled={settingUp} onClick={() => void setUpBlocking()}>
                {settingUp ? 'Setting up…' : 'Set up blocking'} <ArrowRight size={16} aria-hidden="true" />
              </button>
              <button type="button" className="onboarding-later" disabled={settingUp} onClick={() => goToReady(false)}>
                {IS_MAC ? 'Continue without website blocking' : 'Later'}
              </button>
            </>
          )}
          {id === 'ready' && (
            <button type="button" className="onboarding-primary" onClick={() => onComplete(blockingSelected)}>
              Open Control <ArrowRight size={16} aria-hidden="true" />
            </button>
          )}
        </div>

        <ol className="onboarding-progress" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
          {STEPS.map((item, index) => (
            <li key={item.id} aria-current={index === step ? 'step' : undefined}>
              <span className="sr-only">{item.title}</span>
            </li>
          ))}
        </ol>
      </div>
    </dialog>
  );
}
