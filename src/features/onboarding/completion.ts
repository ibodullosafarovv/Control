import type { UserSettings } from '../../types';

export function completeOnboardingSettings(settings: UserSettings, blockingSelected: boolean): UserSettings {
  if (settings.setupCompleted !== false) return settings;

  return {
    ...settings,
    setupCompleted: true,
    quickFocusBlocking: settings.quickFocusBlocking ?? (settings.blockingEnabled && blockingSelected),
  };
}
