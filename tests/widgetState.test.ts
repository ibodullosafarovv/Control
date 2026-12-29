import { describe, expect, it, vi } from 'vitest';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import type { ActiveSessionState, ControlAppData } from '../src/desktop/types';
import { buildWidgetState } from '../services/electron/widgetBridge';

const session = (extra: Partial<ActiveSessionState> = {}) => ({
  modeName: 'Deep', phase: 'work', phaseStartTime: Date.parse('2026-12-01T09:00:00Z'), phaseDurationSeconds: 1500,
  totalPauseSecondsThisPhase: 0, isPaused: false, currentCycle: 1, totalCycles: 2, ...extra,
}) as ActiveSessionState;
const at = (time: string, activeSession: ActiveSessionState) => {
  vi.useFakeTimers({ now: Date.parse(time) });
  try { return buildWidgetState({ ...INITIAL_APP_DATA, activeSession } as ControlAppData).session; } finally { vi.useRealTimers(); }
};

describe('the widget file', () => {
  it('does not change from one second to the next while a session runs', () => {
    const first = at('2026-12-01T09:05:00Z', session());
    expect(at('2026-12-01T09:05:01Z', session())).toEqual(first);
    expect(first.endsAt).toBe(Date.parse('2026-12-01T09:25:00Z'));
  });

  it('holds the time left while a session is paused', () => {
    expect(at('2026-12-01T09:20:00Z', session({ isPaused: true, pauseStartedAt: Date.parse('2026-12-01T09:05:00Z') })))
      .toMatchObject({ endsAt: null, remainingSeconds: 1200 });
  });
});
