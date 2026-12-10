import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandler, type Env } from '../src/handler';
import { sha256Hex } from '../src/validation';

const UUID = '8f14e45f-ea0a-4f3a-9b0e-2c7a1d5e6f90';

interface FakeOptions {
  rateLimited?: boolean;
  adminToken?: string;
  reportRow?: Record<string, unknown>;
  attachmentBytes?: Uint8Array;
  attachmentPuts?: Array<{ key: string; size: number }>;
}

function fakeEnv(options: FakeOptions = {}): Env {
  const statement = (sql: string) => ({
    bind() { return this; },
    async all() { return { success: true, results: [] }; },
    async first() { return options.reportRow ?? null; },
    async run() {
      const isRateUpdate = sql.includes('UPDATE rate_limits');
      return { success: true, results: [], meta: { changes: isRateUpdate && options.rateLimited ? 0 : 1 } };
    },
  });
  const db = {
    prepare: statement as unknown as D1Database['prepare'],
    batch: (async () => []) as unknown as D1Database['batch'],
    exec: (async () => undefined) as unknown as D1Database['exec'],
  };
  const bucket = {
    put: async (key: string, value: ArrayBuffer | ArrayBufferView | ReadableStream) => {
      const size = value instanceof ArrayBuffer ? value.byteLength
        : 'byteLength' in value ? value.byteLength : 0;
      options.attachmentPuts?.push({ key, size });
    },
    get: async () => options.attachmentBytes ? {
      body: new Blob([new Uint8Array(options.attachmentBytes).buffer as ArrayBuffer]).stream() as unknown as ReadableStream<Uint8Array>,
      size: options.attachmentBytes.length,
      uploaded: new Date(),
    } : null,
    delete: async () => undefined,
    list: async () => ({ objects: [] }),
  } as unknown as R2Bucket;
  return {
    DB: db as D1Database,
    ATTACHMENTS: bucket,
    ADMIN_TOKEN_HASH: '', // replaced below once the digest resolves
    IP_SALT: 'test-salt',
    FEEDBACK_RATE_LIMIT: '8',
  } as Env & { ADMIN_TOKEN_HASH: string };
}

async function envWithAdmin(options: FakeOptions = {}): Promise<Env> {
  const env = fakeEnv(options);
  env.ADMIN_TOKEN_HASH = options.adminToken ? await sha256Hex(options.adminToken) : '';
  return env;
}

const request = (path: string, init?: RequestInit) => new Request(`https://analytics.example.com${path}`, init);

/** Minimal stateful D1 double that implements the composite rate-limit key. */
function statefulRateLimitEnv(): Env {
  const counters = new Map<string, number>();
  const statement = (sql: string) => {
    let args: unknown[] = [];
    const api = {
      bind(...values: unknown[]) { args = values; return api; },
      async all() { return { success: true, results: [] }; },
      async first() { return null; },
      async run() {
        if (sql.includes('INSERT OR IGNORE INTO rate_limits')) {
          const key = `${String(args[0])}|${String(args[1])}`;
          if (!counters.has(key)) counters.set(key, Number(args[2] ?? 0));
          return { success: true, results: [], meta: { changes: 1 } };
        }
        if (sql.includes('UPDATE rate_limits SET count')) {
          const key = `${String(args[0])}|${String(args[1])}`;
          const current = counters.get(key);
          if (current === undefined || current >= Number(args[2])) {
            return { success: true, results: [], meta: { changes: 0 } };
          }
          counters.set(key, current + 1);
          return { success: true, results: [], meta: { changes: 1 } };
        }
        return { success: true, results: [], meta: { changes: 1 } };
      },
    };
    return api;
  };
  return {
    DB: {
      prepare: statement as unknown as D1Database['prepare'],
      batch: (async () => []) as unknown as D1Database['batch'],
      exec: (async () => undefined) as unknown as D1Database['exec'],
    } as D1Database,
    ATTACHMENTS: {
      put: async () => undefined,
      get: async () => null,
      delete: async () => undefined,
      list: async () => ({ objects: [] }),
    } as unknown as R2Bucket,
    ADMIN_TOKEN_HASH: '',
    IP_SALT: 'test-salt',
    FEEDBACK_RATE_LIMIT: '1',
  } as Env;
}

afterEach(() => vi.restoreAllMocks());

