import { describe, expect, it, vi } from 'vitest';
import * as os from 'os';
import * as path from 'path';
import {
  baseDomainList,
  buildHostsContent,
  buildManagedSection,
  expandDomainVariants,
  hasManagedSection,
  helperInstallCommand,
  hostsAlreadyBlocked,
  isMacAllowlistEligible,
  managedBaseDomains,
  normalizeBlockDomain,
  normalizeDomainList,
  parseManagedDomains,
  privilegedCopyCommand,
  runPrivilegedShell,
  stripManagedSection,
} from '../electron/blocker';

const BASE_HOSTS = '##\n# Host Database\n127.0.0.1 localhost\n255.255.255.255 broadcasthost\n';

describe('buildManagedSection', () => {
  it('normalizes domains with www/ipv6 variants', () => {
    const section = buildManagedSection(['Example.COM']);
    expect(section).toContain('127.0.0.1 example.com');
    expect(section).toContain('::1 example.com');
    expect(section).toContain('127.0.0.1 www.example.com');
    expect(section).toContain('::1 www.example.com');
  });

  it('strips URL schemes/paths, skips blanks, and expands common subdomains', () => {
    const section = buildManagedSection(['https://x.com/feed', '   ', 'www.y.com']);
    expect(section).toContain('127.0.0.1 x.com');
    expect(section).toContain('127.0.0.1 m.x.com');
    expect(section).toContain('127.0.0.1 mobile.x.com');
    expect(section).not.toContain('www.www.y.com');
    // x.com → apex + www + m + mobile; www.y.com → itself + apex (deduped).
    expect(section.split('\n').filter((l) => l.includes('127.0.0.1')).length).toBe(6);
  });

  it('deduplicates overlapping apex/subdomain entries', () => {
    const section = buildManagedSection(['example.com', 'www.example.com']);
    expect(section.split('\n').filter((l) => l.includes('127.0.0.1')).length).toBe(4);
    expect(section.match(/127\.0\.0\.1 example\.com/g)?.length).toBe(1);
  });

  it('is wrapped in markers with a do-not-edit notice', () => {
    const lines = buildManagedSection(['a.com']).split('\n');
    expect(lines[0]).toMatch(/BEGIN CONTROL/);
    expect(lines[lines.length - 1]).toMatch(/END CONTROL/);
  });
});

describe('buildHostsContent / stripManagedSection', () => {
  it('appends the section while preserving surrounding content', () => {
    const out = buildHostsContent(BASE_HOSTS, ['a.com']);
    expect(out).toContain('127.0.0.1 localhost');
    expect(out).toContain('127.0.0.1 a.com');
  });

  it('replaces an existing section instead of stacking', () => {
    const once = buildHostsContent(BASE_HOSTS, ['a.com']);
    const twice = buildHostsContent(once, ['b.com']);
    expect(twice).not.toContain('a.com');
    expect(twice).toContain('b.com');
    expect(twice.match(/BEGIN CONTROL/g)?.length).toBe(1);
  });

  it('strip removes exactly the managed section', () => {
    const blocked = buildHostsContent(BASE_HOSTS, ['a.com']);
    const stripped = stripManagedSection(blocked);
    expect(stripped).not.toContain('a.com');
    expect(stripped).toContain('127.0.0.1 localhost');
    expect(stripManagedSection(BASE_HOSTS)).toBe(BASE_HOSTS.trim() + '\n');
  });
});

describe('hostsAlreadyBlocked (the no-second-prompt rule)', () => {
  it('is true for identical content, including trailing-newline variants', () => {
    const blocked = buildHostsContent(BASE_HOSTS, ['a.com', 'b.com']);
    expect(hostsAlreadyBlocked(blocked, ['a.com', 'b.com'])).toBe(true);
    expect(hostsAlreadyBlocked(blocked + '\n', ['a.com', 'b.com'])).toBe(true);
  });

  it('is false when domains differ or no section exists', () => {
    const blocked = buildHostsContent(BASE_HOSTS, ['a.com']);
    expect(hostsAlreadyBlocked(blocked, ['a.com', 'b.com'])).toBe(false);
    expect(hostsAlreadyBlocked(blocked, [])).toBe(false);
    expect(hostsAlreadyBlocked(BASE_HOSTS, ['a.com'])).toBe(false);
  });

  it('is false when the section was hand-edited', () => {
    const blocked = buildHostsContent(BASE_HOSTS, ['a.com']);
    // Content appended OUTSIDE the markers must not force a rewrite...
    expect(hostsAlreadyBlocked(`${blocked}# extra line\n`, ['a.com'])).toBe(true);
    // ...but edits INSIDE the markers do.
    const tampered = blocked.replace('127.0.0.1 a.com', '127.0.0.1 evil.com');
    expect(hostsAlreadyBlocked(tampered, ['a.com'])).toBe(false);
  });

  it('round-trips: content we just built never needs a rewrite', () => {
    for (const domains of [[], ['x.com'], ['a.com', 'https://B.com/p']]) {
      const content = buildHostsContent('127.0.0.1 localhost\n', domains);
      expect(hostsAlreadyBlocked(content, domains)).toBe(true);
    }
  });
});

