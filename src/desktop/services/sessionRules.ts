import type { ActiveSessionState, FocusStrictness, StudyMode } from '../types';
import { IS_WINDOWS } from './platform';

export const DEFAULT_STRICTNESS: FocusStrictness = 'guarded';

/** What a task or Planner item without a mode runs under: a timer that blocks nothing. */
export const NO_MODE: StudyMode = {
  id: '', name: 'No mode', icon: 'Timer', color: '#64748b', order: 0, createdAt: '',
  blockingStrategy: 'none', blocklist: [], blockedApps: [], allowlist: [], allowedApps: [],
};

/** The first of these ids that names a mode. An id that no longer exists uses the default mode, never "No mode". */
export function modeFor(ids: Array<string | undefined>, modes: readonly StudyMode[], fallback: StudyMode): StudyMode {
  for (const id of ids) {
    const mode = id && modes.find(item => item.id === id);
    if (mode) return mode;
  }
  return ids.some(Boolean) ? fallback : NO_MODE;
}

export function hasBlockingRules(mode: StudyMode): boolean {
  return mode.blockingStrategy !== 'none' && (mode.blocklist.length > 0 || !!mode.blockedApps?.length ||
    (!IS_WINDOWS && mode.websiteRestrictionMode === 'allowlist' && !!mode.allowlist?.length) || mode.appRestrictionMode === 'allowlist');
}

interface StartRules {
  strictness?: FocusStrictness;
  /** Whether blocking has to work before the session may start. */
  blockingRequired: boolean;
  blockingOverride?: boolean;
  allowBreakWebsites: boolean;
}

/**
 * One strictness setting for every session. It always decides how a session can
 * be ended; it only demands blocking when there is something to block.
 */
export function startRules({ mode, setting = DEFAULT_STRICTNESS, automatic, blockingEnabled, blockingOverride, mustBlock }: {
  mode: StudyMode;
  setting?: FocusStrictness;
  /** Started by the Planner on its own: nobody agreed at that moment, so it can always be ended after the short wait. */
  automatic?: boolean;
  blockingEnabled: boolean;
  blockingOverride?: boolean;
  /** Focus offers blocking itself, so it refuses to start without it. */
  mustBlock?: boolean;
}): StartRules {
  const strictness = automatic && setting !== 'open' ? undefined : setting;
  const canBlock = blockingEnabled && blockingOverride !== false && hasBlockingRules(mode);
  const blockingRequired = !!strictness && strictness !== 'open' && mode !== NO_MODE && (canBlock || !!mustBlock);
  return {
    strictness,
    blockingRequired,
    blockingOverride: mode === NO_MODE ? false : blockingRequired ? true : blockingOverride,
    allowBreakWebsites: strictness === 'strict' || strictness === 'locked' ? false : mode.allowBreakWebsites !== false,
  };
}

/** Blocking can't be switched off during a session that requires it. */
export function blockingLocked(session: ActiveSessionState | null): boolean {
  return !!session?.strictness && session.strictness !== 'open' && session.blockingOverride === true;
}
