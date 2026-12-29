import {
  ActiveSessionState,
  BlockerStatus,
  AppBlockerStatus,
  SessionBlockingRequest,
  SessionBlockingResult,
  UserSettings,
} from '../../src/desktop/types';
import { blocker, appBlocker, baseDomainList, normalizeDomainList } from './blocker';
import { IS_MAC } from './platform';

export interface DesiredSessionBlocking {
  /** false means enforce nothing (tear down both layers). */
  active: boolean;
  strategy: SessionBlockingRequest['strategy'];
  domains: string[];
  apps: string[];
  appRestrictionMode: 'blocklist' | 'allowlist';
  allowedApps: string[];
  websiteRestrictionMode: 'blocklist' | 'allowlist';
  allowedDomains: string[];
  durationMinutes?: number;
  key: string;
}

const INACTIVE: DesiredSessionBlocking = {
  active: false,
  strategy: 'none',
  domains: [],
  apps: [],
  appRestrictionMode: 'blocklist',
  allowedApps: [],
  websiteRestrictionMode: 'blocklist',
  allowedDomains: [],
  key: 'inactive',
};

function cleanList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
}

/**
 * The one policy decision for session blocking. The renderer only describes
 * the session; this function decides whether the shield is armed right now.
 */
export function resolveSessionBlocking(
  request: SessionBlockingRequest | null | undefined
): DesiredSessionBlocking {
  if (!request || !request.active) return INACTIVE;
  if (request.globalBlockingEnabled === false) return INACTIVE;
  if (request.isChillMode) return INACTIVE;
  if (request.blockingOverride === false) return INACTIVE;
  if (request.strategy === 'none') return INACTIVE;

  const domains = baseDomainList(request.blocklist);
  const apps = cleanList(request.blockedApps);
  const allowedApps = cleanList(request.allowedApps);
  const allowedDomains = normalizeDomainList(request.allowlist ?? []);
  const websiteRestrictionMode = request.websiteRestrictionMode === 'allowlist' ? 'allowlist' : 'blocklist';
  const appRestrictionMode = request.appRestrictionMode === 'allowlist' ? 'allowlist' : 'blocklist';
  if (domains.length === 0 && apps.length === 0 && appRestrictionMode !== 'allowlist' &&
      !(IS_MAC && websiteRestrictionMode === 'allowlist' && allowedDomains.length > 0)) return INACTIVE;

  const keepThroughBreak = request.allowBreakWebsites === false;
  const phaseAllows = request.phase === 'work' || request.phase === 'chill' || keepThroughBreak;
  if (!phaseAllows) return INACTIVE;

  const strategy = request.strategy;
  return {
    active: true,
    strategy,
    domains,
    apps,
    appRestrictionMode,
    allowedApps,
    websiteRestrictionMode,
    allowedDomains,
    durationMinutes: request.durationMinutes,
    key: JSON.stringify({ strategy, domains, apps, appRestrictionMode, allowedApps, websiteRestrictionMode, allowedDomains, durationMinutes: request.durationMinutes ?? null }),
  };
}

function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const left = new Set(a.map((item) => item.toLowerCase()));
  for (const item of b) {
    if (!left.has(item.toLowerCase())) return false;
  }
  return true;
}

function phaseRemainingSeconds(session: ActiveSessionState): number {
  if (!Number.isFinite(session.phaseStartTime) || session.phaseStartTime <= 0) {
    return Math.max(0, session.phaseDurationSeconds || 0);
  }
  const effectiveNow =
    session.isPaused && session.pauseStartedAt ? session.pauseStartedAt : Date.now();
  const elapsed =
    (effectiveNow -
      session.phaseStartTime -
      (session.totalPauseSecondsThisPhase || 0) * 1000) /
    1000;
  return Math.max(0, (session.phaseDurationSeconds || 0) - Math.max(0, elapsed));
}

/** True when the persisted phase already elapsed while the app was closed. */
export function isSessionExpired(session: ActiveSessionState | null | undefined): boolean {
  if (!session) return true;
  if (!Number.isFinite(session.phaseStartTime) || session.phaseStartTime <= 0) return false;
  return phaseRemainingSeconds(session) <= 0;
}

/** Conservative SelfControl duration: remaining phase + remaining cycles. */
export function remainingSessionMinutes(session: ActiveSessionState): number {
  const work = Math.max(1, session.workDurationMins || 1);
  const rest = Math.max(0, session.breakDurationMins || 0);
  const cyclesLeft = Math.max(0, (session.totalCycles || 1) - (session.currentCycle || 1));
  const minutes = Math.ceil(phaseRemainingSeconds(session) / 60) + cyclesLeft * (work + rest) + (rest || 0);
  return Math.max(1, Math.min(24 * 60, minutes));
}

