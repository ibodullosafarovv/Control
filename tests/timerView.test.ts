import { describe, expect, it } from 'vitest';
import type { ActiveSessionState } from '../src/desktop/types';
import { cycleDashes, shareAt, shareLeft } from '../src/desktop/services/timerView';

describe('what the timer shows', () => {
  it('empties from full to nothing and never leaves that range', () => {
    expect(shareLeft(600, 600)).toBe(1);
    expect(shareLeft(300, 600)).toBe(.5);
    expect(shareLeft(0, 600)).toBe(0);
    expect(shareLeft(-5, 600)).toBe(0);
    expect(shareLeft(700, 600)).toBe(1);
    expect(shareLeft(10, 0)).toBe(0);
  });

  it('draws one dash for each cycle', () => {
    expect(cycleDashes(1, 3, false)).toEqual(['now', 'next', 'next']);
    expect(cycleDashes(2, 3, false)).toEqual(['done', 'now', 'next']);
    expect(cycleDashes(1, 3, true)[0]).toBe('done');
  });

  it('stands still while the session is paused', () => {
    const session = { phaseStartTime: 0, phaseDurationSeconds: 100, totalPauseSecondsThisPhase: 10, isPaused: false, pauseStartedAt: null } as ActiveSessionState;
    expect(shareAt(session, 60_000)).toBe(.5);
    expect(shareAt({ ...session, isPaused: true, pauseStartedAt: 60_000 }, 90_000)).toBe(.5);
  });
});
