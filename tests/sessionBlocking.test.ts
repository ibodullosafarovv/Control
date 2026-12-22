import { describe, expect, it } from 'vitest';
import {
  appStateSatisfied,
  isSessionExpired,
  remainingSessionMinutes,
  resolveSessionBlocking,
  sessionRequestFromState,
  webStateSatisfied,
} from '../services/electron/sessionBlocking';
import type {
  ActiveSessionState,
  AppBlockerStatus,
  BlockerStatus,
  SessionBlockingRequest,
  UserSettings,
} from '../src/desktop/types';

function request(overrides: Partial<SessionBlockingRequest> = {}): SessionBlockingRequest {
  return {
    active: true,
    globalBlockingEnabled: true,
    isChillMode: false,
    phase: 'work',
    blocklist: ['youtube.com'],
    blockedApps: ['Discord'],
    strategy: 'dynamic_hosts',
    ...overrides,
  };
}

function session(overrides: Partial<ActiveSessionState> = {}): ActiveSessionState {
  return {
    id: 'session-1',
    modeId: 'mode-1',
    modeName: 'Deep Work',
    modeIcon: 'Shield',
    modeColor: '#38bdf8',
    isChillMode: false,
    workDurationMins: 25,
    breakDurationMins: 5,
    totalCycles: 2,
    currentCycle: 1,
    phase: 'work',
    phaseStartTime: Date.now(),
    phaseDurationSeconds: 25 * 60,
    accumulatedWorkSeconds: 0,
    completedCyclesCount: 0,
    isPaused: false,
    pauseStartedAt: null,
    totalPauseSecondsThisPhase: 0,
    totalPauseSecondsAllPhases: 0,
    taskIds: [],
    activeTaskId: null,
    completedTaskIds: [],
    blocklist: ['youtube.com'],
    blockedApps: ['Discord'],
    blockingStrategy: 'dynamic_hosts',
    countTowardStats: true,
    allowBreakWebsites: true,
    startedAt: new Date().toISOString(),
    ...overrides,
  };
}

const settings = {
  blockingEnabled: true,
} as UserSettings;

describe('resolveSessionBlocking', () => {
  it('arms work sessions with both layers', () => {
    const desired = resolveSessionBlocking(request());
    expect(desired.active).toBe(true);
    expect(desired.strategy).toBe('dynamic_hosts');
    expect(desired.domains).toEqual(['youtube.com']);
    expect(desired.apps).toEqual(['Discord']);
  });

  it('resolves an app allowlist independently from website block rules', () => {
    const desired = resolveSessionBlocking(
      request({
        blocklist: ['youtube.com'],
        blockedApps: [],
        appRestrictionMode: 'allowlist',
        allowedApps: ['Yandex Music'],
      })
    );
    expect(desired.active).toBe(true);
    expect(desired.domains).toEqual(['youtube.com']);
    expect(desired.appRestrictionMode).toBe('allowlist');
    expect(desired.allowedApps).toEqual(['Yandex Music']);
  });

  it('keeps an empty app allowlist armed so only Control is available', () => {
    const desired = resolveSessionBlocking(request({
      blocklist: [], blockedApps: [], appRestrictionMode: 'allowlist', allowedApps: [],
      websiteRestrictionMode: 'allowlist', allowlist: ['prac.fsat.io'],
    }));
    expect(desired.active).toBe(true);
    expect(appStateSatisfied(desired, appStatus())).toBe(false);
  });

  it('honors the global kill switch, chill mode, override false and strategy none', () => {
    expect(resolveSessionBlocking(request({ globalBlockingEnabled: false })).active).toBe(false);
    expect(resolveSessionBlocking(request({ isChillMode: true })).active).toBe(false);
    expect(resolveSessionBlocking(request({ blockingOverride: false })).active).toBe(false);
    expect(resolveSessionBlocking(request({ strategy: 'none' })).active).toBe(false);
  });

  it('tears down on default breaks but stays armed when breaks are locked', () => {
    expect(resolveSessionBlocking(request({ phase: 'short_break' })).active).toBe(false);
    expect(
      resolveSessionBlocking(
        request({ phase: 'short_break', allowBreakWebsites: false })
      ).active
    ).toBe(true);
    expect(resolveSessionBlocking(request({ phase: 'long_break' })).active).toBe(false);
  });

  it('does nothing when nothing is configured', () => {
    expect(
      resolveSessionBlocking(request({ blocklist: [], blockedApps: [] })).active
    ).toBe(false);
    expect(resolveSessionBlocking(null).active).toBe(false);
    expect(resolveSessionBlocking({ ...request(), active: false }).active).toBe(false);
  });
});

