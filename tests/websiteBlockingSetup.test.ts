import { describe, expect, it, vi } from 'vitest';
import { installWebsiteBlocking, readWebsiteBlockingStatus } from '../src/desktop/features/blocking/setup';
import type { BlockerHelperStatus } from '../src/desktop/types';

const notInstalled: BlockerHelperStatus = { installed: false, ready: false, path: '/helper' };
const needsRepair: BlockerHelperStatus = { installed: true, ready: false, path: '/helper' };
const ready: BlockerHelperStatus = { installed: true, ready: true, path: '/helper' };

describe('shared website blocking setup', () => {
  it('reads actual status instead of assuming installation', async () => {
    const api = { getBlockerHelperStatus: vi.fn().mockResolvedValue(needsRepair), installBlockerHelper: vi.fn() };
    expect(await readWebsiteBlockingStatus(api)).toEqual(needsRepair);
    expect(api.installBlockerHelper).not.toHaveBeenCalled();
  });

  it('reports authorization failure and permits a successful retry', async () => {
    const api = {
      getBlockerHelperStatus: vi.fn().mockResolvedValueOnce(notInstalled).mockResolvedValueOnce(ready),
      installBlockerHelper: vi.fn().mockResolvedValueOnce({ success: false, error: 'Authorization cancelled' }).mockResolvedValueOnce({ success: true }),
    };
    expect(await installWebsiteBlocking(api)).toEqual({ status: notInstalled, error: 'Authorization cancelled' });
    expect(await installWebsiteBlocking(api)).toEqual({ status: ready, error: undefined });
    expect(api.installBlockerHelper).toHaveBeenCalledTimes(2);
  });

  it('does not claim success if the helper is still not ready', async () => {
    const api = { getBlockerHelperStatus: vi.fn().mockResolvedValue(needsRepair), installBlockerHelper: vi.fn().mockResolvedValue({ success: true }) };
    expect(await installWebsiteBlocking(api)).toEqual({ status: needsRepair, error: expect.stringContaining('not completed') });
  });

  it('surfaces unavailable and failed status checks', async () => {
    await expect(readWebsiteBlockingStatus(undefined)).rejects.toThrow('desktop app');
    const api = { getBlockerHelperStatus: vi.fn().mockRejectedValue(new Error('Status unavailable')), installBlockerHelper: vi.fn() };
    await expect(readWebsiteBlockingStatus(api)).rejects.toThrow('Status unavailable');
  });
});
