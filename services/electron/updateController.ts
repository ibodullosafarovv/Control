import type { SoftwareUpdateStatus, UpdatePhase } from '../../src/desktop/types/softwareUpdates';

interface UpdateDependencies {
  online: () => boolean;
  check: () => Promise<string | undefined>;
  download: (progress: (percent: number) => void) => Promise<void>;
  changed: (status: SoftwareUpdateStatus) => void;
  reportDownload: (version: string) => void;
  logError: (error: unknown) => void;
}

export class UpdateController {
  private lastCheck: number | null = null;
  private operation: Promise<void> | undefined;
  private wasOnline = true;
  private state: UpdatePhase;

  constructor(private version: string, enabled: boolean, private deps: UpdateDependencies) {
    this.state = { phase: enabled ? 'idle' : 'unavailable' };
  }

  status(): SoftwareUpdateStatus {
    return { ...this.state, version: this.version, lastCheck: this.lastCheck };
  }

  private transition(state: UpdatePhase): void {
    this.state = state;
    this.deps.changed(this.status());
  }

  check(): Promise<void> {
    if (this.operation) return this.operation;
    if (['unavailable', 'ready', 'installing'].includes(this.state.phase)) return Promise.resolve();
    this.operation = Promise.resolve().then(() => this.runCheck()).finally(() => {
      this.operation = undefined;
    });
    return this.operation;
  }

  pollConnection(): void {
    const online = this.deps.online();
    const recovered = online && !this.wasOnline;
    this.wasOnline = online;
    if (recovered) void this.check();
  }

  private async runCheck(): Promise<void> {
    if (!this.deps.online()) {
      this.wasOnline = false;
      this.transition({ phase: 'error', message: 'You’re offline. Control will check again when you reconnect.' });
      return;
    }
    this.transition({ phase: 'checking' });
    this.lastCheck = Date.now();
    try {
      const target = await this.deps.check();
      if (!target) {
        this.transition({ phase: 'current' });
        return;
      }
      this.transition({ phase: 'downloading', target, percent: 0 });
      await this.deps.download(percent => {
        if (Number.isFinite(percent)) this.transition({ phase: 'downloading', target, percent: Math.max(0, Math.min(100, percent)) });
      });
      this.transition({ phase: 'ready', target });
      this.deps.reportDownload(target);
    } catch (error) {
      this.deps.logError(error);
      this.transition({ phase: 'error', message: 'Control couldn’t check for or download the update. Try again.' });
    }
  }

  beginInstall(sessionActive: boolean): boolean {
    if (sessionActive || this.state.phase !== 'ready') return false;
    this.transition({ phase: 'installing', target: this.state.target });
    return true;
  }

  installFailed(error: unknown): void {
    this.deps.logError(error);
    this.transition({ phase: 'error', message: 'Control couldn’t install the update. Check for updates to try again.' });
  }
}
