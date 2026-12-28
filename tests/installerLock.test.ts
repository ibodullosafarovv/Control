import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readlinkSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const installer = resolve('src/website/v1/public/install.sh');
const cli = resolve('src/cli/.build/debug/ibctrl');
const homes: string[] = [];
const children: ChildProcessWithoutNullStreams[] = [];

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'control-lock-test-'));
  homes.push(home);
  const lock = join(home, 'Library/Application Support/Control/installation.lock');
  mkdirSync(dirname(lock), { recursive: true });
  return { home, lock };
}

function shell(home: string, code: string, temporary = '/tmp', path = process.env.PATH) {
  return spawn('/bin/bash', ['-c', `source "$1"; ${code}`, 'test', installer], {
    env: { ...process.env, HOME: home, TMPDIR: temporary, PATH: path, CONTROL_INSTALL_LOCK_HELD: '0' },
    stdio: 'pipe',
  });
}

function startOwner(home: string): Promise<ChildProcessWithoutNullStreams> {
  return new Promise((resolveOwner, reject) => {
    const child = shell(home, 'acquire_install_lock; printf "LOCKED\\n"; read -r ignored');
    children.push(child);
    child.stdout.once('data', () => resolveOwner(child));
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`lock owner exited early: ${code}`)));
  });
}

afterEach(() => {
  for (const child of children.splice(0)) child.kill('SIGKILL');
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe('shared installer lock', () => {
  it('prevents shell and CLI acquisition even with different temporary directories', async () => {
    const { home, lock } = fixture();
    await startOwner(home);
    const cliResult = spawnSync(cli, ['install', '--yes'], {
      env: { ...process.env, HOME: home, TMPDIR: join(home, 'another-temp') }, encoding: 'utf8',
    });
    expect(cliResult.status).toBe(6);
    expect(readlinkSync(lock)).toMatch(/^\d+$/);
    const second = spawnSync('/bin/bash', ['-c', 'source "$1"; acquire_install_lock', 'test', installer], {
      env: { ...process.env, HOME: home, TMPDIR: join(home, 'another-temp'), CONTROL_INSTALL_LOCK_HELD: '0' },
      encoding: 'utf8',
    });
    expect(second.status).not.toBe(0);
    expect(readlinkSync(lock)).toMatch(/^\d+$/);
  });

  it('does not steal unknown owners, dead CLI parents, or interrupted recovery', async () => {
    const { home, lock } = fixture();
    for (const target of ['invalid', '2147483647:cli', '2147483647']) {
      symlinkSync(target, lock);
      if (target === '2147483647') mkdirSync(`${lock}.recovery`);
      const contender = shell(home, 'acquire_install_lock');
      children.push(contender);
      const status = await new Promise<number | null>(resolveExit => contender.once('exit', resolveExit));
      expect(status).not.toBe(0);
      expect(readlinkSync(lock)).toBe(target);
      rmSync(lock);
      rmSync(`${lock}.recovery`, { recursive: true, force: true });
    }
  });

  it('does not let competing contenders remove a stale lock', async () => {
    const { home, lock } = fixture();
    symlinkSync('2147483647', lock);
    const first = shell(home, 'acquire_install_lock');
    const second = shell(home, 'acquire_install_lock', join(home, 'other-temp'));
    children.push(first, second);
    const statuses = await Promise.all([first, second].map(child =>
      new Promise<number | null>(resolveExit => child.once('exit', resolveExit))));
    expect(statuses.every(status => status !== 0)).toBe(true);
    expect(readlinkSync(lock)).toBe('2147483647');
  });

  it('treats a live reused owner PID as busy', async () => {
    const { home, lock } = fixture();
    symlinkSync(String(process.pid), lock);
    const contender = shell(home, 'acquire_install_lock');
    children.push(contender);
    const status = await new Promise<number | null>(resolveExit => contender.once('exit', resolveExit));
    expect(status).not.toBe(0);
    expect(readlinkSync(lock)).toBe(String(process.pid));
  });

  it('does not accept a directory in place of a lock symlink', async () => {
    const { home, lock } = fixture();
    mkdirSync(lock);
    const contender = shell(home, 'acquire_install_lock');
    children.push(contender);
    const status = await new Promise<number | null>(resolveExit => contender.once('exit', resolveExit));
    expect(status).not.toBe(0);
    expect(readdirSync(lock)).toEqual([]);
  });

  it('rejects a forged inherited-lock flag', () => {
    const { home } = fixture();
    const child = spawnSync('/bin/bash', ['-c', 'source "$1"; acquire_install_lock', 'test', installer], {
      env: { ...process.env, HOME: home, CONTROL_INSTALL_LOCK_HELD: '1' }, encoding: 'utf8',
    });
    expect(child.status).not.toBe(0);
  });

  it('accepts an inherited lock only from the actual owning parent', () => {
    const { home, lock } = fixture();
    const parent = spawnSync('/bin/bash', ['-c',
      'ln -s "$$:cli" "$1"; CONTROL_INSTALL_LOCK_HELD=1 /bin/bash -c \'source "$1"; acquire_install_lock\' child "$2"',
      'parent', lock, installer], {
      env: { ...process.env, HOME: home }, encoding: 'utf8',
    });
    expect(parent.status).toBe(0);
  });
});
