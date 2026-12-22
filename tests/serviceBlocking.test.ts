import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppBlocker, DistractionBlocker } from '../services/electron/blocker';
import { appendBlockRules, findBlockingService, newBlockRules, serviceRules, suggestDomains } from '../src/desktop/services/appSearch';

const fake = vi.hoisted(() => ({
  hosts: '',
  appRunning: false,
  execFile: vi.fn(),
  lookup: vi.fn(),
}));

vi.mock('../services/electron/platform', () => ({ IS_MAC: true, IS_WINDOWS: false, HOSTS_FILE: '/etc/hosts' }));
vi.mock('../services/electron/safeFiles', () => ({ readText: () => fake.hosts }));
vi.mock('dns/promises', () => ({ lookup: fake.lookup }));
vi.mock('child_process', async importOriginal => ({
  ...await importOriginal<typeof import('child_process')>(),
  execFile: fake.execFile,
}));
vi.mock('fs', async importOriginal => ({
  ...await importOriginal<typeof import('fs')>(),
  accessSync: () => undefined,
  writeFileSync: (_path: string, content: string) => { fake.hosts = content; },
}));

const discord = { name: 'Discord', path: '/Applications/Discord.app', bundleId: 'com.hnc.Discord' };
const defaultHosts = '127.0.0.1 localhost\n';
const discordService = findBlockingService('  DiScOrD  ')!;
const expectedDomains = ['discord.com', 'discord.gg', 'discordapp.com', 'cdn.discordapp.com', 'media.discordapp.net'];

describe('service blocking rules', () => {
  beforeEach(() => {
    fake.hosts = defaultHosts;
    fake.appRunning = false;
    fake.lookup.mockReset().mockImplementation(async (domain: string) => {
      const hasMapping = fake.hosts.split('\n').includes(`127.0.0.1 ${domain}`);
      return [{ address: hasMapping ? '127.0.0.1' : '192.0.2.1' }];
    });
    fake.execFile.mockReset().mockImplementation((file: string, _args, _options, callback) => {
      if (file === '/usr/bin/pkill') fake.appRunning = false;
      const stdout = file === '/usr/bin/pgrep' && fake.appRunning ? '42\n' : '';
      callback(null, { stdout });
    });
  });

  it('previews known domains and only matching installed apps', () => {
    expect(serviceRules(discordService, [discord, { name: 'Discord Helper', path: '/other' }]))
      .toEqual({ domains: expectedDomains, apps: [discord] });
    expect(serviceRules(discordService, []).apps).toEqual([]);
    expect(suggestDomains('https://Prac.FSAT.io:443/study')).toEqual(['prac.fsat.io']);
    expect(suggestDomains('made up service')).toEqual([]);
    expect(findBlockingService('Twitter')?.domains).toEqual(['x.com', 'twitter.com']);
  });

  it('adds only missing rules and preserves unrelated saved entries', () => {
    const resolved = serviceRules(discordService, [discord, discord]);
    const existing = {
      blocklist: ['example.com', 'https://DISCORD.com:443/channels', 'www.discord.gg'],
      blockedApps: ['discord.APP', 'Steam'],
    };
    expect(newBlockRules(existing, resolved)).toEqual({
      blocklist: expectedDomains.slice(1),
      blockedApps: [],
    });
    const saved = appendBlockRules(existing, resolved);
    expect(saved.blocklist).toEqual(['example.com', 'https://DISCORD.com:443/channels', ...expectedDomains.slice(1)]);
    expect(saved.blockedApps).toEqual(existing.blockedApps);
    expect(appendBlockRules(saved, resolved)).toEqual(saved);
    expect(newBlockRules(saved, { apps: [], domains: ['https://www.discord.com/channels'] }).blocklist).toEqual([]);
  });

  it('installs and clears loopback rules and closes the Discord bundle again after relaunch', async () => {
    const websites = new DistractionBlocker();
    const applications = new AppBlocker();
    vi.spyOn(applications, 'listInstalledApps').mockResolvedValue([
      discord,
      { ...discord, path: '/Applications/Discord.app/Contents/Frameworks/Discord.app' },
    ]);

    const preview = serviceRules(discordService, await applications.searchInstalledApps('discord'));
    const saved = appendBlockRules({ blocklist: [] }, preview);
    expect(saved.blockedApps).toEqual(['Discord']);
    expect(await websites.startBlocking(saved.blocklist)).toEqual({ success: true });
    for (const domain of expectedDomains) {
      expect(fake.hosts.split('\n')).toContain(`127.0.0.1 ${domain}`);
      expect(fake.hosts.split('\n')).toContain(`::1 ${domain}`);
    }
    expect(websites.getStatus().verified).toBe(true);

    vi.useFakeTimers();
    try {
      fake.appRunning = true;
      expect(await applications.startBlocking(saved.blockedApps)).toEqual({ success: true });
      expect(applications.getStatus().blockedApps).toEqual(['Discord']);
      expect(fake.appRunning).toBe(false);
      expect(fake.execFile).toHaveBeenCalledWith('/usr/bin/pkill',
        ['-TERM', '-u', expect.any(String), '-f', '/Applications/Discord\\.app/Contents/MacOS/'],
        expect.any(Object), expect.any(Function));

      fake.appRunning = true;
      await vi.advanceTimersByTimeAsync(2_000);
      expect(fake.appRunning).toBe(false);
    } finally {
      await applications.stopBlocking();
      vi.useRealTimers();
    }

    fake.appRunning = true;
    expect(applications.getStatus().isActive).toBe(false);
    expect(await websites.stopBlocking()).toEqual({ success: true });
    expect(fake.hosts).toBe(defaultHosts);
  });
});
