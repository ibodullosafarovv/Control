import { describe, expect, it } from 'vitest';
import { completeOnboardingSettings } from '../src/features/onboarding/completion';
import { INITIAL_APP_DATA, INITIAL_SETTINGS } from '../src/services/defaultData';
import { normalizeData } from '../src/services/storage';

describe('Electron onboarding completion', () => {
  it('keeps setup pending for a fresh profile until completion', () => {
    const { settings } = normalizeData(INITIAL_APP_DATA);
    expect(settings.setupCompleted).toBe(false);
    expect(completeOnboardingSettings(settings, false)).toEqual({
      ...settings,
      setupCompleted: true,
      quickFocusBlocking: false,
    });
  });

  it('starts fresh profiles in light mode while keeping a saved dark theme', () => {
    expect(normalizeData(structuredClone(INITIAL_APP_DATA)).settings.theme).toBe('light');
    const existing = { ...structuredClone(INITIAL_APP_DATA), settings: { ...INITIAL_SETTINGS, theme: 'dark' as const, setupCompleted: true } };
    expect(normalizeData(existing).settings.theme).toBe('dark');
  });

  it('enables quick-focus blocking only when selected and globally allowed', () => {
    expect(completeOnboardingSettings(INITIAL_SETTINGS, true).quickFocusBlocking).toBe(true);
    const disabled = { ...INITIAL_SETTINGS, blockingEnabled: false };
    expect(completeOnboardingSettings(disabled, true).quickFocusBlocking).toBe(false);
  });

  it('preserves explicit settings in an incomplete profile', () => {
    const settings = { ...INITIAL_SETTINGS, theme: 'light' as const, quickFocusBlocking: true };
    expect(completeOnboardingSettings(settings, false)).toEqual({ ...settings, setupCompleted: true });
    expect(completeOnboardingSettings({ ...settings, quickFocusBlocking: false }, true).quickFocusBlocking).toBe(false);
  });

  it('keeps completed and migrated legacy profiles untouched when replayed', () => {
    const completed = { ...INITIAL_SETTINGS, setupCompleted: true };
    const legacy = normalizeData({
      ...INITIAL_APP_DATA,
      settings: { ...INITIAL_SETTINGS, userName: 'Morgan' },
    }).settings;

    expect(legacy.setupCompleted).toBe(true);
    expect(completeOnboardingSettings(completed, true)).toBe(completed);
    expect(completeOnboardingSettings(legacy, false)).toBe(legacy);
  });
});

describe('starter modes', () => {
  it('provides editable focus examples and a non-blocking break', () => {
    const modes = structuredClone(INITIAL_APP_DATA.modes);
    expect(modes.map(mode => mode.name)).toEqual(['Default', 'Study', 'Deep Work', 'Break']);
    expect(modes[0].id).toBe(INITIAL_SETTINGS.defaultModeId);
    expect(modes[1].blocklist).not.toContain('discord.com');
    expect(modes[2].blocklist).toContain('discord.com');
    expect(modes[3]).toMatchObject({ isChillMode: true, countTowardStats: false, blockingStrategy: 'none', blocklist: [], blockedApps: [] });
  });

  it('preserves modes from an existing installation', () => {
    const existing = { ...structuredClone(INITIAL_APP_DATA), modes: [{ ...INITIAL_APP_DATA.modes[0], name: 'My mode' }] };
    expect(normalizeData(existing).modes.map(mode => mode.name)).toEqual(['My mode']);
  });
});
