import { describe, expect, it } from 'vitest';
import { pngFromIcns } from '../services/electron/blocker';
import { appForRule, appRuleName, matchApps } from '../src/desktop/services/appSearch';
import { INITIAL_MODES } from '../src/desktop/services/defaultData';
import { modeLists, startsAllowing } from '../src/desktop/services/modeRules';

const mode = { ...INITIAL_MODES[0], blocklist: ['a.com'], allowlist: ['b.com'], blockedApps: ['Steam'], allowedApps: ['/Applications/Notes.app'] };

describe('the lists of a mode', () => {
  it('uses the list that belongs to the chosen rule', () => {
    expect(modeLists(mode, false)).toMatchObject({ sites: ['a.com'], apps: ['Steam'], sitesAllowed: false, appsAllowed: false });
    const allow = { ...mode, websiteRestrictionMode: 'allowlist' as const, appRestrictionMode: 'allowlist' as const };
    expect(modeLists(allow, false)).toMatchObject({ sites: ['b.com'], apps: ['/Applications/Notes.app'] });
    expect(modeLists(allow, true)).toMatchObject({ sites: ['a.com'], sitesAllowed: false, appsAllowed: true });
  });

  it('notices only a change that starts closing everything else', () => {
    expect(startsAllowing(mode, { appRestrictionMode: 'allowlist' })).toBe(true);
    expect(startsAllowing({ ...mode, appRestrictionMode: 'allowlist' }, { appRestrictionMode: 'allowlist' })).toBe(false);
    expect(startsAllowing(mode, { blockedApps: [] })).toBe(false);
  });
});

describe('installed apps', () => {
  const apps = [
    { name: 'Notes', path: '/System/Applications/Notes.app' },
    { name: 'Visual Studio Code', path: '/Applications/Visual Studio Code.app' },
    { name: 'Code Runner', path: '/Applications/Code Runner.app' },
  ];
  it('finds every word, names that start with it first', () => {
    expect(matchApps(apps, 'code').map(app => app.name)).toEqual(['Code Runner', 'Visual Studio Code']);
    expect(matchApps(apps, 'studio visual')).toHaveLength(1);
    expect(matchApps(apps, 'zzz')).toEqual([]);
  });
  it('matches a saved rule, by name or by location', () => {
    expect(appForRule('notes.app', apps)?.name).toBe('Notes');
    expect(appForRule('/Applications/Code Runner.app', apps)?.name).toBe('Code Runner');
    expect(appForRule('Gone', apps)).toBeUndefined();
    expect(appRuleName('/Applications/Code Runner.app')).toBe('Code Runner');
    expect(appRuleName('steam.exe')).toBe('steam');
  });
});

describe('app icons', () => {
  const png = (size: number) => {
    const chunk = (type: string, data: Buffer) => {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(data.length);
      return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)]);
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(size);
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IEND', Buffer.alloc(0))]);
  };
  it('takes the smallest picture that is big enough, or else the biggest', () => {
    const icns = (...sizes: number[]) => Buffer.concat([Buffer.from('icns'), ...sizes.map(png)]);
    expect(pngFromIcns(icns(1024, 128, 32, 256))).toEqual(png(128));
    expect(pngFromIcns(icns(16, 32))).toEqual(png(32));
    expect(pngFromIcns(Buffer.from('icns'))).toBeNull();
    expect(pngFromIcns(png(64).subarray(0, 30))).toBeNull();
  });
});
