import { describe, expect, it } from 'vitest';
import {
  ValidationError, constantTimeHexEqual, parseDownload, parseFeedback, parseTelemetry,
  sanitizeDiagnostics, sha256Hex,
} from '../src/validation';

const UUID = '8f14e45f-ea0a-4f3a-9b0e-2c7a1d5e6f90';

describe('public input validation', () => {
  it('accepts a valid report and drops unknown fields', () => {
    const result = parseFeedback({
      type: 'bug',
      subject: 'Timer stops after sleep',
      description: 'The timer pauses after the Mac wakes.',
      contactEmail: ' user@example.com ',
      appVersion: '1.0.1',
      taskNames: ['secret task'],
      notes: 'private note',
      diagnostics: {
        enabled: true,
        appVersion: '1.0.1',
        osVersion: '15.2',
        arch: 'arm64',
        locale: 'en-US',
        theme: 'dark',
        installationId: UUID,
        browsingHistory: ['example.com'],
      },
    });
    expect(result.type).toBe('bug');
    expect(result.contactEmail).toBe('user@example.com');
    expect(result.diagnostics).toEqual({
      appVersion: '1.0.1', osVersion: '15.2', arch: 'arm64', locale: 'en-US',
      theme: 'dark', installationId: UUID,
    });
    expect(JSON.stringify(result)).not.toContain('secret task');
    expect(JSON.stringify(result)).not.toContain('browsingHistory');
  });

  it('rejects invalid report fields with the field name', () => {
    expect(() => parseFeedback({ type: 'spam', subject: 'x', description: 'y' }))
      .toThrowError(ValidationError);
    expect(() => parseFeedback({ type: 'bug', subject: '', description: 'y' }))
      .toThrowError(/subject cannot be empty/);
    expect(() => parseFeedback({ type: 'bug', subject: 'x', description: 'y'.repeat(10_001) }))
      .toThrowError(/description exceeds/);
  });

  it('ignores diagnostics unless explicitly enabled', () => {
    expect(sanitizeDiagnostics({ enabled: false, appVersion: '1' })).toBeNull();
    expect(sanitizeDiagnostics(undefined)).toBeNull();
  });

  it('requires telemetry consent and a UUID v4 installation id', () => {
    const base = { eventType: 'active', appVersion: '1.0.1', osVersion: '15', arch: 'arm64', locale: 'en-US' };
    expect(() => parseTelemetry({ ...base, installationId: UUID, consent: false })).toThrowError(/consent/);
    expect(parseTelemetry({ ...base, installationId: UUID, consent: true })).toMatchObject({ installationId: UUID });
    expect(() => parseTelemetry({ ...base, installationId: 'not-a-uuid', consent: true })).toThrowError(/UUID v4/);
  });

  it('stores only the origin of a referral URL and validates installs', () => {
    const parsed = parseDownload({
      eventType: 'request',
      platform: 'macos',
      referrer: 'https://example.com/campaign?id=private-token#frag',
      channel: 'website',
      appVersion: '1.0.1',
    });
    expect(parsed.referrer).toBe('https://example.com');
    expect(() => parseDownload({ eventType: 'install', platform: 'linux' })).toThrowError(/platform/);
  });
});

describe('authentication helpers', () => {
  it('hashes and compares hex digests in constant time', async () => {
    const digest = await sha256Hex('correct horse battery staple');
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(constantTimeHexEqual(digest, digest)).toBe(true);
    expect(constantTimeHexEqual(digest, digest.slice(0, 63) + '0')).toBe(false);
    expect(constantTimeHexEqual(digest, 'short')).toBe(false);
  });
});
