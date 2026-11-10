import type { ControlAppData } from '../../types';
import type { OnboardingGuideStep } from '../../components/OnboardingGuide';

/** Progress is based only on items created after this guide was opened. */
export function selectOnboardingProgress(
  data: ControlAppData,
  initialModeIds: readonly string[],
  initialTaskIds: readonly string[],
) {
  const createdMode = data.modes.find((mode) => !initialModeIds.includes(mode.id));
  const modeReady = !!createdMode &&
    createdMode.name.trim().length > 0 &&
    createdMode.name.trim().toLowerCase() !== 'custom mode';
  const createdTask = data.tasks.find((task) =>
    !initialTaskIds.includes(task.id) &&
    !!createdMode &&
    task.modeId === createdMode.id
  );
  const taskPlanned = !!createdTask && Object.values(data.plans).some((plan) =>
    (plan.blocks || []).some((block) => block.taskId === createdTask.id)
  );
  return { createdMode, modeReady, createdTask, taskPlanned };
}

export function isOnboardingStepComplete(
  step: OnboardingGuideStep,
  progress: ReturnType<typeof selectOnboardingProgress>,
): boolean {
  return step === 'modes' ? progress.modeReady
    : step === 'tasks' ? !!progress.createdTask
      : progress.taskPlanned;
}