describe('worker routing and validation', () => {
  it('reports health without a database', async () => {
    const handler = createHandler(fakeEnv());
    const response = await handler.fetch(request('/v1/health'), {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, service: 'control-analytics' });
  });

  it('rejects malformed feedback before touching storage', async () => {
    const handler = createHandler(fakeEnv());
    const response = await handler.fetch(request('/v1/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'unknown', subject: 'x', description: 'y' }),
    }), {} as ExecutionContext);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ field: 'type' });
  });

  it('rejects telemetry without consent', async () => {
    const handler = createHandler(fakeEnv());
    const response = await handler.fetch(request('/v1/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ installationId: UUID, consent: false, eventType: 'active' }),
    }), {} as ExecutionContext);
    expect(response.status).toBe(400);
  });

  it('returns 429 when the rate limit is exhausted', async () => {
    const handler = createHandler(fakeEnv({ rateLimited: true }));
    const response = await handler.fetch(request('/v1/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'general', subject: 'Hello', description: 'A valid report.' }),
    }), {} as ExecutionContext);
    expect(response.status).toBe(429);
  });

  it('accepts a valid report and returns an id', async () => {
    const handler = createHandler(fakeEnv());
    const response = await handler.fetch(request('/v1/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Origin': 'https://controlapp.dev' },
      body: JSON.stringify({
        type: 'bug', subject: 'Timer issue', description: 'Details.',
        diagnostics: { enabled: true, installationId: UUID, appVersion: '1.0.1' },
      }),
    }), {} as ExecutionContext);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ ok: true });
  });

  it('requires admin authentication and honors it', async () => {
    const env = await envWithAdmin({ adminToken: 'a-very-secret-token' });
    const handler = createHandler(env);
    const unauthorized = await handler.fetch(request('/v1/admin/session'), {} as ExecutionContext);
    expect(unauthorized.status).toBe(401);
    const authorized = await handler.fetch(request('/v1/admin/session', {
      headers: { Authorization: 'Bearer a-very-secret-token' },
    }), {} as ExecutionContext);
    expect(authorized.status).toBe(200);
    expect(await authorized.json()).toMatchObject({ ok: true, role: 'admin' });
  });

  it('projects overview counts through the authenticated JSON API', async () => {
    const handler = createHandler(await envWithAdmin({
      adminToken: 'test-token',
      reportRow: { downloads: 7, installations: 3, count: 2, dau: 1, wau: 3, mau: 4 },
    }));
    const response = await handler.fetch(request('/v1/admin/overview?from=2026-01-01&to=2026-01-07', {
      headers: { Authorization: 'Bearer test-token' },
    }), {} as ExecutionContext);

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({
      from: '2026-01-01T00:00:00.000Z', to: '2026-01-07T23:59:59.999Z',
      downloads: 7, installations: 3, uniqueInstallations: 3,
      openReports: 2, dailyActive: 1, weeklyActive: 3, monthlyActive: 4,
      activity: [], installActivity: [], recent: [], reportsByType: [],
    });
  });

  it('binds a full-length report search as a literal case-insensitive substring', async () => {
    const env = await envWithAdmin({ adminToken: 'token' });
    const statement = env.DB.prepare('');
    const bind = vi.spyOn(statement, 'bind');
    const prepare = vi.spyOn(env.DB, 'prepare').mockReturnValue(statement);
    const query = 'The app closes before a report with a long subject can be submitted'.padEnd(120, '%');
    const response = await createHandler(env).fetch(request(`/v1/admin/reports?q=${encodeURIComponent(query)}`, {
      headers: { Authorization: 'Bearer token' },
    }), {} as ExecutionContext);

    expect(response.status).toBe(200);
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining(
      'instr(lower(subject), lower(?)) > 0 OR instr(lower(description), lower(?)) > 0',
    ));
    expect(bind).toHaveBeenCalledWith(query, query, 51);
  });

  it('serves an attachment only through the admin API', async () => {
    const env = await envWithAdmin({
      adminToken: 'token',
      reportRow: { attachment_key: 'reports/x.png', attachment_type: 'image/png', attachment_name: 'shot.png' },
      attachmentBytes: new Uint8Array([1, 2, 3]),
    });
    const handler = createHandler(env);
    const id = UUID;
    const noAuth = await handler.fetch(request(`/v1/admin/reports/${id}/attachment`), {} as ExecutionContext);
    expect(noAuth.status).toBe(401);
    const response = await handler.fetch(request(`/v1/admin/reports/${id}/attachment`, {
      headers: { Authorization: 'Bearer token' },
    }), {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/png');
  });

  it('stores an uploaded screenshot in private R2 storage', async () => {
    const attachmentPuts: Array<{ key: string; size: number }> = [];
    const handler = createHandler(fakeEnv({ attachmentPuts }));
    const form = new FormData();
    form.set('type', 'bug');
    form.set('subject', 'Screenshot issue');
    form.set('description', 'See attached.');
    form.set('screenshot', new File([new Uint8Array([1, 2, 3])], 'shot.png', { type: 'image/png' }));
    const response = await handler.fetch(request('/v1/feedback', { method: 'POST', body: form }), {} as ExecutionContext);
    expect(response.status).toBe(201);
    expect(attachmentPuts).toHaveLength(1);
    expect(attachmentPuts[0].key).toMatch(/^reports\/[0-9a-f-]+\/[0-9a-f-]+\.png$/);
    expect(attachmentPuts[0].size).toBe(3);
  });

  it('resets the feedback rate limit at the next window', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const handler = createHandler(statefulRateLimitEnv());
    const body = JSON.stringify({ type: 'general', subject: 'Hello', description: 'A valid report.' });
    const submit = () => handler.fetch(request('/v1/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    }), {} as ExecutionContext);

    expect((await submit()).status).toBe(201);
    expect((await submit()).status).toBe(429);
    now.mockReturnValue(1_700_000_000_000 + 3_600_000);
    expect((await submit()).status).toBe(201);
  });
});
