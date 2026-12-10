import { describe, expect, it, vi } from 'vitest';
import { createSectionSwipeGesture, type SwipeWheel } from '../src/hooks/sectionSwipeGesture';

function wheel(timeStamp: number, deltaX: number, deltaY = 0, extra: Partial<SwipeWheel> = {}): SwipeWheel {
  return { timeStamp, deltaX, deltaY, deltaMode: 0, buttons: 0, ctrlKey: false, shiftKey: false, metaKey: false, altKey: false, ...extra };
}

describe('section swipe gesture', () => {
  it('navigates once per stream and handles another swipe without pointer movement', () => {
    const select = vi.fn();
    const gesture = createSectionSwipeGesture(select);
    gesture.handle(wheel(1000, 40), 'timer', true);
    gesture.handle(wheel(1010, 40), 'timer', true);
    gesture.handle(wheel(1020, 80), 'notes', true);
    expect(select.mock.calls).toEqual([['notes']]);
    gesture.handle(wheel(1200, 80), 'notes', true);
    expect(select.mock.calls).toEqual([['notes'], ['history']]);
  });

  it('allows vertical scrolling and modified or non-pixel wheel events', () => {
    const select = vi.fn();
    const gesture = createSectionSwipeGesture(select);
    gesture.handle(wheel(1000, 0, 30), 'timer', true);
    gesture.handle(wheel(1010, 100), 'timer', true);
    gesture.handle(wheel(1200, 100, 0, { ctrlKey: true }), 'timer', true);
    gesture.handle(wheel(1400, 100, 0, { deltaMode: 1 }), 'timer', true);
    expect(select).not.toHaveBeenCalled();
    gesture.handle(wheel(1600, -80), 'timer', true);
    expect(select).toHaveBeenCalledWith('planner');
  });

  it('resets when disabled, when a different section is selected, and after a timestamp reset', () => {
    const select = vi.fn();
    const gesture = createSectionSwipeGesture(select);
    gesture.handle(wheel(1000, 40), 'timer', true);
    gesture.handle(wheel(1010, 40), 'timer', false);
    gesture.handle(wheel(1020, 40), 'timer', true);
    gesture.handle(wheel(1030, 40), 'planner', true);
    expect(select).not.toHaveBeenCalled();
    gesture.handle(wheel(10, 80), 'planner', true);
    expect(select).toHaveBeenCalledWith('timer');
  });

  it('does not wrap at the ends', () => {
    const select = vi.fn();
    const gesture = createSectionSwipeGesture(select);
    gesture.handle(wheel(1000, -100), 'tasks', true);
    gesture.handle(wheel(1200, 100), 'history', true);
    expect(select).not.toHaveBeenCalled();
  });
});
