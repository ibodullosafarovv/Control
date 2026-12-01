import { describe, expect, it } from 'vitest';
import { isCalendarRangeDrag, isNextSectionSwipe, isTaskDrop } from '../src/features/onboarding/practice';

describe('onboarding practice gestures', () => {
  it('recognizes a deliberate calendar drag in either direction', () => {
    expect(isCalendarRangeDrag(50, 90)).toBe(true);
    expect(isCalendarRangeDrag(90, 50)).toBe(true);
    expect(isCalendarRangeDrag(50, 60)).toBe(false);
  });
  it('only accepts a task dropped inside the calendar', () => {
    const calendar = { left: 100, right: 300, top: 40, bottom: 200 };
    expect(isTaskDrop(150, 100, calendar)).toBe(true);
    expect(isTaskDrop(99, 100, calendar)).toBe(false);
    expect(isTaskDrop(150, 100, null)).toBe(false);
  });
  it('recognizes a horizontal swipe toward the next section', () => {
    expect(isNextSectionSwipe(80, 10)).toBe(true);
    expect(isNextSectionSwipe(-80, 10)).toBe(false);
    expect(isNextSectionSwipe(80, 70)).toBe(false);
    expect(isNextSectionSwipe(30, 0)).toBe(false);
  });
});
