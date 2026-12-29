import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildHostsContent, DistractionBlocker, HOSTS_HELPER_PATH, HOSTS_HELPER_SCRIPT, LEGACY_HOSTS_HELPER_PATH } from '../services/electron/blocker';

const mocks = vi.hoisted(() => ({
  helperInstalled: false,
  helperText: '',
  legacyInstalled: false,
  hosts: '127.0.0.1 localhost\n',
  sent: [] as { args: string[]; input: string }[],
  exec: vi.fn(),
  execFile: vi.fn(),
}));

vi.mock('../services/electron/platform', () => ({ IS_MAC: true, IS_WINDOWS: false, HOSTS_FILE: '/etc/hosts' }));
vi.mock('../services/electron/safeFiles', () => ({ readText: () => mocks.hosts }));
vi.mock('child_process', async (importOriginal) => ({
  ...await importOriginal<typeof import('child_process')>(),
  exec: mocks.exec,
  execFile: mocks.execFile,
  spawn: (_command: string, args: string[]) => {
    const child = Object.assign(new EventEmitter(), {
      stderr: new EventEmitter(),
      stdin: Object.assign(new EventEmitter(), {
        end: (input: string) => {
          mocks.sent.push({ args, input });
          if (args.includes('clear')) mocks.hosts = '127.0.0.1 localhost\n';
          queueMicrotask(() => child.emit('close', 0));
        },
      }),
    });
    return child;
  },
}));
vi.mock('fs', async (importOriginal) => ({
  ...await importOriginal<typeof import('fs')>(),
  accessSync: () => { throw new Error('Permission denied'); },
  statSync: () => ({ isFile: () => mocks.helperInstalled, uid: 0, mode: 0o755 }),
  readFileSync: () => mocks.helperText,
  existsSync: (file: string) => file.startsWith('/usr/local/') ? mocks.legacyInstalled : mocks.helperInstalled,
}));

describe('macOS website blocking authorization', () => {
  beforeEach(() => {
    mocks.helperInstalled = false;
    mocks.helperText = HOSTS_HELPER_SCRIPT;
    mocks.legacyInstalled = false;
    mocks.hosts = '127.0.0.1 localhost\n';
    mocks.sent.length = 0;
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

  it.each(['the first helper', 'a changed helper'])('asks for approval again when it finds %s', async (kind) => {
    if (kind === 'the first helper') mocks.legacyInstalled = true;
    else { mocks.helperInstalled = true; mocks.helperText = '#!/bin/sh\n'; }
    const blocker = new DistractionBlocker();

    expect(await blocker.getHelperStatus()).toMatchObject({ installed: true, outdated: true, ready: false });
    expect(await blocker.startBlocking(['example.com'])).toEqual({
      success: false, error: expect.stringContaining('safety update'),
    });
    expect(mocks.sent).toEqual([]);
    expect(mocks.exec).not.toHaveBeenCalled();
  });

  it('can still unblock sites that were blocked before the update', async () => {
    mocks.legacyInstalled = true;
    mocks.hosts = buildHostsContent('127.0.0.1 localhost\n', ['example.com']);

    expect(await new DistractionBlocker().stopBlocking()).toEqual({ success: true });
    expect(mocks.sent).toEqual([{ args: ['-n', LEGACY_HOSTS_HELPER_PATH, 'clear'], input: '127.0.0.1 localhost\n' }]);
  });

  it('gives the new helper host names only', async () => {
    mocks.helperInstalled = true;
    await new DistractionBlocker().startBlocking(['https://Example.com/feed']);
    expect(mocks.sent).toEqual([{
      args: ['-n', HOSTS_HELPER_PATH, 'apply'],
      input: 'example.com\nm.example.com\nmobile.example.com\nwww.example.com\n',
    }]);
  });
});
