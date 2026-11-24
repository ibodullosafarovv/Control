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
