import { describe, expect, it } from 'vitest';
import { isBreakTitle } from '../src/desktop/services/scheduleTemplates';

describe('isBreakTitle (B-16)', () => {
  it('matches exact, prefixed, and suffixed break titles', () => {
    expect(isBreakTitle('Break')).toBe(true);
    expect(isBreakTitle('Long Break')).toBe(true);
    expect(isBreakTitle('Break: wind down')).toBe(true);
    expect(isBreakTitle('Rest — 10 min')).toBe(true);
    expect(isBreakTitle('Lunch Break')).toBe(true);
  });

  it('does not match leading-verb control titles', () => {
    expect(isBreakTitle('Break down 50 problems')).toBe(false);
    expect(isBreakTitle('English 50')).toBe(false);
    expect(isBreakTitle('')).toBe(false);
  });
});
