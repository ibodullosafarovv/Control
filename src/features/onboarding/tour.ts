import type { NavTab } from '../../components/navigation';

export type TourStep = 'welcome' | 'task' | 'planner' | 'focus' | 'navigate' | 'blocking';

export interface TourDefinition {
  title: string;
  body: string;
  tab: NavTab;
}

/** Each step points at a real element in the live app — never a mock widget. */
export const tourSteps: Record<TourStep, TourDefinition> = {
  welcome: {
    title: 'Welcome to Control.',
    body: 'This quick tour walks through the real app. Each step highlights the actual control you will use, and your work stays yours.',
    tab: 'tasks',
  },
  task: {
    title: 'Start with a task.',
    body: 'Type a task in this composer and press Enter or Add Task. It is added to your real task list — you can check it off, schedule it, and focus on it.',
    tab: 'tasks',
  },
  planner: {
    title: 'Give work a time.',
    body: 'The Planner is where your day takes shape. Open Planner tools to drag a task from the backlog onto the calendar, or drag on empty time to make an event.',
    tab: 'planner',
  },
  focus: {
    title: 'Protect your attention.',
    body: 'Set a duration, choose a task, and press Start Focus. Control blocks distractions for the session and tracks your progress.',
    tab: 'timer',
  },
  navigate: {
    title: 'Everything has its place.',
    body: 'Switch between Tasks, Planner, Focus, Notes, and Stats here. You can also swipe sideways or use Cmd+1 through Cmd+5.',
    tab: 'tasks',
  },
  blocking: {
    title: 'Your time is yours.',
    body: 'Modes hold the sites and apps you block during focus. Website blocking needs one-time macOS approval; you can set it up any time from Settings.',
    tab: 'timer',
  },
};

export function navigationTarget(step: TourStep): NavTab {
  return tourSteps[step].tab;
}
import type { ControlAppData } from '../../types';

export function findNewTask(tasks: ControlAppData['tasks'], initialIds: ReadonlySet<string>): boolean {
  return tasks.some(task => !initialIds.has(task.id));
}

export function findNewBlock(plans: ControlAppData['plans'], initialIds: ReadonlySet<string>): boolean {
  return Object.values(plans).some(plan => plan.blocks.some(block => !initialIds.has(block.id)));
}
