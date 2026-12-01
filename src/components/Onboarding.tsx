import confetti from 'canvas-confetti';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Globe, Laptop, Pause, Shield, ShieldCheck, X, Zap } from 'lucide-react';
import type { StudyMode, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { blockerClient } from '../services/blockerClient';
import { IS_MAC } from '../services/platform';
import { FocusBlockingRules } from './FocusBlockingRules';
import { FocusTimerDisplay } from './FocusTimerDisplay';
import { BrandIcon } from './BrandIcon';
import { OnboardingPractice } from './OnboardingPractice';
import { INITIAL_MODES } from '../services/defaultData';
import appIconLight from '../assets/icon-light.png';
import appIconDark from '../assets/icon-dark.png';
import './Onboarding.css';

const STEPS = [
  { id: 'welcome', title: 'Welcome to Control.' },
  { id: 'tasks', title: 'Start with a task.' },
  { id: 'modes', title: 'Make space for what matters.' },
  { id: 'draw', title: 'Make room in your day.' },
  { id: 'schedule', title: 'Give a task a time.' },
  { id: 'swipe', title: 'Find your way around.' },
  { id: 'explore', title: 'Everything in its place.' },
  { id: 'blocking', title: 'Protect your attention.' },
  { id: 'ready', title: 'Your time is yours.' },
] as const;

const DEMO_RULES = {
  blockingStrategy: 'dynamic_hosts',
  blocklist: ['youtube.com', 'reddit.com', 'x.com'],
  blockedApps: ['Discord', 'Slack', 'Steam'],
} satisfies Pick<StudyMode, 'blockingStrategy' | 'blocklist' | 'blockedApps'>;


const MODE_PRESENTATION = [
  { Icon: Shield, description: 'Everyday focus' },
  { Icon: BookOpen, description: 'Room for collaboration' },
  { Icon: Zap, description: 'Fewer distractions' },
];

function ModeExamples() {
  return (
    <div className="onboarding-modes">
      <div className="onboarding-modes-caption">One mode <ArrowRight size={12} /> its own rules</div>
      {INITIAL_MODES.map((mode, index) => {
        const { Icon, description } = MODE_PRESENTATION[index];
        const groups = [
          { label: 'Sites', Icon: Globe, items: mode.blocklist },
          { label: 'Apps', Icon: Laptop, items: mode.blockedApps ?? [] },
        ];
        return (
          <div className="onboarding-mode-card" key={mode.id} style={{ '--mode-color': mode.color, '--mode-index': index } as CSSProperties}>
            <div className="onboarding-mode-heading">
              <span className="onboarding-mode-icon"><Icon size={17} /></span>
              <span><strong>{mode.name}</strong><small>{description}</small></span>
            </div>
            <div className="onboarding-mode-rules">
              {mode.blockingStrategy === 'none' ? <span className="onboarding-mode-empty">No blocking rules</span> : groups.map(group => (
                <div className="onboarding-mode-rule" key={group.label} title={`${group.label}: ${group.items.join(', ')}`}>
                  <span className="onboarding-rule-label"><group.Icon size={12} /> {group.label}</span>
                  <span className="onboarding-rule-icons">
                    {group.items.slice(0, 4).map(item => <span className="onboarding-rule-icon" key={item}><BrandIcon name={item} size={13} fallback="initials" /></span>)}
                    {group.items.length > 4 && <span className="onboarding-rule-more">+{group.items.length - 4}</span>}
                  </span>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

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
  const confettiRef = useRef<HTMLCanvasElement>(null);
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
    setStep(STEPS.findIndex(item => item.id === 'ready'));
  };

  const setUpBlocking = async () => {
    if (!IS_MAC) {
      goToReady(true);
      return;
    }

    setSettingUp(true);
    setSetupError('');
    setStep(STEPS.findIndex(item => item.id === 'blocking'));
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

  const celebrate = () => {
    if (reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches || !confettiRef.current) return;
    confetti.create(confettiRef.current, { resize: true, useWorker: false })({ particleCount: 60, spread: 65, origin: { y: .5 }, disableForReducedMotion: true });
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
      <canvas className="onboarding-confetti" ref={confettiRef} aria-hidden="true" />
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
        <div className="onboarding-stage" data-scene={id} key={`stage-${id}`}>
          {id === 'welcome' && (
            <div className="onboarding-mark">
              <img src={colors.isDark ? appIconDark : appIconLight} alt="" draggable={false} />
            </div>
          )}
          {(id === 'tasks' || id === 'draw' || id === 'schedule' || id === 'swipe') && <OnboardingPractice kind={id} onSuccess={celebrate} />}
          {id === 'modes' && (
            <ModeExamples />
          )}
          {id === 'explore' && <div className="onboarding-practice onboarding-explore">
            <div><strong>Focus</strong><span>Start a timer and protect your attention</span></div>
            <div><strong>Notes</strong><span>Keep thoughts close to your work</span></div>
            <div><strong>Stats</strong><span>Look back at your focus over time</span></div>
          </div>}
          {id === 'blocking' && (
            <div className="onboarding-blocking" inert aria-hidden="true">
              <FocusBlockingRules mode="Focus session" rules={DEMO_RULES} active />
              <span className="onboarding-shield"><ShieldCheck size={20} /></span>
            </div>
          )}
          {id === 'ready' && <TimerPreview accent={colors.accent} reducedMotion={reducedMotion} />}
        </div>

        <div className="onboarding-copy" key={`copy-${id}`}>
          <h1 id="onboarding-title" ref={titleRef} tabIndex={-1}>{title}</h1>
          {id === 'welcome' && <p>Plan your day, focus on a task, and make time for breaks.</p>}
          {id === 'tasks' && <p>Add what you want to do in Tasks. Set a duration and start focusing now, or schedule it for later. Try completing the example.</p>}
          {id === 'modes' && <p>Modes group the sites and apps you want to block during focus. Default is your everyday starting point; Study allows more collaboration, while Deep Work blocks more. Edit the rules or create your own.</p>}
          {id === 'draw' && <p>In Planner, drag down an empty part of the calendar to choose a time range, then fill in the event details.</p>}
          {id === 'schedule' && <p>Drag a task from the Planner backlog onto the calendar to give it a time. You can also move or resize an existing block.</p>}
          {id === 'swipe' && <p>Use a two-finger horizontal trackpad swipe to move between sections, or select a section directly. Try it in this example.</p>}
          {id === 'modes' && <p className="sr-only">Starter examples: {INITIAL_MODES.map(mode => `${mode.name}: ${mode.blockingStrategy === 'none' ? 'no blocking rules' : `blocked sites ${mode.blocklist.join(', ')}; blocked apps ${(mode.blockedApps ?? []).join(', ')}`}`).join('. ')}.</p>}
          {id === 'explore' && <p>Focus, Notes, and Stats each have a place in the sidebar. Explore at your own pace and adjust Control in Settings.</p>}
          {id === 'blocking' && !setupError && <p>{IS_MAC ? 'Optional: website blocking requires one-time administrator approval from macOS. You can set it up later.' : 'Optional: set up blocking now, or choose later.'}</p>}
          {id === 'ready' && <p>Choose a mode, start a session, and adjust your settings as you go.</p>}
          {id === 'blocking' && setupError && <p role="status">{setupError}</p>}
        </div>

        <div className="onboarding-actions" aria-busy={settingUp}>
          {id !== 'blocking' && id !== 'ready' && (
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
