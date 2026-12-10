import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSwipeSettler } from '../src/hooks/swipeSettler';

describe('trackpad swipe settling', () => {
  afterEach(() => vi.useRealTimers());

  it('waits for momentum and handles consecutive swipes separately', () => {
    vi.useFakeTimers();
    const navigate = vi.fn();
    const settler = createSwipeSettler(120, navigate);
    settler.touch();
    vi.advanceTimersByTime(80);
    settler.touch();
    vi.advanceTimersByTime(119);
    expect(navigate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(navigate).toHaveBeenCalledTimes(1);
    settler.touch();
    vi.advanceTimersByTime(120);
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  it('cancels a pending navigation on cleanup', () => {
    vi.useFakeTimers();
    const navigate = vi.fn();
    const settler = createSwipeSettler(120, navigate);
    settler.touch();
    settler.cancel();
    vi.advanceTimersByTime(120);
    expect(navigate).not.toHaveBeenCalled();
  });
});
