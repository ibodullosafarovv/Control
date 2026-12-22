import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { contracts } from '../services/electron/ipcContracts';
import { bindRenderer, validatedHandle, validatedSyncHandle } from '../services/electron/validatedIpc';
import { parseCompanionUrl, parseControlLink, isValidCompanionCommand } from '../services/electron/companion';
import { decodeStore } from '../services/electron/decodeStore';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { canUseVault, localPath, openableVaultPath, readText, selectVault, vaultChild } from '../services/electron/safeFiles';
import { sessionBlockingRequest } from '../services/electron/ipcModels';

const { handlers, syncHandlers } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  syncHandlers: new Map<string, (...args: unknown[]) => void>(),
}));
vi.mock('electron', () => ({ ipcMain: {
  handle: (key: string, fn: (...args: unknown[]) => Promise<unknown>) => handlers.set(key, fn),
  on: (key: string, fn: (...args: unknown[]) => void) => syncHandlers.set(key, fn),
} }));

describe('IPC inventory', () => {
  it('requires exactly one validated registration per preload request', () => {
    const channels = Object.keys(contracts).sort();
    const preload = fs.readFileSync('services/electron/preload.ts', 'utf8');
    expect([...new Set([...preload.matchAll(/\b(?:invoke|sendSync)\('(control:[^']+)'/g)].map(m => m[1]))].sort()).toEqual(channels);
    const files = fs.readdirSync('services/electron', { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts'));
    const registrations: string[] = [];
    for (const f of files) {
      const source = fs.readFileSync(path.join('services/electron', f), 'utf8');
      if (f !== 'validatedIpc.ts') expect(source, f).not.toMatch(/\bipcMain\s*\.\s*handle(?:Once)?\s*\(/);
      const refs = [...source.matchAll(/\bvalidated(?:Sync)?Handle\(\s*(?:'([^']+)'|\w+_CHANNELS\.(\w+)),/g)];
      for (const [, channel, alias] of refs) {
        const resolved = channel || new RegExp('\\b' + alias + ": '(control:[^']+)'").exec(source)?.[1];
        expect(resolved, f).toBeDefined();
        registrations.push(resolved!);
      }
    }
    expect(registrations.sort()).toEqual(channels);
  });

  it('rejects surplus arguments and returns contract-shaped failures for every channel', () => {
    for (const c of Object.values(contracts)) {
      expect(c.accepts(Array(8).fill(false))).toBe(false);
      expect(c.output(c.failure('Invalid request.'))).toBe(true);
    }
  });
});

describe('validated dispatch', () => {
  it('validates the synchronous bridge commit before touching the store', () => {
    const frame = { url: 'file:///Control/index.html' };
    const sender = { mainFrame: frame, on: vi.fn(), setWindowOpenHandler: vi.fn() };
    const event = { sender, senderFrame: frame, returnValue: undefined };
    const save = vi.fn(() => true);
    validatedSyncHandle('control:spazioSave', save);
    const call = syncHandlers.get('control:spazioSave')!;
    bindRenderer(sender, frame.url, true);
    call(event, { tasks: INITIAL_APP_DATA.tasks });
    expect(event.returnValue).toBe(false);
    bindRenderer(sender, frame.url);
    call(event, { tasks: [{ id: 'invalid' }] });
    expect(event.returnValue).toBe(false);
    expect(save).not.toHaveBeenCalled();
    call(event, { tasks: INITIAL_APP_DATA.tasks });
    expect(event.returnValue).toBe(true);
    expect(save).toHaveBeenCalledOnce();
  });

  it('checks the window, live top frame, document, capture role and arguments before side effects', async () => {
    const frame = { url: 'file:///Control/index.html' };
    const sender = { mainFrame: frame, on: vi.fn(), setWindowOpenHandler: vi.fn() };
    const run = vi.fn(() => true);
    validatedHandle('control:setLaunchAtLogin', run);
    const call = handlers.get('control:setLaunchAtLogin')!;
    const event = { sender, senderFrame: frame };
    expect(await call(event, true)).toBe(false);
    bindRenderer(sender, frame.url, true);
    expect(await call(event, true)).toBe(false);
    bindRenderer(sender, frame.url);
    expect(await call({ sender, senderFrame: { ...frame } }, true)).toBe(false);
    frame.url = 'https://evil.invalid/Control/index.html';
    expect(await call(event, true)).toBe(false);
    frame.url = 'file:///Control/index.html';
    expect(await call(event, 'false')).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(await call(event, false)).toBe(true);
    expect(run).toHaveBeenCalledWith(false);
    run.mockImplementationOnce(() => { throw new Error('private diagnostic'); });
    expect(await call(event, false)).toBe(false);
    validatedHandle('control:startBlocking', async () => ({ success: true, unexpected: 'private' }));
    expect(await handlers.get('control:startBlocking')!(event, ['example.org'], 'dynamic_hosts'))
      .toEqual({ success: false, error: 'Invalid IPC response.' });
  });
});

describe('privileged payloads', () => {
  const block = contracts['control:startBlocking'];
  it.each([null, [42], ['-x.org'], ['a..org'], ['e.org\n8.8.8.8 evil.org'], ['a'.repeat(64) + '.org'], Array(501).fill('e.org')])(
    'rejects malformed domain lists (%#)', (...values) => {
      // Each row can be either a scalar or spread by it.each.
      expect(block.accepts([values, 'dynamic_hosts'])).toBe(false);
    });
  it('checks exact caps, strategy, dates, boolean options, IDs and reply shapes', () => {
    expect(block.accepts([Array(500).fill('e.org'), 'dynamic_hosts'])).toBe(true);
    expect(block.accepts([[], 'sudo'])).toBe(false);
    expect(contracts['control:openSelfControl'].accepts([[], 1440])).toBe(true);
    for (const n of [0, -1, 0.1, NaN, Infinity, 1441]) expect(contracts['control:openSelfControl'].accepts([[], n])).toBe(false);
    expect(contracts['control:startAppBlocking'].accepts([['-f', '.*']])).toBe(false);
    const req = { active: true, globalBlockingEnabled: true, isChillMode: false, phase: 'work', strategy: 'none', blocklist: [], blockedApps: [] };
    expect(sessionBlockingRequest(req)).toBe(true);
    expect(sessionBlockingRequest({ ...req, globalBlockingEnabled: 'false' })).toBe(false);
    expect(sessionBlockingRequest({ ...req, websiteRestrictionMode: 'other' })).toBe(false);
    expect(contracts['control:autoExec:getStatus'].accepts(['2024-02-29'])).toBe(true);
    expect(contracts['control:autoExec:getStatus'].accepts(['2025-02-29'])).toBe(false);
    expect(contracts['control:google:disconnect'].accepts([])).toBe(true);
    expect(contracts['control:google:disconnect'].accepts([{ removeSyncedEvents: true }])).toBe(false);
    expect(contracts['control:google:selectCalendar'].accepts(['..'])).toBe(false);
    expect(contracts['control:google:applyChanges'].accepts([{ success: true, applied: Infinity }, 'r1'])).toBe(false);
    expect(contracts['control:autoExec:endResult'].accepts([{ success: true, started: true }, 'r1'])).toBe(false);
    expect(contracts['control:exportToIcs'].accepts([[{ date: '2024-02-29' }]])).toBe(false);
    expect(contracts['control:saveQuickNote'].accepts(['x'.repeat(20_001)])).toBe(false);
  });

  it.each([
    ['light', 'light'], ['dark', 'dark'],
    ['moder', 'light'], ['soft_paper', 'light'], ['lavender', 'light'], ['matcha', 'light'], ['paper', 'light'],
    ['serika', 'dark'], ['sunset', 'dark'], ['abyss', 'dark'], ['carbon', 'dark'], ['nord', 'dark'],
    ['emerald', 'dark'], ['dracula', 'dark'], ['mocha', 'dark'],
  ])('loads the %s palette as %s and accepts the migrated snapshot', (legacyTheme, theme) => {
    const saved = { ...INITIAL_APP_DATA, settings: { ...INITIAL_APP_DATA.settings, theme: legacyTheme } };
    const data = decodeStore(saved);
    expect(data?.settings.theme).toBe(theme);
    expect(data?.tasks).toEqual(saved.tasks);
    expect(contracts['control:saveData'].accepts([data])).toBe(true);
    expect(contracts['control:saveData'].accepts([saved])).toBe(legacyTheme === theme);
  });

  it('validates a snapshot after legacy migrations and before accepting a save', () => {
    const data = structuredClone(INITIAL_APP_DATA);
    expect(contracts['control:saveData'].accepts([data])).toBe(true);
    expect(decodeStore({ tasks: data.tasks, settings: { googleCalendar: { calendarId: 'primary' } } })?.tasks).toEqual(data.tasks);
    expect(decodeStore({ ...data, plans: JSON.parse('{"__proto__":{}}') })).toBeNull();
    expect(decodeStore({ ...data, activeSession: { phase: 'work' } })).toBeNull();
    expect(decodeStore({ ...data, settings: { ...data.settings, blockingEnabled: 'false' } })).toBeNull();
    expect(decodeStore({ ...data, modes: [{ ...data.modes[0], blockedApps: [null] }] })).toBeNull();
    expect(decodeStore({ ...data, settings: { ...data.settings, obsidian: { ...data.settings.obsidian, folderName: '../outside' } } })).toBeNull();
    const cycle: unknown[] = []; cycle.push(cycle);
    expect(contracts['control:saveData'].accepts([cycle])).toBe(false);
  });
});

describe('native file authority', () => {
  it('requires a picked root and rejects relative, traversal, sibling-prefix, linked and oversized files', () => {
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'control-ipc-')));
    try {
      const root = path.join(tmp, 'vault'), sibling = root + '-copy';
      fs.mkdirSync(root); fs.mkdirSync(sibling);
      fs.writeFileSync(path.join(sibling, 'private.md'), 'secret');
      expect(canUseVault(root)).toBe(false);
      expect(selectVault(root)).toBe(root);
      expect(canUseVault(sibling)).toBe(false);
      expect(localPath('../vault')).toBe(false);
      expect(localPath(root + '/../vault')).toBe(false);
      fs.symlinkSync(sibling, path.join(root, 'Control'), 'junction');
      expect(() => vaultChild(root, 'Control', 'Days')).toThrow();
      expect(openableVaultPath(path.join(root, 'Control', 'private.md'))).toBe(false);
      expect(openableVaultPath(path.join(sibling, 'private.md'))).toBe(false);
      expect(openableVaultPath(root)).toBe(true);
      expect(() => readText(path.join(sibling, 'private.md'), 5)).toThrow();
      expect(readText(path.join(sibling, 'private.md'), 6)).toBe('secret');
      expect(contracts['control:plannerMdDeleteTemplate'].accepts([root, '../outside'])).toBe(false);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
});

describe('untrusted protocol and handoff files', () => {
  it.each(['https://control?task=x', 'control://user@control?task=x', 'control://focus:1?task=x',
    'control://focus/other?task=x', 'control://control?task=x&task=y', 'control://control?task=%00',
    'control://control?task=first%0Asecond', 'control://control?mode=focus%09mode',
    'control://companion?action=note.delete&id=x#ignored'])('rejects ambiguous link %s', raw => {
    expect(parseControlLink(raw)).toBeNull();
  });
  it('rejects truncated identifiers and wrong types even when the URL parser is bypassed', () => {
    expect(parseCompanionUrl('control://companion?action=note.delete&id=' + 'x'.repeat(161))).toBeNull();
    const cmd = parseCompanionUrl('control://companion?action=note.delete&id=note-1');
    expect(isValidCompanionCommand(cmd)).toBe(true);
    expect(isValidCompanionCommand({ ...cmd, note: { id: {} } })).toBe(false);
    expect(isValidCompanionCommand({ ...cmd, createdAt: 'invalid' })).toBe(false);
  });
});
