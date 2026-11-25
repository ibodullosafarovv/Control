import type { ThemeId } from '../types';

const THEME_IDS: readonly string[] = [
  'light', 'dark', 'moder', 'soft_paper', 'lavender', 'matcha', 'sunset', 'abyss', 'paper', 'serika', 'carbon', 'nord', 'emerald', 'dracula', 'mocha',
];

/** Preserve supported palettes when loading saved settings and backups. */
export function normalizeThemeId(value: unknown): ThemeId {
  return typeof value === 'string' && THEME_IDS.includes(value) ? value as ThemeId : 'dark';
}
