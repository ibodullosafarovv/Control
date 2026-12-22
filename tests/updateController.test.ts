import { describe, expect, it, vi } from 'vitest';
import { UpdateController } from '../services/electron/updateController';
import type { SoftwareUpdateStatus } from '../src/desktop/types/softwareUpdates';

function harness(enabled = true) {
  const dependencies = {
    online: vi.fn(() => true),
    check: vi.fn<() => Promise<string | undefined>>().mockResolvedValue('1.0.2'),
    download: vi.fn<(progress: (percent: number) => void) => Promise<void>>().mockResolvedValue(undefined),
    changed: vi.fn<(status: SoftwareUpdateStatus) => void>(),
    reportDownload: vi.fn(),
    logError: vi.fn(),
  };
  return { ...dependencies, updater: new UpdateController('1.0.1', enabled, dependencies) };
}

describe('software updates', () => {
  it('checks once after offline startup when the connection returns', async () => {
    const h = harness();
    h.online.mockReturnValue(false);
    await h.updater.check();
    expect(h.updater.status()).toMatchObject({ phase: 'error', lastCheck: null });
    expect(h.check).not.toHaveBeenCalled();

    h.online.mockReturnValue(true);
    h.updater.pollConnection();
    h.updater.pollConnection();
    await h.updater.check();
    expect(h.check).toHaveBeenCalledTimes(1);
    expect(h.updater.status()).toMatchObject({ phase: 'ready', version: '1.0.1', target: '1.0.2' });
  });

  it('shares the in-flight download and only reports ready after staging', async () => {
    const h = harness();
    let finish!: () => void;
    h.download.mockImplementation(progress => new Promise(resolve => {
      finish = resolve;
      progress(43);
    }));

    const running = h.updater.check();
    expect(h.updater.check()).toBe(running);
    await vi.waitFor(() => expect(h.updater.status()).toMatchObject({ phase: 'downloading', percent: 43 }));
    expect(h.updater.check()).toBe(running);
    expect(h.updater.beginInstall(false)).toBe(false);
    expect(h.reportDownload).not.toHaveBeenCalled();
    finish();
    await running;
    await h.updater.check();
    expect(h.download).toHaveBeenCalledTimes(1);
    expect(h.reportDownload).toHaveBeenCalledExactlyOnceWith('1.0.2');
  });

  it('allows manual retry after a missing asset and a bad checksum', async () => {
    const h = harness();
    h.check.mockRejectedValueOnce(new Error('404: latest-mac.yml'));
    h.download.mockRejectedValueOnce(new Error('SHA-512 mismatch'));
    for (let attempt = 0; attempt < 2; attempt++) {
      await h.updater.check();
      expect(h.updater.status()).toMatchObject({ phase: 'error' });
      expect(h.updater.beginInstall(false)).toBe(false);
      expect(h.reportDownload).not.toHaveBeenCalled();
    }
    await h.updater.check();
    expect(h.updater.status()).toMatchObject({ phase: 'ready' });
  });

  it('blocks restart during focus and does not start a second installation', async () => {
    const h = harness();
    await h.updater.check();
    expect(h.updater.beginInstall(true)).toBe(false);
    expect(h.updater.beginInstall(false)).toBe(true);
    expect(h.updater.beginInstall(false)).toBe(false);
    expect(h.updater.status()).toMatchObject({ phase: 'installing' });
    h.updater.installFailed(new Error('launch failed'));
    await h.updater.check();
    expect(h.updater.status()).toMatchObject({ phase: 'ready' });
  });

  it('disables checks in unsupported builds and reports up-to-date checks', async () => {
    const unavailable = harness(false);
    await unavailable.updater.check();
    expect(unavailable.check).not.toHaveBeenCalled();
    const h = harness();
    h.check.mockResolvedValue(undefined);
    await h.updater.check();
    expect(h.updater.status()).toMatchObject({ phase: 'current', lastCheck: expect.any(Number) });
    expect(h.download).not.toHaveBeenCalled();
  });
});
