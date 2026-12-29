import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BLOCK_END_MARKER, BLOCK_START_MARKER, buildHostsContent, hostsAlreadyBlocked, HOSTS_HELPER_SCRIPT,
  LEGACY_BLOCK_END_MARKER, LEGACY_BLOCK_START_MARKER, normalizeDomainList, stripManagedSection,
} from '../services/electron/blocker';
import { managedHostNames } from '../services/electron/managedHosts';

const BASE = '##\n# Host Database\n##\n127.0.0.1\tlocalhost\n255.255.255.255\tbroadcasthost\n::1 localhost\n\n10.0.0.5 my-server.test # mine\n';

// Runs the real script as an ordinary user, on a stand-in for /private/etc.
describe.runIf(process.platform === 'darwin')('macOS hosts helper script', () => {
  let dir: string;
  const run = (args: string[], input: string | Buffer = '') => {
    const script = HOSTS_HELPER_SCRIPT
      .replaceAll('/private/etc', dir)
      .replace('chown root:wheel "$NEXT"\n', '')
      .replace(/^(dscacheutil|killall).*\n/gm, '');
    return spawnSync('/bin/sh', ['-c', script, 'control-hosts-helper', ...args], { input }).status;
  };
  const hosts = () => readFileSync(join(dir, 'hosts'), 'utf8');
  const write = (text: string) => writeFileSync(join(dir, 'hosts'), text);
  const list = (domains: string[]) => managedHostNames(domains).map(name => `${name}\n`).join('');

  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'control-helper-test-')); write(BASE); });
  afterEach(() => {
    expect(readdirSync(dir)).toEqual(['hosts']);
    rmSync(dir, { recursive: true, force: true });
  });

  it('blocks, changes the list and unblocks without touching anything else', () => {
    for (const domains of [['youtube.com', 'news.ycombinator.com'], ['münich.de', 'x.com']]) {
      const clean = normalizeDomainList(domains);
      expect(run(['apply'], list(clean))).toBe(0);
      expect(hosts()).toBe(buildHostsContent(BASE, clean));
      expect(hostsAlreadyBlocked(hosts(), clean)).toBe(true);
    }
    expect(run(['clear'])).toBe(0);
    expect(hosts()).toBe(BASE);
  });

  it.each([
    ['a redirect', '6.6.6.6 bank.com\n'],
    ['a redirect hidden after valid names', 'x.com\n6.6.6.6 bank.com\n'],
    ['a whole hosts file', buildHostsContent('6.6.6.6 bank.com\n127.0.0.1 localhost\n', ['x.com'])],
    ['a tab', 'x.com\tbank.com\n'],
    ['a carriage return', 'x.com\r6.6.6.6 bank.com\n'],
    ['a zero byte', Buffer.from('x.com\0\n6.6.6.6 bank.com\n')],
    ['shell code', '$(id).com\n'],
    ['a comment', '#x.com\n'],
    ['the section end', `${BLOCK_END_MARKER}\n`],
    ['an empty line', 'x.com\n\ny.com\n'],
    ['no names', ''],
    ['a name without a dot', 'localhost\n'],
    ['a name that is too long', `${'a.'.repeat(130)}com\n`],
    ['too many names', Array.from({ length: 2001 }, (_, i) => `s${i}.com\n`).join('')],
    ['more than it reads', Array.from({ length: 2100 }, (_, i) => `${'a'.repeat(240)}${i}.com\n`).join('')],
  ])('refuses %s and leaves the file alone', (_name, input) => {
    expect(run(['apply'], input)).toBe(65);
    expect(hosts()).toBe(BASE);
  });

  it('ignores input when clearing and refuses other modes', () => {
    expect(run(['clear'], '6.6.6.6 bank.com\n')).toBe(0);
    expect(hosts()).toBe(BASE);
    expect(run(['write'], 'x.com\n')).toBe(64);
    expect(run([])).toBe(64);
  });

  it('accepts the longest list Control can send', () => {
    const domains = Array.from({ length: 500 }, (_, i) => `site-${i}.com`);
    expect(run(['apply'], list(domains))).toBe(0);
    expect(hostsAlreadyBlocked(hosts(), domains)).toBe(true);
  });

  it('removes sections from older versions, also with Windows line endings', () => {
    const old = `${LEGACY_BLOCK_START_MARKER}\r\n127.0.0.1 old.com\r\n${LEGACY_BLOCK_END_MARKER}\r\n`;
    write(`${BASE}\n${old}`);
    expect(run(['clear'])).toBe(0);
    expect(hosts()).toBe(stripManagedSection(BASE));
  });

  it('keeps lines after a section that was never closed', () => {
    write(`127.0.0.1 localhost\n${BLOCK_START_MARKER}\n10.0.0.5 my-server.test\n`);
    expect(run(['apply'], list(['x.com']))).toBe(0);
    expect(hosts()).toBe(buildHostsContent('127.0.0.1 localhost\n10.0.0.5 my-server.test\n', ['x.com']));
  });

  it('changes nothing when the hosts file is missing', () => {
    rmSync(join(dir, 'hosts'));
    expect(run(['clear'])).not.toBe(0);
    expect(readdirSync(dir)).toEqual([]);
    write(BASE);
  });
});
