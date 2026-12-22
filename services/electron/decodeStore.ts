import { bounded, isRecord } from './validation';
import { controlAppData } from './ipcModels';
import { ControlAppData } from '../../ui/src/types';
import { INITIAL_APP_DATA } from '../../ui/src/services/defaultData';
import { migrateLegacyFieldNames } from '../../ui/src/services/legacyFields';
import { normalizeThemeId } from '../../ui/src/services/themeId';

export function decodeStore(raw: unknown): ControlAppData | null {
  if (!isRecord(raw) || !bounded(raw)) return null;
  migrateLegacyFieldNames(raw);
  delete raw.exams;
  const settings = raw.settings ?? {};
  if (!isRecord(settings)) return null;
  const defaults = INITIAL_APP_DATA.settings;
  function migrateRestrictions(value: unknown): unknown {
    if (!isRecord(value)) return value;
    return { blockedApps: [], allowlist: [], allowedApps: [], ...value };
  }
  const data = {
    ...INITIAL_APP_DATA, ...raw,
    settings: { ...defaults, ...settings,
      theme: normalizeThemeId(settings.theme),
      googleCalendar: isRecord(settings.googleCalendar)
        ? { ...defaults.googleCalendar, ...settings.googleCalendar } : settings.googleCalendar ?? defaults.googleCalendar,
      obsidian: isRecord(settings.obsidian)
        ? { ...defaults.obsidian, ...settings.obsidian } : settings.obsidian ?? defaults.obsidian,
    },
    modes: Array.isArray(raw.modes) ? raw.modes.map(migrateRestrictions) : raw.modes ?? INITIAL_APP_DATA.modes,
    activeSession: migrateRestrictions(raw.activeSession ?? null),
  };
  // Legacy builds stored OAuth secrets in renderer settings. Credentials are
  // owned by the main-process credential store now.
  if (isRecord(data.settings.googleCalendar)) delete data.settings.googleCalendar.clientSecret;
  return controlAppData(data) ? data : null;
}

