import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { atomicText } from '../services/electron/safeFiles';
import { listWindowsInstalledApps } from '../services/electron/windowsApps';
import { runHostsWriteHelper, writeWindowsHosts } from '../services/electron/windowsHosts';

// Only the disposable file is ever writable. Never invoke PowerShell or flush real DNS.
const fake = vi.hoisted(() => ({ hosts: '', run: vi.fn(), flush: vi.fn() }));
vi.mock('../services/electron/platform', () => ({
  get HOSTS_FILE() { return fake.hosts; },
  IS_WINDOWS: true,
  WINDOWS_ROOT: 'C:\\Windows',
  WINDOWS_SYSTEM32: 'C:\\Windows\\System32',
  WINDOWS_POWERSHELL: 'powershell.exe',
}));
vi.mock('child_process', () => ({ execFile: fake.run, execFileSync: fake.flush }));
vi.mock('../services/electron/safeFiles', async original => {
  const files = await original<typeof import('../services/electron/safeFiles')>();
  return { ...files, atomicText: vi.fn(files.atomicText) };
});

describe('Windows native boundaries', () => {
  let dir: string;
  const initial = Buffer.from('# Local settings \xe9\r\n# 127.0.0.1 localhost\r\n', 'latin1');

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'control-win-test-'));
    fake.hosts = join(dir, 'hosts');
    writeFileSync(fake.hosts, initial);
    fake.run.mockReset();
    fake.flush.mockClear();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('serializes apply and clear while preserving legacy comments and skipping redundant writes', async () => {
    await Promise.all([writeWindowsHosts(['example.com']), writeWindowsHosts(['example.com']), writeWindowsHosts([])]);
    expect(readFileSync(fake.hosts)).toEqual(initial);
    expect(fake.flush).toHaveBeenCalledTimes(2);
    expect(fake.run).not.toHaveBeenCalled();
  });

  it('requests approval on ACL denial and cleans up after cancellation', async () => {
    vi.mocked(atomicText).mockImplementationOnce(() => { throw Object.assign(new Error(), { code: 'EPERM' }); });
    fake.run.mockImplementationOnce((_exe, _args, _options, done) => done({ code: 1223 }));
    await expect(writeWindowsHosts(['example.com'])).rejects.toThrow('Administrator approval was canceled.');
    expect(fake.run).toHaveBeenCalledOnce();
    expect(readFileSync(fake.hosts)).toEqual(initial);
    expect(fake.flush).not.toHaveBeenCalled();
    await writeWindowsHosts(['example.com']);
    expect(readFileSync(fake.hosts, 'latin1')).toContain('127.0.0.1 example.com');
  });

  it('accepts only domain changes to the designated file from the staged request', () => {
    const stage = mkdtempSync(join(tmpdir(), 'control-hosts-'));
    const source = join(stage, 'hosts.txt');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      writeFileSync(source, '127.0.0.1 localhost\n10.1.2.3 other.example');
      expect(runHostsWriteHelper(source)).toBe(1);
      writeFileSync(source, '["example.com"]');
      expect(runHostsWriteHelper(source, join(dir, 'other'))).toBe(1);
      expect(readFileSync(fake.hosts)).toEqual(initial);
      expect(runHostsWriteHelper(source)).toBe(0);
      expect(readFileSync(fake.hosts, 'latin1')).toContain('127.0.0.1 example.com');
      writeFileSync(source, '[]');
      expect(runHostsWriteHelper(source)).toBe(0);
      expect(readFileSync(fake.hosts)).toEqual(initial);
    } finally {
      errors.mockRestore();
      rmSync(stage, { recursive: true, force: true });
    }
  });

  it('filters system results and keeps shortcut labels compatible with saved mode rules', async () => {
    const path = 'C:\\Program Files\\Example\\Example.exe';
    fake.run.mockImplementationOnce((_exe, _args, _options, done) => done(null, { stdout: JSON.stringify([
      { name: 'File Explorer', path: 'C:\\Windows\\explorer.exe' },
      { name: 'Example: Desktop', path },
      { name: 'Блокнот', path: 'D:\\Tools\\Notes.exe' },
    ]) }));
    expect(await listWindowsInstalledApps()).toEqual([
      { name: 'Example', path, executable: 'Example.exe' },
      { name: 'Блокнот', path: 'D:\\Tools\\Notes.exe', executable: 'Notes.exe' },
    ]);
  });
});
