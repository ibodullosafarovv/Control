import type { FeedbackType, ReportPriority, ReportStatus } from '../../../services/backend/src/validation';

export type { FeedbackType, ReportPriority, ReportStatus };

export interface Count { name: string; count: number }
export interface Activity { day: string; events: number; installations: number }
export interface Recent { kind: 'report' | 'install'; label: string; at: string }
export interface Overview {
  downloads: number;
  installations: number;
  dailyActive: number;
  weeklyActive: number;
  monthlyActive: number;
  openReports: number;
  activity: Activity[];
  installActivity: Array<{ day: string; count: number }>;
  recent: Recent[];
  reportsByType: Array<{ type: FeedbackType; count: number }>;
}
export interface Users {
  totalInstallations: number;
  newInstallations: number;
  returningInstallations: number;
  appVersions: Count[];
  macOSVersions: Count[];
  architectures: Count[];
}
export interface Download {
  kind: 'request' | 'install';
  appVersion: string;
  platform: string;
  referrer: string;
  channel: string;
  at: string;
}
export interface Downloads {
  requests: number;
  confirmedInstalls: number;
  history: Download[];
  referrers: Count[];
  versions: Count[];
  platforms: Count[];
}
export interface Report {
  id: string;
  type: FeedbackType;
  subject: string;
  description: string;
  contactEmail: string;
  status: ReportStatus;
  priority: ReportPriority;
  internalNotes: string;
  unread: boolean;
  hasAttachment: boolean;
  appVersion: string;
  createdAt: string;
  updatedAt: string;
}
export interface ReportList { items: Report[]; nextCursor: string | null }
export type ReportUpdates = Pick<Report, 'status' | 'priority' | 'internalNotes'>;

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function assertSuccess(response: Response) {
  if (response.ok) return;
  const body = await response.json().catch(() => ({}));
  const message = response.status === 401
    ? 'Your admin token was rejected. Reconnect with a valid token.'
    : body.error || `Request failed (${response.status})`;
  throw new ApiError(response.status, message);
}

export async function submitReport(form: FormData, signal: AbortSignal) {
  const response = await fetch('/v1/feedback', {
    method: 'POST', body: form, signal, redirect: 'error', credentials: 'omit',
  });
  await assertSuccess(response);
  const result = await response.json();
  if (result.ok !== true || typeof result.id !== 'string') {
    throw new Error('The analytics backend did not confirm receipt.');
  }
}

export function createApi(token: string) {
  async function request(path: string, options: RequestInit = {}) {
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (options.body) headers.set('Content-Type', 'application/json');
    const response = await fetch(`/v1/admin/${path}`, {
      ...options, headers, cache: 'no-store', redirect: 'error', credentials: 'omit',
    });
    await assertSuccess(response);
    return response;
  }

  async function json<T>(path: string, options: RequestInit = {}): Promise<T> {
    const response = await request(path, options);
    if (!response.headers.get('content-type')?.includes('application/json')) {
      throw new Error('The analytics API returned an unexpected response.');
    }
    return response.json();
  }

  return {
    session: (signal: AbortSignal) => json<{ ok: boolean }>('session', { signal }),
    overview: (range: string, signal: AbortSignal) => json<Overview>(`overview?${range}`, { signal }),
    users: (range: string, signal: AbortSignal) => json<Users>(`users?${range}`, { signal }),
    downloads: (range: string, signal: AbortSignal) => json<Downloads>(`downloads?${range}`, { signal }),
    reports: (filters: string, signal: AbortSignal) => json<ReportList>(`reports?${filters}`, { signal }),
    report: (id: string, signal: AbortSignal) => json<{ report: Report }>(`reports/${encodeURIComponent(id)}`, { signal }),
    saveReport: (id: string, updates: ReportUpdates, signal: AbortSignal) =>
      json<{ report: Report }>(`reports/${encodeURIComponent(id)}`, {
        method: 'PATCH', body: JSON.stringify(updates), signal,
      }),
    attachment: async (id: string, signal: AbortSignal) =>
      (await request(`reports/${encodeURIComponent(id)}/attachment`, { signal })).blob(),
  };
}

export type Api = ReturnType<typeof createApi>;

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
export const formatDay = (day: string) => dateFormat.format(new Date(day));
export const number = new Intl.NumberFormat();

export function datesFor(days: number) {
  const now = new Date();
  const dates: string[] = [];
  for (let offset = days - 1; offset >= 0; offset--) {
    const day = new Date(now);
    day.setUTCDate(now.getUTCDate() - offset);
    dates.push(day.toISOString().slice(0, 10));
  }
  return dates;
}

export const reportTypes = { bug: 'Bug report', feature: 'Feature request', general: 'General feedback' };
export const reportStatuses = { open: 'Open', triaged: 'Triaged', in_progress: 'In progress', resolved: 'Resolved', closed: 'Closed' };
export const reportPriorities = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