describe('persisted session reconciliation', () => {
  it('maps ActiveSessionState to the declarative request', () => {
    const req = sessionRequestFromState(session(), settings);
    expect(req.active).toBe(true);
    expect(req.sessionId).toBe('session-1');
    expect(req.globalBlockingEnabled).toBe(true);
    expect(req.phase).toBe('work');
    expect(req.durationMinutes).toBeGreaterThan(0);
  });

  it('detects an already-elapsed phase', () => {
    expect(
      isSessionExpired(
        session({ phaseStartTime: Date.now() - 30 * 60 * 1000, phaseDurationSeconds: 60 })
      )
    ).toBe(true);
    expect(isSessionExpired(session())).toBe(false);
  });

  it('keeps SelfControl durations within the CLI limit', () => {
    const minutes = remainingSessionMinutes(session({ totalCycles: 12 }));
    expect(minutes).toBeGreaterThanOrEqual(1);
    expect(minutes).toBeLessThanOrEqual(24 * 60);
  });
});

function webStatus(overrides: Partial<BlockerStatus> = {}): BlockerStatus {
  return {
    isActive: false,
    strategy: 'none',
    blockedCount: 0,
    blockedDomains: [],
    selfControlAvailable: true,
    hostsManageable: true,
    ...overrides,
  };
}

function appStatus(overrides: Partial<AppBlockerStatus> = {}): AppBlockerStatus {
  return {
    isActive: false,
    blockedApps: [],
    blockedCount: 0,
    ...overrides,
  };
}

describe('installed-state satisfaction (no redundant privileged work)', () => {
  it('accepts a hosts fallback for a SelfControl session only when SelfControl is absent', () => {
    const desired = resolveSessionBlocking(request({ strategy: 'selfcontrol' }));
    const hostsFallback = webStatus({
      isActive: true,
      strategy: 'dynamic_hosts',
      blockedDomains: ['youtube.com'],
      selfControlAvailable: false,
    });
    expect(webStateSatisfied(desired, hostsFallback)).toBe(true);

    expect(
      webStateSatisfied(
        desired,
        { ...hostsFallback, selfControlAvailable: true }
      )
    ).toBe(false);
  });

  it('requires the exact hosts domain set and an active layer', () => {
    const desired = resolveSessionBlocking(request());
    expect(
      webStateSatisfied(
        desired,
        webStatus({
          isActive: true,
          strategy: 'dynamic_hosts',
          blockedDomains: ['youtube.com'],
        })
      )
    ).toBe(true);
    expect(
      webStateSatisfied(
        desired,
        webStatus({
          isActive: true,
          strategy: 'dynamic_hosts',
          blockedDomains: ['youtube.com', 'reddit.com'],
        })
      )
    ).toBe(false);
    expect(
      webStateSatisfied(desired, webStatus({ strategy: 'dynamic_hosts' }))
    ).toBe(false);
  });

  it('treats an inactive session as satisfied only when both layers are off', () => {
    const desired = resolveSessionBlocking(null);
    expect(webStateSatisfied(desired, webStatus())).toBe(true);
    expect(appStateSatisfied(desired, appStatus())).toBe(true);
    expect(
      webStateSatisfied(desired, webStatus({ isActive: true, strategy: 'dynamic_hosts' }))
    ).toBe(false);
    expect(appStateSatisfied(desired, appStatus({ isActive: true }))).toBe(false);
  });

  it('canonicalizes apex and www duplicates to the same state as /etc/hosts', () => {
    const desired = resolveSessionBlocking(
      request({
        blocklist: [
          'https://YouTube.com/feed',
          'www.youtube.com',
          'news.ycombinator.com',
        ],
      })
    );
    expect(desired.domains).toEqual(['news.ycombinator.com', 'youtube.com']);
    expect(
      webStateSatisfied(
        desired,
        webStatus({
          isActive: true,
          strategy: 'dynamic_hosts',
          blockedDomains: ['news.ycombinator.com', 'youtube.com'],
        })
      )
    ).toBe(true);
  });

  it('matches app names case-insensitively and requires every configured app', () => {
    const desired = resolveSessionBlocking(request({ blockedApps: ['Discord', 'Steam'] }));
    expect(
      appStateSatisfied(desired, appStatus({ isActive: true, blockedApps: ['steam', 'discord'] }))
    ).toBe(true);
    expect(
      appStateSatisfied(desired, appStatus({ isActive: true, blockedApps: ['Discord'] }))
    ).toBe(false);
  });
});