export function sessionRequestFromState(
  session: ActiveSessionState,
  settings: UserSettings
): SessionBlockingRequest {
  return {
    active: true,
    sessionId: session.id,
    globalBlockingEnabled: settings.blockingEnabled !== false,
    blockingOverride: session.blockingOverride,
    isChillMode: !!session.isChillMode,
    phase: session.phase,
    allowBreakWebsites: session.allowBreakWebsites,
    blocklist: Array.isArray(session.blocklist) ? session.blocklist : [],
    blockedApps: Array.isArray(session.blockedApps) ? session.blockedApps : [],
    allowlist: Array.isArray(session.allowlist) ? session.allowlist : [],
    allowedApps: Array.isArray(session.allowedApps) ? session.allowedApps : [],
    websiteRestrictionMode: session.websiteRestrictionMode,
    appRestrictionMode: session.appRestrictionMode,
    strategy: session.blockingStrategy || 'dynamic_hosts',
    durationMinutes: remainingSessionMinutes(session),
  };
}

/**
 * Pure check: does the installed web-blocking state match this session?
 * SelfControl requests fall back to hosts when SelfControl.app is absent
 * (blocker.startBlocking does the same), so accept that fallback here rather
 * than re-enqueuing the same session on every sync.
 */
export function webStateSatisfied(
  desired: DesiredSessionBlocking,
  status: BlockerStatus
): boolean {
  const expected =
    desired.active && desired.strategy !== 'none' && desired.domains.length > 0;
  if (!expected) return !status.isActive;
  if (!status.isActive) return false;

  const hostsMatch =
    status.strategy === 'dynamic_hosts' &&
    sameSet(status.blockedDomains, desired.domains);
  if (desired.strategy === 'selfcontrol') {
    return (
      status.strategy === 'selfcontrol' ||
      (!status.selfControlAvailable && hostsMatch)
    );
  }
  return hostsMatch;
}

/** The websites Safari may show; the app layer enforces them on macOS. */
function permittedWebsites(desired: DesiredSessionBlocking): string[] {
  return IS_MAC && desired.active && desired.websiteRestrictionMode === 'allowlist' ? desired.allowedDomains : [];
}

function needsAppLayer(desired: DesiredSessionBlocking): boolean {
  return desired.active && (desired.apps.length > 0 || desired.appRestrictionMode === 'allowlist' ||
    permittedWebsites(desired).length > 0);
}

/** Pure check for the app layer. */
export function appStateSatisfied(
  desired: DesiredSessionBlocking,
  status: AppBlockerStatus
): boolean {
  const expected = needsAppLayer(desired);
  if (desired.appRestrictionMode === 'allowlist') {
    return expected
      ? status.isActive &&
        status.restrictionMode === 'allowlist' &&
        sameSet(status.allowedApps || [], [...desired.allowedApps, 'control']) &&
        sameSet(status.allowedSafariDomains || [], permittedWebsites(desired))
      : !status.isActive;
  }
  return expected
    ? status.isActive && status.restrictionMode !== 'allowlist' && sameSet(status.blockedApps, desired.apps) &&
      sameSet(status.allowedSafariDomains || [], permittedWebsites(desired))
    : !status.isActive;
}

function emptyResult(
  blockerStatus: BlockerStatus,
  appStatus: AppBlockerStatus
): SessionBlockingResult {
  return {
    success: true,
    active: blockerStatus.isActive || appStatus.isActive,
    changed: false,
    blocker: blockerStatus,
    appBlocker: appStatus,
  };
}

/** Owns the authoritative session-blocking state for the whole app process. */
export class SessionBlockingCoordinator {
  private pending: DesiredSessionBlocking | undefined = undefined;
  private processing = false;
  private waiters: Array<(result: SessionBlockingResult) => void> = [];
  private lastKey = '';
  private lastFailedKey = '';
  private lastFailedAt = 0;
  private lastFailure: SessionBlockingResult | null = null;
  private static readonly FAILURE_BACKOFF_MS = 10_000;
  private lastResult: SessionBlockingResult = emptyResult(
    blocker.getStatus(),
    appBlocker.getStatus()
  );

  getLastResult(): SessionBlockingResult {
    return {
      ...this.lastResult,
      blocker: blocker.getStatus(),
      appBlocker: appBlocker.getStatus(),
    };
  }

