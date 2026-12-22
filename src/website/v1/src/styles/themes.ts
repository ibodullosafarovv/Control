import type { ThemeId } from '../types';

export interface ThemeColors {
  id: ThemeId;
  name: string;
  isDark: boolean;
  bgPrimary: string;
  bgSecondary: string;
  bgCard: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentHover: string;
  accentText: string;
  success: string;
  warning: string;
  danger: string;
}

export const THEMES: Record<ThemeId, ThemeColors> = {
  light: {
    id: 'light',
    name: 'Light',
    isDark: false,
    bgPrimary: '#f8fafc',
    bgSecondary: '#f1f5f9',
    bgCard: '#ffffff',
    border: 'rgba(15, 23, 42, 0.08)',
    textPrimary: '#090d16',
    textSecondary: '#475569',
    textMuted: '#64748b',
    accent: '#2563eb',
    accentHover: '#1d4ed8',
    accentText: '#ffffff',
    success: '#059669',
    warning: '#d97706',
    danger: '#e11d48',
  },
  dark: {
    id: 'dark',
    name: 'Dark',
    isDark: true,
    bgPrimary: '#08090e',
    bgSecondary: '#0f1118',
    bgCard: '#151824',
    border: 'rgba(255, 255, 255, 0.08)',
    textPrimary: '#f8fafc',
    textSecondary: '#94a3b8',
    textMuted: '#94a3b8',
    accent: '#38bdf8',
    accentHover: '#0ea5e9',
    accentText: '#08090e',
    success: '#34d399',
    warning: '#fbbf24',
    danger: '#f43f5e',
  },
};
