import { describe, expect, it } from 'vitest';
import { navigationTarget, tourSteps, type TourStep } from '../src/features/onboarding/tour';

describe('guided onboarding tour', () => {
  it('walks through real screens instead of a mock dialog', () => {
    expect(Object.keys(tourSteps)).toEqual(['welcome', 'task', 'planner', 'focus', 'navigate', 'blocking']);
    expect(tourSteps.task.tab).toBe('tasks');
    expect(tourSteps.planner.tab).toBe('planner');
    expect(tourSteps.focus.tab).toBe('timer');
  });

  it('navigates the app to each highlighted screen', () => {
    const steps = Object.keys(tourSteps) as TourStep[];
    expect(steps.map(navigationTarget)).toEqual(['tasks', 'tasks', 'planner', 'timer', 'tasks', 'timer']);
  });

  it('explains that created tasks are real and the planner is opened through its tools', () => {
    expect(tourSteps.task.body).toMatch(/real task list/);
    expect(tourSteps.planner.body).toMatch(/Planner tools/);
  });
});
