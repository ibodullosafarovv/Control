import {
  BlockingStrategy,
  BlockerStatus,
  AppBlockerStatus,
  BlockerHelperStatus,
  SessionBlockingRequest,
  SessionBlockingResult,
} from '../types';

class BlockerClient {
  private currentStatus: BlockerStatus = {
    isActive: false,
    strategy: 'dynamic_hosts',
    blockedCount: 0,
    blockedDomains: [],
    selfControlAvailable: true,
    hostsManageable: true,
    verified: false,
    helperInstalled: false,
    helperReady: false,
  };

  private currentAppStatus: AppBlockerStatus = {
    isActive: false,
    blockedApps: [],
    blockedCount: 0,
  };

  async syncSessionBlocking(request: SessionBlockingRequest): Promise<SessionBlockingResult> {
    if (window.controlAPI) {
      try {
        const result = await window.controlAPI.syncSessionBlocking(request);
        this.currentStatus = result.blocker;
        this.currentAppStatus = result.appBlocker;
        return result;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          success: false,
          active: false,
          changed: false,
          error: msg,
          blocker: this.currentStatus,
          appBlocker: this.currentAppStatus,
        };
      }
    }

    // Browser fallback: mirror the policy decision without privileged I/O.
    const active =
      request.active &&
      request.globalBlockingEnabled !== false &&
      !request.isChillMode &&
      request.blockingOverride !== false &&
      request.strategy !== 'none' &&
      (request.phase === 'work' || request.phase === 'chill' || request.allowBreakWebsites === false) &&
      (request.blocklist.length > 0 || request.blockedApps.length > 0);
    this.currentStatus = {
      ...this.currentStatus,
      isActive: active && request.blocklist.length > 0,
      strategy: request.strategy,
      blockedCount: active ? request.blocklist.length : 0,
      blockedDomains: active ? request.blocklist : [],
    };
    this.currentAppStatus = {
      ...this.currentAppStatus,
      isActive: active && request.blockedApps.length > 0,
      blockedApps: active ? request.blockedApps : [],
      blockedCount: active ? request.blockedApps.length : 0,
    };
    return {
      success: true,
      active,
      changed: true,
      blocker: this.currentStatus,
      appBlocker: this.currentAppStatus,
    };
  }

  async stopSessionBlocking(): Promise<SessionBlockingResult> {
    if (window.controlAPI) {
      try {
        const result = await window.controlAPI.stopSessionBlocking();
        this.currentStatus = result.blocker;
        this.currentAppStatus = result.appBlocker;
        return result;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          success: false,
          active: false,
          changed: false,
          error: msg,
          blocker: this.currentStatus,
          appBlocker: this.currentAppStatus,
        };
      }
    }
    return this.syncSessionBlocking({
      active: false,
      globalBlockingEnabled: false,
      isChillMode: true,
      phase: 'idle',
      blocklist: [],
      blockedApps: [],
      strategy: 'none',
    });
  }

  async getHelperStatus(): Promise<BlockerHelperStatus> {
    if (window.controlAPI?.getBlockerHelperStatus) {
      try {
        return await window.controlAPI.getBlockerHelperStatus();
      } catch {
        /* fall through */
      }
    }
    return { installed: false, ready: false, path: '/usr/local/libexec/control-hosts-helper' };
  }

  async installHelper(): Promise<{ success: boolean; error?: string }> {
    if (!window.controlAPI?.installBlockerHelper) {
      return { success: false, error: 'The privilege helper is only available in the desktop app.' };
    }
    return window.controlAPI.installBlockerHelper();
  }

  async removeHelper(): Promise<{ success: boolean; error?: string }> {
    if (!window.controlAPI?.removeBlockerHelper) {
      return { success: false, error: 'The privilege helper is only available in the desktop app.' };
    }
    return window.controlAPI.removeBlockerHelper();
  }

  async startAppBlocking(apps: string[]): Promise<{ success: boolean; error?: string }> {
    if (window.controlAPI) {
      try {
        const res = await window.controlAPI.startAppBlocking(apps);
        await this.refreshAppStatus();
        return res;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return { success: false, error: msg };
      }
    }

    this.currentAppStatus = {
      ...this.currentAppStatus,
      isActive: true,
      blockedApps: apps,
      blockedCount: apps.length,
    };
    return { success: true };
  }

  async stopAppBlocking(): Promise<{ success: boolean; error?: string }> {
    if (window.controlAPI) {
      try {
        const res = await window.controlAPI.stopAppBlocking();
        await this.refreshAppStatus();
        return res;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return { success: false, error: msg };
      }
    }

    this.currentAppStatus = {
      isActive: false,
      blockedApps: [],
      blockedCount: 0,
    };
    return { success: true };
  }

  async refreshAppStatus(): Promise<AppBlockerStatus> {
    if (window.controlAPI) {
      try {
        this.currentAppStatus = await window.controlAPI.getAppBlockerStatus();
      } catch (err) {
        console.warn('Failed to get app blocker status:', err);
      }
    }
    return this.currentAppStatus;
  }

  getAppStatus(): AppBlockerStatus {
    return this.currentAppStatus;
  }

  async startBlocking(domains: string[], strategy: BlockingStrategy = 'dynamic_hosts'): Promise<{ success: boolean; error?: string }> {
    if (strategy === 'none' || domains.length === 0) {
      // Mirror main process: empty/off tears down instead of silent no-op.
      return this.stopBlocking();
    }

    if (window.controlAPI) {
      try {
        const res = await window.controlAPI.startBlocking(domains, strategy);
        await this.refreshStatus();
        return res;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return { success: false, error: msg };
      }
    }

    // Web fallback simulation
    this.currentStatus = {
      ...this.currentStatus,
      isActive: true,
      strategy,
      blockedCount: domains.length,
      blockedDomains: domains,
    };
    return { success: true };
  }

  async stopBlocking(): Promise<{ success: boolean; error?: string }> {
    if (window.controlAPI) {
      try {
        const res = await window.controlAPI.stopBlocking();
        await this.refreshStatus();
        return res;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return { success: false, error: msg };
      }
    }

    this.currentStatus = {
      ...this.currentStatus,
      isActive: false,
      blockedCount: 0,
      blockedDomains: [],
    };
    return { success: true };
  }

  async refreshStatus(): Promise<BlockerStatus> {
    if (window.controlAPI) {
      try {
        this.currentStatus = await window.controlAPI.getBlockerStatus();
      } catch (err) {
        console.warn('Failed to get blocker status:', err);
      }
    }
    return this.currentStatus;
  }

  getStatus(): BlockerStatus {
    return this.currentStatus;
  }
}

export const blockerClient = new BlockerClient();
