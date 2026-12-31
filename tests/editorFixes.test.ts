import { describe, expect, it } from 'vitest';
import { endsTooEarly } from '../src/desktop/features/planner/eventTimes';

describe('event times', () => {
  const at = (startTime: string, endTime: string, allDay?: boolean) => ({ startTime, endTime, allDay });

  it('refuses an end at or before the start', () => {
    expect(endsTooEarly(at('10:00', '09:00'))).toBe(true);
    expect(endsTooEarly(at('10:00', '10:00'))).toBe(true);
    expect(endsTooEarly(at('10:00', '10:01'))).toBe(false);
    expect(endsTooEarly(at('10:00', '09:00', true))).toBe(false);
  });

  it('lets an event without a length from Google be renamed but not moved wrongly', () => {
    expect(endsTooEarly(at('10:00', '10:00'), at('10:00', '10:00'))).toBe(false);
    expect(endsTooEarly(at('11:00', '10:00'), at('10:00', '10:00'))).toBe(true);
  });
});
