import type { ThemeId } from '../types';

const LEGACY_LIGHT_THEMES = new Set(['moder', 'soft_paper', 'lavender', 'matcha', 'paper']);

/** Keep the light or dark appearance of saved settings and older backups. */
export function normalizeThemeId(value: unknown): ThemeId {
  return typeof value === 'string' && (value === 'light' || LEGACY_LIGHT_THEMES.has(value)) ? 'light' : 'dark';
}
