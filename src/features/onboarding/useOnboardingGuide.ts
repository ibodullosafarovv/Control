import { useCallback, useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import type { ControlAppData } from '../../types';
import type { NavTab } from '../../components/Header';
import type { OnboardingGuideStep } from '../../components/OnboardingGuide';
import { isOnboardingStepComplete, selectOnboardingProgress } from './progress';

interface GuideOptions {
  data: ControlAppData;
  dataRef: React.RefObject<ControlAppData>;
  setActiveTab: React.Dispatch<React.SetStateAction<NavTab>>;
  setSelectedLauncherModeId: React.Dispatch<React.SetStateAction<string>>;
}

export function useOnboardingGuide({ data, dataRef, setActiveTab, setSelectedLauncherModeId }: GuideOptions) {
  const [isIntroductionOpen, setIsIntroductionOpen] = useState(false);
  const [step, setStep] = useState<OnboardingGuideStep | null>(null);
  const [initialModeIds, setInitialModeIds] = useState<string[]>([]);
  const [initialTaskIds, setInitialTaskIds] = useState<string[]>([]);
  const celebratedStepsRef = useRef(new Set<OnboardingGuideStep>());
  const progress = selectOnboardingProgress(data, initialModeIds, initialTaskIds);
  const isComplete = step ? isOnboardingStepComplete(step, progress) : false;

  useEffect(() => window.controlAPI?.onViewIntroduction?.(() => setIsIntroductionOpen(true)), []);

  const start = useCallback(() => {
    setInitialModeIds(dataRef.current.modes.map((mode) => mode.id));
    setInitialTaskIds(dataRef.current.tasks.map((task) => task.id));
    celebratedStepsRef.current.clear();
    setStep('modes');
    setActiveTab('modes');
  }, [dataRef, setActiveTab]);

  const advance = useCallback(() => {
    setStep((current) => {
      if (current === 'modes') {
        if (progress.createdMode) setSelectedLauncherModeId(progress.createdMode.id);
        setActiveTab('tasks');
        return 'tasks';
      }
      if (current === 'tasks') {
        setActiveTab('planner');
        return 'planner';
      }
      return null;
    });
  }, [progress.createdMode, setActiveTab, setSelectedLauncherModeId]);

  const celebrate = useCallback((finale = false) => {
    if (!data.settings.reducedMotion) {
      confetti({
        particleCount: finale ? 150 : 70,
        spread: finale ? 90 : 62,
        startVelocity: finale ? 45 : 34,
        origin: { x: finale ? 0.5 : 0.82, y: finale ? 0.55 : 0.72 },
        colors: ['#38bdf8', '#34d399', '#facc15', '#a78bfa', '#fb7185'],
        ticks: 180,
      });
    }

  }, [data.settings.reducedMotion]);

  useEffect(() => {
    if (!step || !isComplete || celebratedStepsRef.current.has(step)) return;
    celebratedStepsRef.current.add(step);
    celebrate(false);
  }, [step, isComplete, progress.createdMode, progress.createdTask, progress.taskPlanned, celebrate]);

  const finish = useCallback(() => {
    celebrate(true);
    setStep(null);
  }, [celebrate]);

  return { isIntroductionOpen, setIsIntroductionOpen, step, setStep, progress, isComplete, start, advance, finish };
}
