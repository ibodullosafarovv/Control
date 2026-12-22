import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DistractionBlocker, HOSTS_HELPER_PATH } from '../services/electron/blocker';

const mocks = vi.hoisted(() => ({
  helperInstalled: false,
  exec: vi.fn(),
  execFile: vi.fn(),
}));

vi.mock('../services/electron/platform', () => ({ IS_MAC: true, IS_WINDOWS: false, HOSTS_FILE: '/etc/hosts' }));
vi.mock('../services/electron/safeFiles', () => ({ readText: () => '127.0.0.1 localhost\n' }));
vi.mock('child_process', async (importOriginal) => ({
  ...await importOriginal<typeof import('child_process')>(),
  exec: mocks.exec,
  execFile: mocks.execFile,
}));
vi.mock('fs', async (importOriginal) => ({
  ...await importOriginal<typeof import('fs')>(),
  accessSync: () => { throw new Error('Permission denied'); },
  statSync: () => ({ isFile: () => mocks.helperInstalled, uid: 0, mode: 0o755 }),
  existsSync: () => mocks.helperInstalled,
}));

describe('macOS website blocking authorization', () => {
  beforeEach(() => {
    mocks.helperInstalled = false;
    mocks.exec.mockReset();
    mocks.execFile.mockReset().mockImplementation((_file, _args, _options, callback) => callback(null, ''));
  });

  it('installs once and checks the exact non-interactive sudo rules', async () => {
    mocks.exec.mockImplementation((_command, callback) => {
      mocks.helperInstalled = true;
      callback(null, '');
    });

    expect(await new DistractionBlocker().installHelper()).toEqual({ success: true });
    expect(await new DistractionBlocker().installHelper()).toEqual({ success: true });
    expect(mocks.exec).toHaveBeenCalledTimes(1);
    for (const mode of ['apply', 'clear']) {
      expect(mocks.execFile).toHaveBeenCalledWith(
        '/usr/bin/sudo', ['-k', '-n', '-l', HOSTS_HELPER_PATH, mode], expect.any(Object), expect.any(Function),
      );
    }
  });

  it('reports that setup is needed without opening a dialog during a session', async () => {
    const blocker = new DistractionBlocker();

    expect(await blocker.startBlocking(['example.com'])).toEqual({
      success: false,
      error: expect.stringContaining('Website blocking needs one-time setup'),
    });
    expect(mocks.exec).not.toHaveBeenCalled();
    expect(mocks.execFile).not.toHaveBeenCalled();
  });
});
