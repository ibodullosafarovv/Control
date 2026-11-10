import { describe, expect, it } from 'vitest';
import {
  hasBlockingRules,
  shouldOfferHelperInstall,
} from '../electron/blockingHelperSetup';
import type { ControlAppData, StudyMode } from '../src/types';

function dataWith(overrides: Partial<ControlAppData>): ControlAppData {
  return {
    modes: [],
    activeSession: null,
    ...overrides,
  } as ControlAppData;
}

function modeWith(overrides: Partial<StudyMode>): StudyMode {
  return {
    id: 'mode-1',
    name: 'Deep Work',
    blocklist: [],
    blockedApps: [],
    allowlist: [],
    blockingStrategy: 'dynamic_hosts',
    order: 0,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

const eligible = {
  helperInstalled: false,
  promptState: {},
  blockingEnabled: true,
  hasRules: true,
  setupCompleted: true,
  isPackaged: true,
};

describe('hasBlockingRules', () => {
  it('detects configured web and app rules in modes', () => {
    expect(hasBlockingRules(dataWith({ modes: [modeWith({ blocklist: ['youtube.com'] })] }))).toBe(
      true
    );
    expect(hasBlockingRules(dataWith({ modes: [modeWith({ blockedApps: ['Discord'] })] }))).toBe(
      true
    );
  });

  it('detects active-session rules and ignores empty modes', () => {
    expect(
      hasBlockingRules(
        dataWith({
          modes: [modeWith({})],
          activeSession: {
            blocklist: ['x.com'],
            blockedApps: [],
          } as unknown as ControlAppData['activeSession'],
        })
      )
    ).toBe(true);
    expect(hasBlockingRules(dataWith({ modes: [modeWith({})] }))).toBe(false);
  });
});

describe('shouldOfferHelperInstall', () => {
  it('offers exactly once when helper setup would matter', () => {
    expect(shouldOfferHelperInstall(eligible)).toBe(true);
    expect(
      shouldOfferHelperInstall({
        ...eligible,
        promptState: { offeredAt: new Date().toISOString(), outcome: 'declined' },
      })
    ).toBe(false);
  });

  it('never offers when the helper is already installed or the app is not packaged', () => {
    expect(shouldOfferHelperInstall({ ...eligible, helperInstalled: true })).toBe(false);
    expect(shouldOfferHelperInstall({ ...eligible, isPackaged: false })).toBe(false);
  });

  it('skips when blocking is disabled, setup is incomplete, or nothing is configured', () => {
    expect(shouldOfferHelperInstall({ ...eligible, blockingEnabled: false })).toBe(false);
    expect(shouldOfferHelperInstall({ ...eligible, setupCompleted: false })).toBe(false);
    expect(shouldOfferHelperInstall({ ...eligible, hasRules: false })).toBe(false);
    expect(shouldOfferHelperInstall({ ...eligible, envDisabled: true })).toBe(false);
  });
});
