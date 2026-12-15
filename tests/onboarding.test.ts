import { describe, expect, it } from 'vitest';
import { INITIAL_APP_DATA, INITIAL_SETTINGS } from '../src/services/defaultData';
import { normalizeData } from '../src/services/storage';

describe('Desktop profile defaults', () => {
  it('opens a fresh profile with the same settings as skipping the old introduction', () => {
    const { settings } = normalizeData(INITIAL_APP_DATA);
    expect(settings.setupCompleted).toBe(true);
    expect(settings.quickFocusBlocking).toBe(false);
  });

  it('starts fresh profiles in light mode while keeping a saved dark theme', () => {
    expect(normalizeData(structuredClone(INITIAL_APP_DATA)).settings.theme).toBe('light');
    const existing = { ...structuredClone(INITIAL_APP_DATA), settings: { ...INITIAL_SETTINGS, theme: 'dark' as const, setupCompleted: true } };
    expect(normalizeData(existing).settings.theme).toBe('dark');
  });

  it.each([true, false])('preserves the explicit quick-focus blocking setting %s', quickFocusBlocking => {
    const settings = { ...INITIAL_SETTINGS, quickFocusBlocking };
    expect(normalizeData({ ...INITIAL_APP_DATA, settings }).settings).toEqual({ ...settings, setupCompleted: true });
  });

  it('keeps quick-focus settings for completed and migrated legacy profiles', () => {
    const completed = { ...INITIAL_SETTINGS, setupCompleted: true };
    const legacy = normalizeData({
      ...INITIAL_APP_DATA,
      settings: { ...INITIAL_SETTINGS, userName: 'Morgan' },
    }).settings;

    expect(legacy.setupCompleted).toBe(true);
    expect(normalizeData({ ...INITIAL_APP_DATA, settings: completed }).settings).toEqual(completed);
    expect(legacy.quickFocusBlocking).toBeUndefined();
  });
});

describe('starter modes', () => {
  it('provides editable focus examples', () => {
    const modes = structuredClone(INITIAL_APP_DATA.modes);
    expect(modes.map(mode => mode.name)).toEqual(['Default', 'Study', 'Deep Work']);
    expect(modes[0].id).toBe(INITIAL_SETTINGS.defaultModeId);
    expect(modes[1].blocklist).not.toContain('discord.com');
    expect(modes[2].blocklist).toContain('discord.com');
  });

  it('preserves modes from an existing installation', () => {
    const existing = { ...structuredClone(INITIAL_APP_DATA), modes: [{ ...INITIAL_APP_DATA.modes[0], name: 'My mode' }] };
    expect(normalizeData(existing).modes.map(mode => mode.name)).toEqual(['My mode']);
  });
});
