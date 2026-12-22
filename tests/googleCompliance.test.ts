import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GOOGLE_SCOPES, GOOGLE_TASKS_SCOPE, TokenStore, unavailableCipher } from '../services/electron/google/credentials';
import { revokeToken } from '../services/electron/google/oauth';
import { contracts } from '../services/electron/ipcContracts';
import { GoogleSignInDisclosure, GoogleSyncDisclosure, LIMITED_USE_STATEMENT } from '../src/desktop/components/GoogleDisclosure';

const { openExternal } = vi.hoisted(() => ({ openExternal: vi.fn(async () => undefined) }));
vi.mock('electron', () => ({ shell: { openExternal }, ipcMain: { handle: vi.fn(), on: vi.fn() } }));

const dirs: string[] = [];
afterEach(() => {
  openExternal.mockClear();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'control-compliance-')); dirs.push(d); return d; };
const tokens = { accessToken: 'a', refreshToken: 'r', expiresAt: 1, obtainedAt: '2026-12-03T00:00:00.000Z' };

describe('Google credential storage', () => {
  it('writes nothing when the operating system cannot encrypt', () => {
    const file = path.join(tmp(), 'google-tokens.json');
    expect(new TokenStore(file, unavailableCipher).save(tokens)).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('deletes a legacy unencrypted token file it cannot protect, and reports it for revocation', () => {
    const file = path.join(tmp(), 'google-tokens.json');
    fs.writeFileSync(file, JSON.stringify({ v: 1, secure: false, data: Buffer.from(JSON.stringify(tokens)).toString('base64') }));
    const discarded = vi.fn();
    expect(new TokenStore(file, unavailableCipher, undefined, discarded).load()).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
    expect(discarded).toHaveBeenCalledWith(tokens);
  });

  it('discards legacy tokens when the key store is available but encryption fails', () => {
    const file = path.join(tmp(), 'google-tokens.json');
    fs.writeFileSync(file, JSON.stringify({ v: 1, secure: false, data: Buffer.from(JSON.stringify(tokens)).toString('base64') }));
    const discarded = vi.fn();
    const failingCipher = { secure: true, encrypt: () => null, decrypt: () => null };
    expect(new TokenStore(file, failingCipher, undefined, discarded).load()).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
    expect(discarded).toHaveBeenCalledWith(tokens);
  });

  it('re-saves a legacy file encrypted once encryption is available', () => {
    const file = path.join(tmp(), 'google-tokens.json');
    fs.writeFileSync(file, JSON.stringify({ v: 1, secure: false, data: Buffer.from(JSON.stringify(tokens)).toString('base64') }));
    const cipher = { secure: true, encrypt: (b: Buffer) => Buffer.from(b).reverse(), decrypt: (b: Buffer) => Buffer.from(b).reverse() };
    expect(new TokenStore(file, cipher).load()).toEqual(tokens);
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).secure).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('"accessToken"');
  });
});

describe('Google scopes and revocation', () => {
  it('requests only the documented scopes', () => {
    expect(GOOGLE_SCOPES.split(' ').sort()).toEqual([
      'email', 'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
      'https://www.googleapis.com/auth/calendar.events', 'openid',
    ]);
    expect(GOOGLE_TASKS_SCOPE).toBe('https://www.googleapis.com/auth/tasks');
  });

  it('revokes at Google over HTTPS', async () => {
    const fetchFn = vi.fn(async () => new Response('{}'));
    await revokeToken('refresh-token', fetchFn as unknown as typeof fetch);
    expect(fetchFn).toHaveBeenCalledWith('https://oauth2.googleapis.com/revoke', expect.objectContaining({ method: 'POST' }));
  });
});

describe('legal pages', () => {
  it('opens only the two fixed https pages', async () => {
    const { openLegalDocument, LEGAL_URLS } = await import('../services/electron/legal');
    expect(LEGAL_URLS).toEqual({ privacy: 'https://control.ibodullo.dev/privacy/', terms: 'https://control.ibodullo.dev/terms/' });
    await expect(openLegalDocument('privacy')).resolves.toBe(true);
    expect(openExternal).toHaveBeenCalledWith('https://control.ibodullo.dev/privacy/');
  });

  it('rejects any other value over IPC', () => {
    const { accepts } = contracts['control:legal:open'];
    expect(accepts(['privacy'])).toBe(true);
    expect(accepts(['terms'])).toBe(true);
    for (const bad of ['https://evil.example', '', 'Privacy', 1, null, { doc: 'privacy' }]) expect(accepts([bad])).toBe(false);
    expect(accepts([])).toBe(false);
    expect(accepts(['privacy', 'terms'])).toBe(false);
  });
});

describe('disclosures before Google consent', () => {
  it('names the data, the uses, the limits and links the policy', () => {
    const html = renderToStaticMarkup(createElement(GoogleSyncDisclosure));
    for (const text of ['calendar list', 'events', 'Google Tasks', 'account ID and email', 'not shared with anyone',
      'train AI models', 'Privacy Policy', 'Terms of Service']) expect(html).toContain(text);
    expect(html).toContain(LIMITED_USE_STATEMENT);
  });

  it('sign-in disclosure limits itself to identity', () => {
    const html = renderToStaticMarkup(createElement(GoogleSignInDisclosure));
    expect(html).toContain('account ID and email address');
    expect(html).toContain('does not give Control access to your calendar or tasks');
  });
});
