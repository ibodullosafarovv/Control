import { describe, expect, it } from 'vitest';
import { INITIAL_APP_DATA, INITIAL_SETTINGS } from '../src/desktop/services/defaultData';
import {
  encodeFileAsBase64, formatBytes, INSTALLATION_ID_PATTERN, isFeedbackType,
  MAX_SCREENSHOT_BYTES, validateComposer,
} from '../src/desktop/services/feedbackComposer';
import { contracts } from '../services/electron/ipcContracts';
import { feedbackSubmitRequest } from '../services/electron/ipcModels';

const UUID = '11111111-1111-4111-8111-111111111111';

const validDraft = {
  type: 'bug' as const,
  subject: 'Crash on launch',
  description: 'The app closed immediately after opening this morning.',
  contactEmail: '',
};

describe('feedback composer helpers', () => {
  it('validates the fields the renderer is allowed to send', () => {
    expect(validateComposer(validDraft)).toEqual({});
    expect(isFeedbackType('feature')).toBe(true);
    expect(isFeedbackType('private-note')).toBe(false);

    expect(validateComposer({ ...validDraft, type: 'note' as 'bug' })).toHaveProperty('type');
    expect(validateComposer({ ...validDraft, subject: '   ' })).toHaveProperty('subject');
    expect(validateComposer({ ...validDraft, subject: 'x'.repeat(121) })).toHaveProperty('subject');
    expect(validateComposer({ ...validDraft, description: 'too short' })).toHaveProperty('description');
    expect(validateComposer({ ...validDraft, description: 'x'.repeat(10_001) })).toHaveProperty('description');
    expect(validateComposer({ ...validDraft, contactEmail: 'not-an-email' })).toHaveProperty('contactEmail');
    expect(validateComposer({ ...validDraft, contactEmail: 'someone@example.com' })).toEqual({});
  });

  it('rejects oversized, empty, and unsupported attachments', () => {
    const base = { name: 'shot.png', size: 1024, mimeType: 'image/png' };
    expect(validateComposer({ ...validDraft, screenshot: base })).toEqual({});
    expect(validateComposer({ ...validDraft, screenshot: { ...base, size: MAX_SCREENSHOT_BYTES + 1 } }).screenshot)
      .toMatch(/5 MB/);
    expect(validateComposer({ ...validDraft, screenshot: { ...base, size: 0 } })).toHaveProperty('screenshot');
    expect(validateComposer({ ...validDraft, screenshot: { ...base, mimeType: 'application/pdf' } })).toHaveProperty('screenshot');
  });

  it('formats attachment sizes in plain terms', () => {
    expect([0, -1, 512, 1024, 1536, 5 * 1024 * 1024].map(formatBytes))
      .toEqual(['0 B', '0 B', '512 B', '1 KB', '1.5 KB', '5 MB']);
  });

  it('base64-encodes a blob without reading oversized files', async () => {
    const bytes = Uint8Array.from([0, 1, 2, 255]);
    expect(await encodeFileAsBase64(new Blob([bytes]))).toBe('AAEC/w==');

    const huge = {
      size: MAX_SCREENSHOT_BYTES + 1,
      arrayBuffer: async () => { throw new Error('should not be read'); },
    } as unknown as Blob;
    await expect(encodeFileAsBase64(huge)).rejects.toThrow(/larger than 5 MB/);
  });

  it('recognizes only random v4 installation IDs', () => {
    expect(INSTALLATION_ID_PATTERN.test(UUID)).toBe(true);
    expect(INSTALLATION_ID_PATTERN.test('')).toBe(false);
    expect(INSTALLATION_ID_PATTERN.test('machine-serial-123')).toBe(false);
  });
});

describe('feedback defaults and IPC payload guards', () => {
  it('keeps telemetry consent off and the install ID empty by default', () => {
    expect(INITIAL_SETTINGS.feedbackTelemetryConsent).toBe(false);
    expect(INITIAL_SETTINGS.installationId).toBe('');
    expect(INITIAL_SETTINGS.lastTelemetryDate).toBe('');
    // The empty sentinel must still satisfy the persisted-data contract.
    expect(contracts['control:saveData'].accepts([INITIAL_APP_DATA])).toBe(true);
    expect(contracts['control:feedback:installationId'].output('')).toBe(true);
    expect(contracts['control:feedback:installationId'].output('not-a-uuid')).toBe(false);
  });

  it('accepts only whitelisted feedback request keys', () => {
    const request = {
      type: 'bug',
      subject: 'Crash on launch',
      description: 'The app closed immediately after opening this morning.',
      contactEmail: '',
      includeDiagnostics: true,
      theme: 'dark',
      installationId: UUID,
    };
    expect(feedbackSubmitRequest(request)).toBe(true);
    // No identifier is created or required for a report without diagnostics.
    expect(feedbackSubmitRequest({ ...request, includeDiagnostics: false, installationId: '' })).toBe(true);
    expect(feedbackSubmitRequest({ ...request, installationId: '' })).toBe(false);
    expect(feedbackSubmitRequest({ ...request, taskTitles: ['private task'] })).toBe(false);
    expect(feedbackSubmitRequest({ ...request, notes: ['private note'] })).toBe(false);
  });
});
