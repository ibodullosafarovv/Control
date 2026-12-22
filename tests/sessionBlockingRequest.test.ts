import { describe, expect, it } from 'vitest';
import type { ActiveSessionState } from '../src/desktop/types';
import { buildSessionBlockingRequest, sessionBlockingKey } from '../src/desktop/features/session/sessionBlocking';

const session = {
  id: 'session-1', phase: 'work', isChillMode: false, blockingStrategy: 'dynamic_hosts',
  blocklist: ['example.com'], blockedApps: ['Example'], phaseDurationSeconds: 1500,
  totalCycles: 3, currentCycle: 1, workDurationMins: 25, breakDurationMins: 5,
} as ActiveSessionState;

describe('declarative session blocking request', () => {
  it('sends an idle request when no session exists', () => {
    expect(buildSessionBlockingRequest(null, true)).toMatchObject({ active: false, phase: 'idle', globalBlockingEnabled: false, strategy: 'none' });
    expect(sessionBlockingKey(null, true)).toBe('none');
  });

  it('includes the remaining run time and restriction inputs', () => {
    expect(buildSessionBlockingRequest(session, true)).toMatchObject({
      active: true, sessionId: session.id, phase: 'work', blocklist: ['example.com'],
      blockedApps: ['Example'], durationMinutes: 85, websiteRestrictionMode: 'blocklist',
    });
    expect(buildSessionBlockingRequest(session, false).globalBlockingEnabled).toBe(false);
  });

  it('caps duration and keys only policy-relevant changes', () => {
    expect(buildSessionBlockingRequest({ ...session, phaseDurationSeconds: 999999 }, true).durationMinutes).toBe(1440);
    expect(sessionBlockingKey({ ...session, accumulatedWorkSeconds: 120 }, true)).toBe(sessionBlockingKey(session, true));
    expect(sessionBlockingKey({ ...session, phase: 'short_break' }, true)).not.toBe(sessionBlockingKey(session, true));
  });
});
