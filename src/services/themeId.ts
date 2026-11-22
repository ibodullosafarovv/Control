import type { ThemeId } from '../types';

/** Keep the light or dark appearance when migrating a saved palette. */
export function normalizeThemeId(value: unknown): ThemeId {
  switch (value) {
    case 'light':
    case 'moder':
    case 'soft_paper':
    case 'lavender':
    case 'matcha':
    case 'paper':
      return 'light';
    default:
      return 'dark';
  }
}