  /** Manual blocker UI changes invalidate the cached session decision. */
  invalidate(): void {
    this.lastKey = '';
    this.lastFailedKey = '';
    this.lastFailure = null;
  }

  async sync(request: SessionBlockingRequest): Promise<SessionBlockingResult> {
    const desired = resolveSessionBlocking(request);
    if (desired.key === this.lastKey && this.desiredSatisfied(desired)) {
      return this.getLastResult();
    }
    // A failed attempt (most commonly the user cancelling the macOS auth
    // dialog) must not be retried by the next render/remount: that would show
    // a second password prompt immediately. Let an explicit key change or a
    // later sync try again.
    if (
      desired.key === this.lastFailedKey &&
      Date.now() - this.lastFailedAt < SessionBlockingCoordinator.FAILURE_BACKOFF_MS &&
      this.lastFailure
    ) {
      const blockerStatus = blocker.getStatus();
      const appStatus = appBlocker.getStatus();
      return {
        ...this.lastFailure,
        changed: false,
        active: blockerStatus.isActive || appStatus.isActive,
        blocker: blockerStatus,
        appBlocker: appStatus,
      };
    }
    return this.enqueue(desired);
  }

  /** Emergency unblock / quit path. Always attempts a full teardown. */
  async stopAll(): Promise<SessionBlockingResult> {
    this.lastKey = '';
    return this.enqueue(INACTIVE);
  }

  /**
   * Reconcile the persisted session before the renderer loads. This is what
   * makes blocking survive a renderer crash/reload, not just a tab switch.
   */
  async reconcileAtStartup(session: ActiveSessionState | null, settings: UserSettings): Promise<SessionBlockingResult> {
    if (!session || isSessionExpired(session)) {
      return this.stopAll();
    }
    return this.sync(sessionRequestFromState(session, settings));
  }

  private desiredSatisfied(desired: DesiredSessionBlocking): boolean {
    return (
      webStateSatisfied(desired, blocker.getStatus()) &&
      appStateSatisfied(desired, appBlocker.getStatus())
    );
  }

  private enqueue(desired: DesiredSessionBlocking): Promise<SessionBlockingResult> {
    this.pending = desired;
    return new Promise<SessionBlockingResult>((resolve) => {
      this.waiters.push(resolve);
      if (!this.processing) void this.drain();
    });
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.pending !== undefined) {
        const target = this.pending;
        this.pending = undefined;
        const result = await this.apply(target);
        if (result.success) {
          this.lastKey = target.key;
          if (target.key === this.lastFailedKey) {
            this.lastFailedKey = '';
            this.lastFailure = null;
          }
        } else {
          this.lastKey = '';
          this.lastFailedKey = target.key;
          this.lastFailedAt = Date.now();
          this.lastFailure = result;
        }
        this.lastResult = result;

        if (this.pending === undefined) {
          const waiters = this.waiters.splice(0);
          for (const resolve of waiters) resolve(result);
        }
      }
    } finally {
      this.processing = false;
      if (this.pending !== undefined) void this.drain();
    }
  }

  private async apply(desired: DesiredSessionBlocking): Promise<SessionBlockingResult> {
    const enforceWeb = desired.active && desired.strategy !== 'none' && desired.domains.length > 0;
    const enforceApps = needsAppLayer(desired);

    const [webSettled, appSettled] = await Promise.allSettled([
      enforceWeb
        ? blocker.startBlocking(desired.domains, desired.strategy, {
            durationMinutes: desired.durationMinutes,
          })
        : blocker.stopBlocking(),
      enforceApps
        ? desired.appRestrictionMode === 'allowlist'
          ? appBlocker.startAllowBlocking(desired.allowedApps, permittedWebsites(desired))
          : appBlocker.startBlocking(desired.apps, permittedWebsites(desired))
        : appBlocker.stopBlocking(),
    ]);

    const webResult =
      webSettled.status === 'fulfilled'
        ? webSettled.value
        : { success: false, error: String(webSettled.reason) };
    const appResult =
      appSettled.status === 'fulfilled'
        ? appSettled.value
        : { success: false, error: String(appSettled.reason) };

    const blockerStatus = blocker.getStatus();
    const appStatus = appBlocker.getStatus();
    const errors = [webResult.error, appResult.error].filter(Boolean) as string[];
    return {
      success: webResult.success && appResult.success,
      active: blockerStatus.isActive || appStatus.isActive,
      changed: true,
      error: errors.length > 0 ? errors.join(' ') : undefined,
      blocker: blockerStatus,
      appBlocker: appStatus,
    };
  }
}

export const sessionBlocking = new SessionBlockingCoordinator();
