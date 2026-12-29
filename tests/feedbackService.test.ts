import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedbackFetch } from '../services/electron/feedback';

const UUID = '11111111-1111-4111-8111-111111111111';
const originalEndpoint = process.env.CONTROL_FEEDBACK_ENDPOINT;

const state = vi.hoisted(() => ({
  settings: {
    feedbackTelemetryConsent: true,
    installationId: '11111111-1111-4111-8111-111111111111',
    theme: 'dark',
  } as { feedbackTelemetryConsent?: boolean; installationId?: string; theme?: string },
}));

vi.mock('electron', () => ({
  app: {
    getVersion: () => '1.0.1',
    getLocale: () => 'en-US',
  },
}));
vi.mock('../services/electron/store', () => ({
  localStore: {
    get: () => ({ settings: state.settings }),
    save: (data: { settings: typeof state.settings }) => { state.settings = data.settings; },
  },
}));
vi.mock('../services/electron/validatedIpc', () => ({ validatedHandle: vi.fn() }));

import { FeedbackService, feedbackEndpoint } from '../services/electron/feedback';

function setEndpoint(url?: string): void {
  if (url === undefined) delete process.env.CONTROL_FEEDBACK_ENDPOINT;
  else process.env.CONTROL_FEEDBACK_ENDPOINT = url;
}

interface FetchCall {
  url: string;
  init: RequestInit;
}

function fakeFetch(body: unknown = { id: 'report-1' }, status = 200): { fetch: FeedbackFetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetch: FeedbackFetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return { fetch, calls };
}

const feedbackRequest = {
  type: 'bug' as const,
  subject: 'Crash on launch',
  description: 'The app closed immediately after opening this morning.',
  contactEmail: 'me@example.com',
  includeDiagnostics: false,
  theme: 'dark',
  installationId: UUID,
};

beforeEach(() => {
  state.settings = {
    feedbackTelemetryConsent: true,
    installationId: UUID,
    theme: 'dark',
  };
  setEndpoint(originalEndpoint);
});

afterEach(() => setEndpoint(originalEndpoint));

describe('feedback endpoint validation', () => {
  it('defaults to HTTPS and allows only localhost over HTTP', () => {
    setEndpoint();
    expect(feedbackEndpoint('/v1/feedback')).toBe('https://api.control.ibodullo.dev/v1/feedback');

    setEndpoint('https://ingest.example.test/base');
    expect(feedbackEndpoint('/v1/telemetry')).toBe('https://ingest.example.test/v1/telemetry');

    setEndpoint('http://127.0.0.1:8787');
    expect(feedbackEndpoint('/v1/feedback')).toBe('http://127.0.0.1:8787/v1/feedback');

    setEndpoint('http://example.invalid');
    expect(feedbackEndpoint('/v1/feedback')).toBe('https://api.control.ibodullo.dev/v1/feedback');

    setEndpoint('ftp://localhost');
    expect(feedbackEndpoint('/v1/feedback')).toBe('https://api.control.ibodullo.dev/v1/feedback');
  });
});