describe('hasManagedSection (stop is a no-op when clean)', () => {
  it('detects presence and absence', () => {
    expect(hasManagedSection(BASE_HOSTS)).toBe(false);
    expect(hasManagedSection(buildHostsContent(BASE_HOSTS, ['a.com']))).toBe(true);
  });
});

describe('privilegedCopyCommand (one dialog by construction)', () => {
  it('is a single osascript invocation covering atomic replace, flush and reload', () => {
    const cmd = privilegedCopyCommand('/tmp/hosts_control_1', '/etc/hosts');
    expect(cmd.match(/osascript/g)?.length).toBe(1);
    expect(cmd.match(/with administrator privileges/g)?.length).toBe(1);
    expect(cmd).toContain('cp /tmp/hosts_control_1 /etc/hosts.control.tmp');
    expect(cmd).toContain('chown root:wheel /etc/hosts.control.tmp');
    expect(cmd).toContain('mv -f /etc/hosts.control.tmp /etc/hosts');
    expect(cmd).toContain('dscacheutil -flushcache');
    expect(cmd).toContain('killall -HUP mDNSResponder');
  });
});

describe('domain normalization and variants', () => {
  it('normalizes schemes, paths, ports, case and IDN', () => {
    expect(normalizeBlockDomain('https://Example.COM:443/feed?q=1')).toBe('example.com');
    expect(normalizeBlockDomain('  www.youtube.com/path  ')).toBe('www.youtube.com');
    expect(normalizeBlockDomain('münich.de')).toBe('xn--mnich-kva.de');
    expect(normalizeBlockDomain('not a domain')).toBe('');
    expect(normalizeBlockDomain('localhost')).toBe('');
  });

  it('dedupes and caps lists', () => {
    expect(normalizeDomainList(['a.com', 'https://A.com/x', 'b.com'])).toEqual(['a.com', 'b.com']);
  });

  it('expands apex hosts to www/m/mobile and collapses them back for status', () => {
    expect(expandDomainVariants('youtube.com')).toEqual([
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'mobile.youtube.com',
    ]);
    expect(expandDomainVariants('m.youtube.com')).toEqual(['m.youtube.com', 'youtube.com']);

    const hosts = buildHostsContent(BASE_HOSTS, ['youtube.com']);
    expect(parseManagedDomains(hosts)).toContain('m.youtube.com');
    expect(managedBaseDomains(hosts)).toEqual(['youtube.com']);
  });

  it('canonicalizes configured lists to the same shape as hosts status', () => {
    expect(
      baseDomainList([
        'youtube.com',
        'www.youtube.com',
        'm.youtube.com',
        'news.ycombinator.com',
      ])
    ).toEqual(['news.ycombinator.com', 'youtube.com']);
    expect(baseDomainList(['WWW.Example.COM'])).toEqual(['example.com']);
  });
});

describe('helper installer command', () => {
  it('validates the username and installs a root-owned helper + sudoers rule', () => {
    expect(() => helperInstallCommand('bad user; rm -rf /')).toThrow();
    const cmd = helperInstallCommand('ibodullo');
    expect(cmd.match(/osascript/g)?.length).toBe(1);
    expect(cmd).toContain('/usr/local/libexec/control-hosts-helper');
    expect(cmd).toContain('/etc/sudoers.d/control-hosts');
    expect(cmd).toContain('visudo -cf');
    expect(cmd).toContain('chmod 755');
    expect(cmd).toContain('chmod 440');
  });
});

describe('runPrivilegedShell', () => {
  it('invokes the executor exactly once with the given command', async () => {
    const execFn = vi.fn(async () => ({}));
    await runPrivilegedShell('do-something', execFn);
    expect(execFn).toHaveBeenCalledTimes(1);
    expect(execFn).toHaveBeenCalledWith('do-something');
  });

  it('propagates executor failures (e.g. user cancelled the dialog)', async () => {
    const execFn = vi.fn(async () => {
      throw new Error('User cancelled');
    });
    await expect(runPrivilegedShell('x', execFn)).rejects.toThrow('User cancelled');
  });
});

describe('macOS app allowlist safety', () => {
  it('accepts launchable app bundles', () => {
    expect(isMacAllowlistEligible('/Applications/Discord.app')).toBe(true);
    expect(isMacAllowlistEligible('/Applications/Utilities/Terminal.app')).toBe(true);
    expect(isMacAllowlistEligible('/System/Applications/Safari.app')).toBe(true);
    expect(isMacAllowlistEligible(path.join(os.homedir(), 'Applications/Chrome Apps.localized/SAT Freshman.app'))).toBe(true);
  });

  it('rejects native services and nested helper bundles', () => {
    expect(isMacAllowlistEligible('/System/Library/CoreServices/Finder.app')).toBe(false);
    expect(isMacAllowlistEligible('/System/Library/CoreServices/Dock.app')).toBe(false);
    expect(isMacAllowlistEligible('/Library/CoreServices/SomeAgent.app')).toBe(false);
    expect(
      isMacAllowlistEligible(
        '/Applications/Discord.app/Contents/Frameworks/Discord Helper.app'
      )
    ).toBe(false);
  });
});
