/**
 * Pure input validation for the public ingestion endpoints.
 * Every accepted field is whitelisted: arbitrary client objects are never
 * persisted, which prevents task names, notes, browsing history, blocked
 * websites, or calendar contents from reaching the backend.
 */

export type FeedbackType = 'bug' | 'feature' | 'general';
export type Platform = 'macos' | 'windows' | 'unknown';
export type ReportStatus = 'open' | 'triaged' | 'in_progress' | 'resolved' | 'closed';
export type ReportPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface SanitizedDiagnostics {
  appVersion: string;
  osVersion: string;
  arch: string;
  locale: string;
  theme: string;
  installationId: string;
}

export interface FeedbackInput {
  type: FeedbackType;
  subject: string;
  description: string;
  contactEmail: string;
  diagnostics: SanitizedDiagnostics | null;
  appVersion: string;
}

export interface TelemetryInput {
  installationId: string;
  eventType: 'active' | 'session_start' | 'session_end';
  appVersion: string;
  osVersion: string;
  arch: string;
  locale: string;
}

export interface DownloadInput {
  eventType: 'request' | 'install';
  installationId: string;
  appVersion: string;
  platform: Platform;
  referrer: string;
  channel: string;
}

export class ValidationError extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}

const FEEDBACK_TYPES: FeedbackType[] = ['bug', 'feature', 'general'];
const STATUSES: ReportStatus[] = ['open', 'triaged', 'in_progress', 'resolved', 'closed'];
const PRIORITIES: ReportPriority[] = ['low', 'normal', 'high', 'urgent'];
const PLATFORMS: Platform[] = ['macos', 'windows', 'unknown'];
const TELEMETRY_EVENTS: TelemetryInput['eventType'][] = ['active', 'session_start', 'session_end'];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function field(value: unknown, name: string): Record<string, unknown> | never {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError(name, `${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function cleanString(value: unknown, name: string, max: number, required = false): string {
  if (value === undefined || value === null) {
    if (required) throw new ValidationError(name, `${name} is required`);
    return '';
  }
  if (typeof value !== 'string') throw new ValidationError(name, `${name} must be a string`);
  const result = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (required && result.length === 0) throw new ValidationError(name, `${name} cannot be empty`);
  if (result.length > max) throw new ValidationError(name, `${name} exceeds ${max} characters`);
  return result;
}

export function optionalEmail(value: unknown): string {
  const email = cleanString(value, 'contactEmail', 254);
  if (!email) return '';
  if (!EMAIL.test(email)) throw new ValidationError('contactEmail', 'contactEmail is not a valid address');
  return email;
}

export function installationId(value: unknown, name = 'installationId'): string {
  const id = cleanString(value, name, 36, true);
  if (!UUID_V4.test(id)) throw new ValidationError(name, `${name} must be a UUID v4`);
  return id.toLowerCase();
}

export function sanitizeDiagnostics(value: unknown): SanitizedDiagnostics | null {
  if (value === undefined || value === null || value === false) return null;
  const input = field(value, 'diagnostics');
  if (input.enabled !== true) return null;
  return {
    appVersion: cleanString(input.appVersion, 'diagnostics.appVersion', 40),
    osVersion: cleanString(input.osVersion, 'diagnostics.osVersion', 40),
    arch: cleanString(input.arch, 'diagnostics.arch', 20),
    locale: cleanString(input.locale, 'diagnostics.locale', 40),
    theme: cleanString(input.theme, 'diagnostics.theme', 20),
    installationId: installationId(input.installationId, 'diagnostics.installationId'),
  };
}

export function parseFeedback(value: unknown): FeedbackInput {
  const input = field(value, 'body');
  const type = cleanString(input.type, 'type', 16, true);
  if (!FEEDBACK_TYPES.includes(type as FeedbackType)) {
    throw new ValidationError('type', 'type must be bug, feature, or general');
  }
  return {
    type: type as FeedbackType,
    subject: cleanString(input.subject, 'subject', 120, true),
    description: cleanString(input.description, 'description', 10_000, true),
    contactEmail: optionalEmail(input.contactEmail),
    diagnostics: sanitizeDiagnostics(input.diagnostics),
    appVersion: cleanString(input.appVersion, 'appVersion', 40),
  };
}

export function parseTelemetry(value: unknown): TelemetryInput {
  const input = field(value, 'body');
  if (input.consent !== true) throw new ValidationError('consent', 'Telemetry requires explicit consent');
  const eventType = cleanString(input.eventType, 'eventType', 24, true);
  if (!TELEMETRY_EVENTS.includes(eventType as TelemetryInput['eventType'])) {
    throw new ValidationError('eventType', 'Unsupported telemetry event');
  }
  return {
    installationId: installationId(input.installationId),
    eventType: eventType as TelemetryInput['eventType'],
    appVersion: cleanString(input.appVersion, 'appVersion', 40),
    osVersion: cleanString(input.osVersion, 'osVersion', 40),
    arch: cleanString(input.arch, 'arch', 20),
    locale: cleanString(input.locale, 'locale', 40),
  };
}

export function parseDownload(value: unknown): DownloadInput {
  const input = field(value, 'body');
  const eventType = cleanString(input.eventType, 'eventType', 16, true);
  if (eventType !== 'request' && eventType !== 'install') {
    throw new ValidationError('eventType', 'eventType must be request or install');
  }
  const platform = cleanString(input.platform, 'platform', 16) || 'unknown';
  if (!PLATFORMS.includes(platform as Platform)) {
    throw new ValidationError('platform', 'Unsupported platform');
  }
  // Only an origin is stored: never a full URL with path, query, or fragment.
  let referrer = cleanString(input.referrer, 'referrer', 200);
  if (referrer) {
    try {
      referrer = new URL(referrer).origin.slice(0, 200);
    } catch {
      referrer = '';
    }
  }
  return {
    eventType: eventType as DownloadInput['eventType'],
    installationId: input.installationId ? installationId(input.installationId) : '',
    appVersion: cleanString(input.appVersion, 'appVersion', 40),
    platform: platform as Platform,
    referrer,
    channel: cleanString(input.channel, 'channel', 40),
  };
}

export function parseStatus(value: unknown): ReportStatus | null {
  if (value === null || value === undefined || value === '') return null;
  const status = cleanString(value, 'status', 24);
  if (!STATUSES.includes(status as ReportStatus)) throw new ValidationError('status', 'Unsupported status');
  return status as ReportStatus;
}

export function parsePriority(value: unknown): ReportPriority | null {
  if (value === null || value === undefined || value === '') return null;
  const priority = cleanString(value, 'priority', 24);
  if (!PRIORITIES.includes(priority as ReportPriority)) throw new ValidationError('priority', 'Unsupported priority');
  return priority as ReportPriority;
}

export function parseBoolean(value: unknown, name: string): boolean | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new ValidationError(name, `${name} must be true or false`);
}

/** ISO date (YYYY-MM-DD) used by range filters; bounded to avoid table scans. */
export function parseDay(value: unknown, name: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  const day = cleanString(value, name, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) {
    throw new ValidationError(name, `${name} must be YYYY-MM-DD`);
  }
  return day;
}

export function parseLimit(value: unknown, fallback: number, max = 200): number {
  if (value === null || value === undefined || value === '') return fallback;
  const raw = Number(value);
  if (!Number.isInteger(raw) || raw < 1 || raw > max) throw new ValidationError('limit', `limit must be 1–${max}`);
  return raw;
}

export function parseCursor(value: unknown): string | null {
  const cursor = cleanString(value, 'cursor', 128);
  return cursor || null;
}

export function parseQuery(value: unknown): string {
  return cleanString(value, 'q', 120);
}

/** Constant-time comparison of lowercase hex digests. */
export function constantTimeHexEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function sha256Hex(value: string | ArrayBuffer): Promise<string> {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