describe('FeedbackService payloads', () => {
  it('gives a screenshot more time than a plain message', async () => {
    vi.useFakeTimers();
    try {
      const slow: FeedbackFetch = (_url, init) => new Promise((resolve, reject) => {
        const done = setTimeout(() => resolve(new Response('{"id":"r-1"}')), 60_000);
        init.signal!.addEventListener('abort', () => { clearTimeout(done); reject(new Error('aborted')); });
      });
      const service = new FeedbackService(slow);
      const plain = service.submit(feedbackRequest);
      const withShot = service.submit({ ...feedbackRequest, screenshotBase64: 'cG5n', screenshotMimeType: 'image/png' });
      await vi.advanceTimersByTimeAsync(61_000);
      expect((await plain).success).toBe(false);
      expect(await withShot).toEqual({ success: true, id: 'r-1' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends only whitelisted feedback fields and a fixed attachment name', async () => {
    setEndpoint('https://unit.test');
    const { fetch, calls } = fakeFetch({ id: 'r-42' });
    const result = await new FeedbackService(fetch).submit({
      ...feedbackRequest,
      includeDiagnostics: true,
      screenshotBase64: Buffer.from('png-bytes').toString('base64'),
      screenshotMimeType: 'image/png',
      screenshotName: 'private-task-name.png',
    });

    expect(result).toEqual({ success: true, id: 'r-42' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://unit.test/v1/feedback');
    expect(calls[0].init.method).toBe('POST');

    const form = calls[0].init.body as FormData;
    expect([...form.keys()].sort()).toEqual([
      'appVersion', 'contactEmail', 'description', 'diagnostics', 'screenshot', 'subject', 'type',
    ].sort());
    expect(form.get('subject')).toBe(feedbackRequest.subject);
    expect(form.get('description')).toBe(feedbackRequest.description);
    expect(form.get('type')).toBe('bug');

    const diagnostics = JSON.parse(String(form.get('diagnostics'))) as Record<string, unknown>;
    expect(Object.keys(diagnostics).sort()).toEqual([
      'appVersion', 'arch', 'enabled', 'installationId', 'locale', 'osVersion', 'theme',
    ].sort());
    expect(diagnostics.enabled).toBe(true);
    expect(diagnostics.installationId).toBe(UUID);

    const attachment = form.get('screenshot') as (Blob & { name?: string }) | null;
    expect(attachment).toBeInstanceOf(Blob);
    expect(attachment?.name).toBe('screenshot.png');
    expect(String(form.get('diagnostics'))).not.toContain('private-task-name');
  });

  it('omits diagnostics and empty contact email unless asked', async () => {
    setEndpoint('https://unit.test');
    const { fetch, calls } = fakeFetch();
    await new FeedbackService(fetch).submit({ ...feedbackRequest, contactEmail: '' });
    const form = calls[0].init.body as FormData;
    expect(form.get('diagnostics')).toBeNull();
    expect(form.get('contactEmail')).toBeNull();
  });

  it('reports rate limits and rejects oversized screenshots before a request', async () => {
    setEndpoint('https://unit.test');
    const limited = fakeFetch({ error: 'Slow down' }, 429);
    expect(await new FeedbackService(limited.fetch).submit(feedbackRequest)).toEqual({
      success: false, rateLimited: true, error: 'Slow down',
    });

    const oversized = fakeFetch();
    const result = await new FeedbackService(oversized.fetch).submit({
      ...feedbackRequest,
      screenshotBase64: Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64'),
      screenshotMimeType: 'image/png',
    });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/larger than 5 MB/);
    expect(oversized.calls).toHaveLength(0);
  });

  it('sends no telemetry without consent, and only whitelisted fields with it', async () => {
    setEndpoint('https://unit.test');
    state.settings.feedbackTelemetryConsent = false;
    const muted = fakeFetch();
    expect(await new FeedbackService(muted.fetch).submitTelemetry({ installationId: UUID, eventType: 'active' }))
      .toEqual({ success: true });
    expect(muted.calls).toHaveLength(0);

    state.settings.feedbackTelemetryConsent = true;
    const sent = fakeFetch();
    await new FeedbackService(sent.fetch).submitTelemetry({ installationId: UUID, eventType: 'active' });
    expect(sent.calls[0].url).toBe('https://unit.test/v1/telemetry');
    const body = JSON.parse(String(sent.calls[0].init.body)) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([
      'appVersion', 'arch', 'consent', 'eventType', 'installationId', 'locale', 'osVersion',
    ].sort());
    expect(body.consent).toBe(true);
    expect(body.eventType).toBe('active');
  });

  it('ignores a telemetry request whose ID differs from the consenting install', async () => {
    setEndpoint('https://unit.test');
    const { fetch, calls } = fakeFetch();
    const result = await new FeedbackService(fetch).submitTelemetry({
      installationId: '22222222-2222-4222-8222-222222222222',
      eventType: 'active',
    });
    expect(result).toEqual({ success: true });
    expect(calls).toHaveLength(0);
  });

  it('records the downloaded version as a download request only with consent', async () => {
    setEndpoint('https://unit.test');
    const muted = fakeFetch();
    state.settings.feedbackTelemetryConsent = false;
    new FeedbackService(muted.fetch).trackUpdateDownload('1.0.2');
    await vi.waitFor(() => expect(muted.calls).toHaveLength(0));

    const sent = fakeFetch();
    state.settings.feedbackTelemetryConsent = true;
    new FeedbackService(sent.fetch).trackUpdateDownload('1.0.2');
    await vi.waitFor(() => expect(sent.calls).toHaveLength(1));
    expect(sent.calls[0].url).toBe('https://unit.test/v1/downloads');
    const body = JSON.parse(String(sent.calls[0].init.body)) as Record<string, unknown>;
    expect(body.eventType).toBe('request');
    expect(body.appVersion).toBe('1.0.2');
    expect(body.installationId).toBe(UUID);
  });

  it('records a confirmed running version as an installation event', async () => {
    setEndpoint('https://unit.test');
    const h = fakeFetch();
    state.settings.feedbackTelemetryConsent = true;
    new FeedbackService(h.fetch).trackUpdateInstall('1.0.2');
    await vi.waitFor(() => expect(h.calls).toHaveLength(1));
    expect(JSON.parse(String(h.calls[0].init.body))).toMatchObject({
      eventType: 'install', appVersion: '1.0.2', channel: 'electron-updater',
    });
  });

});

/** Opt-in smoke test: run with CONTROL_FEEDBACK_ENDPOINT=http://127.0.0.1:8787 npm test. */
describe.skipIf(!process.env.CONTROL_FEEDBACK_ENDPOINT)('local worker smoke (opt-in)', () => {
  it('accepts a whitelisted report and consented telemetry through the real fetch', async () => {
    const service = new FeedbackService();
    const result = await service.submit({
      ...feedbackRequest,
      subject: 'Local smoke test',
      description: 'Automated check from the Control feedback client tests.',
      includeDiagnostics: false,
    });
    expect(result.success).toBe(true);

    state.settings.feedbackTelemetryConsent = true;
    state.settings.installationId = UUID;
    const telemetry = await service.submitTelemetry({ installationId: UUID, eventType: 'active' });
    expect(telemetry.success).toBe(true);
  });
});
