import { language, tr } from '../language';
import type { StudyMode } from '../types';
import { IS_WINDOWS } from './platform';

/** The two lists a mode works with now. The lists it does not use stay saved. */
export function modeLists(mode: StudyMode, windows: boolean) {
  // Windows cannot limit browsing to a few websites, only block some.
  const sitesAllowed = !windows && mode.websiteRestrictionMode === 'allowlist';
  const appsAllowed = mode.appRestrictionMode === 'allowlist';
  return {
    sitesAllowed, appsAllowed,
    sites: (sitesAllowed ? mode.allowlist : mode.blocklist) ?? [],
    apps: (appsAllowed ? mode.allowedApps : mode.blockedApps) ?? [],
  };
}

/** Whether a change turns on "allow only", which closes everything that is not listed. */
export function startsAllowing(mode: StudyMode, patch: Partial<StudyMode>): boolean {
  return (['websiteRestrictionMode', 'appRestrictionMode'] as const).some(field => patch[field] === 'allowlist' && mode[field] !== 'allowlist');
}

/** "11 blocked", for a row. */
export function modeSummary(mode: StudyMode): string {
  const { sites, apps, sitesAllowed, appsAllowed } = modeLists(mode, IS_WINDOWS);
  const part = (allowed: boolean, count: number) => count === 0 ? '' : language === 'ru' ? `${allowed ? 'разрешено' : 'запрещено'}: ${count}` : `${count} ${allowed ? 'allowed' : 'blocked'}`;
  const parts = sitesAllowed === appsAllowed ? [part(sitesAllowed, sites.length + apps.length)] : [part(sitesAllowed, sites.length), part(appsAllowed, apps.length)];
  return parts.filter(Boolean).join(' · ') || tr("Blocks nothing");
}
