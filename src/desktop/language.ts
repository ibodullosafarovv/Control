import russian from './ru';

export type Language = 'en' | 'ru';
const preference = 'control.language';

function readLanguage(): Language {
  try {
    return window.localStorage.getItem(preference) === 'ru' ? 'ru' : 'en';
  } catch {
    return 'en';
  }
}

export let language = readLanguage();
export const getLanguage = () => language;
export const locale = () => language === 'ru' ? 'ru-RU' : 'en-US';

export function tr(message: keyof typeof russian): string {
  return language === 'ru' ? russian[message] : message;
}

const listeners = new Set<() => void>();

function applyLanguage(next: Language) {
  language = next;
  document.documentElement.lang = next;
  listeners.forEach(notify => notify());
}

export function setLanguage(next: Language) {
  try {
    window.localStorage.setItem(preference, next);
  } catch {
    // The current window can still switch when storage is unavailable.
  }
  applyLanguage(next);
}

function syncLanguage(event: StorageEvent) {
  if (event.key === preference || event.key === null) applyLanguage(readLanguage());
}

export function subscribeLanguage(notify: () => void) {
  listeners.add(notify);
  window.addEventListener('storage', syncLanguage);
  return () => {
    listeners.delete(notify);
    if (!listeners.size) window.removeEventListener('storage', syncLanguage);
  };
}

// Match both fields so renamed presets and custom modes retain their own names.
export function modeLabel(mode: { id: string; name: string }): string {
  if (language === 'ru') {
    if (mode.id === 'mode-default' && mode.name === 'Default') return 'Основной';
    if (mode.id === 'mode-study' && mode.name === 'Study') return 'Учёба';
    if (mode.id === 'mode-deep-work' && mode.name === 'Deep Work') return 'Глубокая работа';
    if (!mode.id && mode.name === 'No mode') return tr('No mode');
  }
  return mode.name;
}
