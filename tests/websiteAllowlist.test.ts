import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppBlocker } from '../services/electron/blocker';
import { appStateSatisfied, resolveSessionBlocking } from '../services/electron/sessionBlocking';
import type { SessionBlockingRequest } from '../src/desktop/types';

const fake = vi.hoisted(() => ({ running: new Set<string>(), tabs: [] as string[], denied: false, run: vi.fn() }));
vi.mock('../services/electron/platform', () => ({ IS_MAC: true, IS_WINDOWS: false, HOSTS_FILE: '/etc/hosts' }));
// Nothing real is inspected or closed: every command ends here.
vi.mock('child_process', async original => ({ ...await original<typeof import('child_process')>(), execFile: fake.run }));

const app = (name: string, bundleId: string) => ({ name, path: `/Applications/${name}.app`, bundleId });
const installed = [app('Google Chrome', 'com.google.Chrome'), app('Firefox', 'org.mozilla.firefox'),
  app('Safari', 'com.apple.Safari'), app('Notes', 'com.example.Notes'), app('Discord', 'com.hnc.Discord')];
const request: SessionBlockingRequest = {
  active: true, globalBlockingEnabled: true, isChillMode: false, phase: 'work', strategy: 'dynamic_hosts',
  blocklist: [], blockedApps: [], websiteRestrictionMode: 'allowlist', allowlist: ['https://www.example.com/study'],
};

describe('allow only selected websites, with apps on a blocklist', () => {
  let blocker: AppBlocker;
  beforeEach(() => {
    fake.running = new Set(installed.map(item => item.name));
    fake.tabs = [];
    fake.denied = false;
    fake.run.mockReset().mockImplementation((command: string, args: string[], _options, done) => {
      const target = [...fake.running].find(name => {
        const pattern = args.at(-1)?.replaceAll('\\', '');
        return pattern === name || pattern?.includes(`/${name}.app/`);
      });
      if (command.endsWith('osascript')) return fake.denied ? done(new Error('denied')) : done(null, { stdout: fake.tabs.join('\n') });
      if (command.endsWith('pkill') && target) fake.running.delete(target);
      return target ? done(null, { stdout: '1' }) : done(new Error('none'));
    });
    blocker = new AppBlocker();
    vi.spyOn(blocker, 'listInstalledApps').mockResolvedValue(installed);
  });
  afterEach(() => blocker.stopBlocking());

  it('is active on its own, and an empty list is not', () => {
    expect(resolveSessionBlocking(request)).toMatchObject({ active: true, allowedDomains: ['www.example.com'] });
    expect(resolveSessionBlocking({ ...request, allowlist: [] }).active).toBe(false);
  });

  it('closes other browsers, keeps Safari on allowed sites and leaves other apps alone', async () => {
    fake.tabs = ['https://example.com/a', 'missing value', 'favorites://'];
    expect(await blocker.startBlocking([], ['example.com'])).toEqual({ success: true });
    expect([...fake.running]).toEqual(['Safari', 'Notes', 'Discord']);
    expect(blocker.getStatus()).toMatchObject({ isActive: true, blockedApps: [], allowedSafariDomains: ['example.com'] });
    expect(appStateSatisfied(resolveSessionBlocking({ ...request, allowlist: ['example.com'] }), blocker.getStatus())).toBe(true);
    expect(appStateSatisfied(resolveSessionBlocking({ ...request, allowlist: ['other.com'] }), blocker.getStatus())).toBe(false);
  });

  it('closes Safari on another site and still blocks chosen apps', async () => {
    fake.tabs = ['https://example.com', 'https://video.test'];
    await blocker.startBlocking(['Discord'], ['example.com']);
    expect([...fake.running]).toEqual(['Notes']);
    expect(blocker.getStatus().blockedApps).toEqual(['Discord']);
  });

  it('explains what to do when it may not read Safari’s tabs', async () => {
    fake.denied = true;
    const result = await blocker.startBlocking([], ['example.com']);
    expect(result).toMatchObject({ success: false, error: expect.stringContaining('Automation') });
  });

  it('leaves browsers alone without a website allowlist', async () => {
    await blocker.startBlocking(['Discord']);
    expect([...fake.running]).toEqual(['Google Chrome', 'Firefox', 'Safari', 'Notes']);
  });
});
