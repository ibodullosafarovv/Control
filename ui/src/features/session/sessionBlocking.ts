import type { ActiveSessionState, SessionBlockingRequest } from '../../types';

/** Only policy-relevant fields trigger a renderer reconciliation. */
export function sessionBlockingKey(session: ActiveSessionState | null, blockingEnabled: boolean): string {
  return session ? JSON.stringify({
    id: session.id,
    phase: session.phase,
    chill: !!session.isChillMode,
    override: session.blockingOverride ?? null,
    breakLocked: session.allowBreakWebsites === false,
    strategy: session.blockingStrategy,
    blocklist: session.blocklist,
    apps: session.blockedApps || [],
    allowlist: session.allowlist || [],
    allowedApps: session.allowedApps || [],
    websiteRestrictionMode: session.websiteRestrictionMode || 'blocklist',
    appRestrictionMode: session.appRestrictionMode || 'blocklist',
    global: blockingEnabled,
  }) : 'none';
}

export function buildSessionBlockingRequest(
  session: ActiveSessionState | null,
  blockingEnabled: boolean,
): SessionBlockingRequest {
  return session ? {
    active: true,
    sessionId: session.id,
    globalBlockingEnabled: blockingEnabled,
    blockingOverride: session.blockingOverride,
    isChillMode: !!session.isChillMode,
    phase: session.phase,
    allowBreakWebsites: session.allowBreakWebsites,
    blocklist: session.blocklist,
    blockedApps: session.blockedApps || [],
    allowlist: session.allowlist || [],
    allowedApps: session.allowedApps || [],
    websiteRestrictionMode: session.websiteRestrictionMode || 'blocklist',
    appRestrictionMode: session.appRestrictionMode || 'blocklist',
    strategy: session.blockingStrategy,
    durationMinutes: Math.max(1, Math.min(1440,
      Math.ceil((session.phaseDurationSeconds || 0) / 60) +
      Math.max(0, (session.totalCycles || 1) - (session.currentCycle || 1)) *
      ((session.workDurationMins || 1) + (session.breakDurationMins || 0)),
    )),
  } : {
    active: false,
    globalBlockingEnabled: false,
    isChillMode: true,
    phase: 'idle',
    blocklist: [],
    blockedApps: [],
    allowlist: [],
    allowedApps: [],
    websiteRestrictionMode: 'blocklist',
    appRestrictionMode: 'blocklist',
    strategy: 'none',
  };
}
