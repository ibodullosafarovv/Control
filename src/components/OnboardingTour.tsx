import { useCallback, useEffect, useLayoutEffect, useState, type CSSProperties } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import type { NavTab } from './navigation';
import { navigationTarget, tourSteps, type TourStep } from '../features/onboarding/tour';
import './OnboardingTour.css';

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface OnboardingTourProps {
  step: TourStep;
  activeTab: NavTab;
  onTab: (tab: NavTab) => void;
  onOpenPlannerTools?: () => void;
  onSkip: () => void;
  onComplete: () => void;
}

const CARD_GAP = 18;
const stepOrder = Object.keys(tourSteps) as TourStep[];

function rectOf(element: Element | null | undefined): Rect | null {
  if (!element) return null;
  const box = element.getBoundingClientRect();
  if (!box.width || !box.height) return null;
  return { top: box.top, left: box.left, width: box.width, height: box.height };
}

/** Keep the coachmark and its spotlight on screen even for narrow windows. */
function placeCard(target: Rect, cardWidth: number, cardHeight: number) {
  const margin = 12;
  const center = target.left + target.width / 2;
  const left = Math.min(Math.max(margin, center - cardWidth / 2), window.innerWidth - cardWidth - margin);
  const above = target.top - CARD_GAP - cardHeight >= margin;
  const top = above ? target.top - CARD_GAP - cardHeight : target.top + target.height + CARD_GAP;
  return { left, top: Math.min(top, window.innerHeight - cardHeight - margin), side: above ? 'above' as const : 'below' as const };
}

export function OnboardingTour({ step, activeTab, onTab, onOpenPlannerTools, onSkip, onComplete }: OnboardingTourProps) {
  const [target, setTarget] = useState<Rect | null>(null);
  const [cardHeight, setCardHeight] = useState(220);
  const [visible, setVisible] = useState(false);
  const definition = tourSteps[step];
  const index = stepOrder.indexOf(step);
  const accent = step === 'task' ? 'var(--control-tasks-accent, var(--control-accent))' : 'var(--control-accent)';

  const goTo = useCallback((nextStep: TourStep | undefined) => {
    if (!nextStep) return;
    onTab(navigationTarget(nextStep));
  }, [onTab]);

  const measure = useCallback(() => {
    if (step === 'planner') onOpenPlannerTools?.();
    const next = rectOf(document.querySelector(`[data-tour-target="${step}"]`));
    if (!next) return false;
    setTarget(previous => previous && previous.left === next.left && previous.top === next.top &&
      previous.width === next.width && previous.height === next.height ? previous : next);
    return true;
  }, [step, onOpenPlannerTools]);

  useLayoutEffect(() => {
    setVisible(false);
    let animationFrame = 0;
    const attempt = (remaining: number) => {
      if (!measure() && remaining > 0) {
        animationFrame = window.requestAnimationFrame(() => attempt(remaining - 1));
      } else {
        animationFrame = window.requestAnimationFrame(() => setVisible(true));
      }
    };
    attempt(40);
    return () => window.cancelAnimationFrame(animationFrame);
  }, [measure, activeTab]);

  useLayoutEffect(() => {
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [measure]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onSkip();
      }
      if (event.key === 'Enter' && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        if (index === stepOrder.length - 1) onComplete();
        else goTo(stepOrder[index + 1]);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [goTo, index, onComplete, onSkip]);

  const next = () => {
    if (index === stepOrder.length - 1) onComplete();
    else goTo(stepOrder[index + 1]);
  };

  const card = target ? placeCard(target, Math.min(360, window.innerWidth - 24), cardHeight) : { left: 24, top: 24, side: 'below' as const };
  const style = { '--tour-accent': accent } as CSSProperties;

  return (
    <div style={style}>
      <div className="onboarding-tour-backdrop" data-visible={visible} inert aria-hidden="true" />
      {target && (
        <div className="onboarding-tour-spotlight" inert aria-hidden="true" style={{
          top: target.top - 4, left: target.left - 4, width: target.width + 8, height: target.height + 8,
          opacity: visible ? 1 : 0,
        }} />
      )}
      <section className="onboarding-tour-card" data-side={card.side}
        role="dialog" aria-modal="true" aria-labelledby="onboarding-tour-title"
        style={{ left: card.left, top: card.top, opacity: visible ? 1 : 0 }}
        ref={(element) => { if (element) setCardHeight(previous => Math.abs(previous - element.offsetHeight) > 2 ? element.offsetHeight : previous); }}>
        <div className="onboarding-tour-step">Step {index + 1} of {stepOrder.length}</div>
        <h2 id="onboarding-tour-title">{definition.title}</h2>
        <p>{definition.body}</p>
        <div className="onboarding-tour-actions">
          <button type="button" className="onboarding-tour-skip" onClick={onSkip}>Skip tour</button>
          <div className="onboarding-tour-dots" aria-hidden="true">
            {stepOrder.map((key, dotIndex) => <span key={key} data-active={dotIndex === index} />)}
          </div>
          <div className="flex items-center gap-2">
            {index > 0 && <button type="button" className="onboarding-tour-back" onClick={() => goTo(stepOrder[index - 1])}>Back</button>}
            <button type="button" className="onboarding-tour-next" onClick={next}>
              {index === stepOrder.length - 1 ? 'Finish' : 'Next'} {index === stepOrder.length - 1 ? <Check size={14} /> : <ArrowRight size={14} />}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
