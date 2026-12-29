import { app } from 'electron';
import { randomUUID } from 'crypto';
import * as os from 'os';
import type { FeedbackSubmitRequest, FeedbackSubmitResult, TelemetrySubmitRequest, TelemetrySubmitResult } from '../../src/desktop/types';
import { localStore } from './store';
import { validatedHandle } from './validatedIpc';

/**
 * Public ingestion client. There is no token here by design: only the admin
 * client authenticates. All payloads are built from whitelisted fields.
 */
const DEFAULT_ENDPOINT = 'https://api.control.ibodullo.dev';

/** A screenshot can be 5 MB, which needs a few minutes on a slow connection. */
const SCREENSHOT_TIMEOUT = 180_000;

/** Small, injectable seam so payload construction can be tested offline. */
export type FeedbackFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Public ingestion endpoint with scheme/host validation. */
export function feedbackEndpoint(path: string): string {
  const configured = process.env.CONTROL_FEEDBACK_ENDPOINT || DEFAULT_ENDPOINT;
  try {
    const url = new URL(configured);
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error('bad protocol');
    if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      throw new Error('http is only allowed for local development');
    }
    return new URL(path, `${url.origin}/`).href;
  } catch {
    return new URL(path, `${DEFAULT_ENDPOINT}/`).href;
  }
}

function consentingInstallationId(): string {
  const settings = localStore.get().settings;
  if (settings.feedbackTelemetryConsent !== true || !settings.installationId) return '';
  return settings.installationId;
}

async function errorFrom(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json() as { error?: string };
    if (body?.error && typeof body.error === 'string') return body.error.slice(0, 300);
  } catch { /* keep fallback */ }
  return fallback;
}

export class FeedbackService {
  constructor(private readonly fetchFn: FeedbackFetch = (url, init) => fetch(url, init)) {}

  private async post(url: string, body: BodyInit, headers: Record<string, string>, limit = 12_000): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), limit);
    try {
      return await this.fetchFn(url, { method: 'POST', headers, body, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Random v4 ID created in the main process, never derived from the machine. */
  getInstallationId(): string {
    const data = localStore.get();
    const existing = data.settings.installationId;
    if (existing) return existing;
    const id = randomUUID();
    localStore.save({ ...data, settings: { ...data.settings, installationId: id } });
    return id;
  }

  async submit(request: FeedbackSubmitRequest): Promise<FeedbackSubmitResult> {
    const form = new FormData();
    form.append('type', request.type);
    form.append('subject', request.subject);
    form.append('description', request.description);
    if (request.contactEmail) form.append('contactEmail', request.contactEmail);
    form.append('appVersion', app.getVersion());

    if (request.includeDiagnostics) {
      form.append('diagnostics', JSON.stringify({
        enabled: true,
        appVersion: app.getVersion(),
        osVersion: os.release(),
        arch: process.arch,
        locale: app.getLocale(),
        theme: request.theme,
        installationId: request.installationId,
      }));
    }
    const hasScreenshot = !!(request.screenshotBase64 && request.screenshotMimeType);
    if (request.screenshotBase64 && request.screenshotMimeType) {
      const bytes = Buffer.from(request.screenshotBase64, 'base64');
      if (bytes.length > 5 * 1024 * 1024) {
        return { success: false, error: 'The screenshot is larger than 5 MB.' };
      }
      const extension = request.screenshotMimeType === 'image/png' ? 'png'
        : request.screenshotMimeType === 'image/webp' ? 'webp' : 'jpg';
      // Fixed filename: an attachment must never carry a user/task name.
      form.append('screenshot', new Blob([bytes], { type: request.screenshotMimeType }), `screenshot.${extension}`);
    }

    try {
      const response = await this.post(feedbackEndpoint('/v1/feedback'), form, {}, hasScreenshot ? SCREENSHOT_TIMEOUT : undefined);
      if (!response.ok) {
        return {
          success: false,
          rateLimited: response.status === 429,
          error: await errorFrom(response, `Feedback could not be sent (${response.status}).`),
        };
      }
      const body = await response.json() as { id?: string };
      return { success: true, id: body?.id };
    } catch {
      return { success: false, error: hasScreenshot
        ? 'Feedback could not be sent. Check your connection and try again, or send it without the screenshot.'
        : 'Feedback could not be sent. Check your connection and try again.' };
    }
  }

  /** Opt-in only. Missing consent is a silent no-op, never an error to the user. */
  async submitTelemetry(request: TelemetrySubmitRequest): Promise<TelemetrySubmitResult> {
    const id = consentingInstallationId();
    if (!id || id !== request.installationId) return { success: true };
    try {
      const response = await this.post(feedbackEndpoint('/v1/telemetry'), JSON.stringify({
        installationId: id,
        eventType: request.eventType,
        consent: true,
        appVersion: app.getVersion(),
        osVersion: os.release(),
        arch: process.arch,
        locale: app.getLocale(),
      }), { 'Content-Type': 'application/json' });
      if (!response.ok) return { success: false, error: await errorFrom(response, 'Telemetry was not recorded.') };
      return { success: true };
    } catch {
      return { success: false, error: 'Telemetry was not recorded.' };
    }
  }

  trackUpdateDownload(version: string): void {
    this.trackUpdate('request', version);
  }

  trackUpdateInstall(version: string): void {
    this.trackUpdate('install', version);
  }

  private trackUpdate(eventType: 'request' | 'install', version: string): void {
    const id = consentingInstallationId();
    if (!id) return;
    void this.post(feedbackEndpoint('/v1/downloads'), JSON.stringify({
      eventType,
      installationId: id,
      appVersion: version,
      platform: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'unknown',
      channel: 'electron-updater',
    }), { 'Content-Type': 'application/json' }).catch(() => undefined);
  }

  registerIpc(): void {
    validatedHandle('control:feedback:installationId', () => this.getInstallationId());
    validatedHandle('control:feedback:submit', request => this.submit(request));
    validatedHandle('control:telemetry:submit', request => this.submitTelemetry(request));
  }
}

export const feedbackService = new FeedbackService();
