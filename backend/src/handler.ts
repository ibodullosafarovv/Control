import {
  ValidationError, constantTimeHexEqual, cleanString, installationId, parseBoolean, parseCursor,
  parseDay, parseDownload, parseFeedback, parseLimit, parsePriority, parseQuery, parseStatus,
  parseTelemetry, sha256Hex,
  type FeedbackInput,
} from './validation';

export interface Env {
  DB: D1Database;
  ATTACHMENTS?: R2Bucket;
  ADMIN_TOKEN_HASH: string;
  IP_SALT: string;
  ALLOWED_ORIGINS?: string;
  DATA_RETENTION_DAYS?: string;
  TELEMETRY_RETENTION_DAYS?: string;
  DOWNLOAD_RETENTION_DAYS?: string;
  RATE_LIMIT_WINDOW_SECONDS?: string;
  FEEDBACK_RATE_LIMIT?: string;
  TELEMETRY_RATE_LIMIT?: string;
  DOWNLOAD_RATE_LIMIT?: string;
  MAX_ATTACHMENT_BYTES?: string;
}

type Row = Record<string, string | number | null>;

const DAY_MS = 86_400_000;
const ATTACHMENT_CHUNK_BYTES = 512 * 1024;
const D1_ATTACHMENT_PREFIX = 'd1:';
const iso = (date: Date) => date.toISOString();
const daysAgo = (days: number) => iso(new Date(Date.now() - days * DAY_MS));
const num = (envValue: string | undefined, fallback: number) => {
  const parsed = Number(envValue);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

function failure(error: unknown, cors: Record<string, string> = {}): Response {
  if (error instanceof ValidationError) return json({ error: error.message, field: error.field }, 400, cors);
  console.error('Control Analytics request failed:', error);
  return json({ error: 'Internal server error' }, 500, cors);
}

function withCors(response: Response, cors: Record<string, string>): Response {
  if (!Object.keys(cors).length) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(cors)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(item => item.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Vary': 'Origin',
    };
  }
  // Native clients send no Origin; there is no browser credential to protect.
  return origin ? {} : { 'Access-Control-Allow-Origin': '*' };
}

async function isAdmin(request: Request, env: Env): Promise<{ ok: boolean; hash: string }> {
  const token = request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token || !env.ADMIN_TOKEN_HASH) return { ok: false, hash: '' };
  const hash = await sha256Hex(token);
  return { ok: constantTimeHexEqual(hash, env.ADMIN_TOKEN_HASH.trim().toLowerCase()), hash };
}

async function clientHash(request: Request, env: Env): Promise<string> {
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0] || 'local';
  return sha256Hex(`${env.IP_SALT || ''}:${ip.trim()}`);
}

async function rateLimited(env: Env, key: string, limit: number): Promise<boolean> {
  const window = num(env.RATE_LIMIT_WINDOW_SECONDS, 3600);
  const windowStart = Math.floor(Date.now() / 1000 / window) * window;
  await env.DB.prepare(
    'INSERT OR IGNORE INTO rate_limits (key, window_start, count) VALUES (?, ?, 0)'
  ).bind(key, windowStart).run();
  const result = await env.DB.prepare(
    'UPDATE rate_limits SET count = count + 1 WHERE key = ? AND window_start = ? AND count < ?'
  ).bind(key, windowStart, limit).run();
  return (result.meta?.changes ?? 0) === 0;
}

async function readJson<T>(request: Request, maxBytes = 64_000): Promise<T> {
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw new ValidationError('body', 'Request body is too large');
  try {
    return JSON.parse(new TextDecoder().decode(buffer)) as T;
  } catch {
    throw new ValidationError('body', 'Request body must be valid JSON');
  }
}

async function upsertInstallation(db: D1Database, idHash: string, row: {
  appVersion: string; osVersion: string; arch: string; locale: string;
}): Promise<void> {
  const now = iso(new Date());
  await db.prepare(`
    INSERT INTO installations (installation_id_hash, first_seen_at, last_seen_at, app_version, os_version, arch, locale)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(installation_id_hash) DO UPDATE SET
      last_seen_at = excluded.last_seen_at,
      app_version = CASE WHEN excluded.app_version <> '' THEN excluded.app_version ELSE installations.app_version END,
      os_version = CASE WHEN excluded.os_version <> '' THEN excluded.os_version ELSE installations.os_version END,
      arch = CASE WHEN excluded.arch <> '' THEN excluded.arch ELSE installations.arch END,
      locale = CASE WHEN excluded.locale <> '' THEN excluded.locale ELSE installations.locale END
  `).bind(idHash, now, now, row.appVersion, row.osVersion, row.arch, row.locale).run();
}

async function audit(db: D1Database, action: string, adminHash: string, targetId = '', detail = ''): Promise<void> {
  await db.prepare(
    'INSERT INTO admin_audit (action, target_id, detail, admin_hash, created_at) VALUES (?, ?, ?, ?, ?)'
  ).bind(action, targetId, detail.slice(0, 2000), adminHash, iso(new Date())).run();
}

function reportRow(row: Row): Record<string, unknown> {
  return {
    id: row.id,
    type: row.type,
    subject: row.subject,
    description: row.description,
    contactEmail: row.contact_email ?? '',
    diagnostics: row.diagnostics ? JSON.parse(String(row.diagnostics)) : null,
    status: row.status,
    priority: row.priority,
    internalNotes: row.internal_notes ?? '',
    unread: row.is_read === 0,
    hasAttachment: Boolean(row.attachment_key),
    attachmentName: row.attachment_name ?? '',
    appVersion: row.app_version ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function submitFeedback(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const contentType = request.headers.get('Content-Type') || '';
  let input: FeedbackInput;
  let screenshot: File | null = null;

  if (contentType.includes('multipart/form-data')) {
    const bytes = await request.arrayBuffer();
    const max = num(env.MAX_ATTACHMENT_BYTES, 5_242_880);
    if (bytes.byteLength > max + 64_000) throw new ValidationError('body', 'Upload is too large');
    const form = await new Request(request.url, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: bytes,
    }).formData();
    let diagnostics: unknown = null;
    if (form.get('diagnostics')) {
      try {
        diagnostics = JSON.parse(String(form.get('diagnostics')));
      } catch {
        throw new ValidationError('diagnostics', 'diagnostics must be valid JSON');
      }
    }
    input = parseFeedback({
      type: form.get('type'),
      subject: form.get('subject'),
      description: form.get('description'),
      contactEmail: form.get('contactEmail'),
      appVersion: form.get('appVersion'),
      diagnostics,
    });
    const candidate = form.get('screenshot');
    if (candidate instanceof File && candidate.size > 0) screenshot = candidate;
  } else {
    input = parseFeedback(await readJson(request));
  }

  if (screenshot) {
    const max = num(env.MAX_ATTACHMENT_BYTES, 5_242_880);
    if (screenshot.size > max) throw new ValidationError('screenshot', 'Attachment exceeds the size limit');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(screenshot.type)) {
      throw new ValidationError('screenshot', 'Attachment must be a PNG, JPEG, or WebP image');
    }
  }

  const ip = await clientHash(request, env);
  const idHash = input.diagnostics?.installationId
    ? await sha256Hex(input.diagnostics.installationId)
    : '';
  const limit = num(env.FEEDBACK_RATE_LIMIT, 8);
  if (await rateLimited(env, `feedback:${ip}`, limit)) {
    return json({ error: 'Too many reports. Please try again later.' }, 429, cors);
  }

  const id = crypto.randomUUID();
  const now = iso(new Date());
  let attachmentKey: string | null = null;
  let attachmentName = '';
  let attachmentType = '';
  if (screenshot) {
    const extension = screenshot.type === 'image/png' ? 'png' : screenshot.type === 'image/webp' ? 'webp' : 'jpg';
    attachmentKey = env.ATTACHMENTS
      ? `reports/${id}/${crypto.randomUUID()}.${extension}`
      : D1_ATTACHMENT_PREFIX + id;
    attachmentName = cleanString(screenshot.name, 'screenshot name', 120).slice(0, 120) || `screenshot.${extension}`;
    attachmentType = screenshot.type;
  }

  const insertReport = env.DB.prepare(`
    INSERT INTO reports (
      id, type, subject, description, contact_email, diagnostics, status, priority,
      internal_notes, is_read, attachment_key, attachment_name, attachment_type,
      installation_id_hash, ip_hash, app_version, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'open', 'normal', '', 0, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    id, input.type, input.subject, input.description, input.contactEmail || null,
    input.diagnostics ? JSON.stringify(input.diagnostics) : null,
    attachmentKey, attachmentName || null, attachmentType || null,
    idHash || null, ip, input.appVersion || null, now, now
  );

  if (screenshot && attachmentKey && env.ATTACHMENTS) {
    const bucket = env.ATTACHMENTS;
    await bucket.put(attachmentKey, await screenshot.arrayBuffer(), {
      httpMetadata: { contentType: attachmentType },
      customMetadata: { reportId: id },
    });
    try {
      await insertReport.run();
    } catch (error) {
      await bucket.delete(attachmentKey);
      throw error;
    }
  } else if (screenshot) {
    const bytes = new Uint8Array(await screenshot.arrayBuffer());
    const statements = [insertReport];
    for (let offset = 0; offset < bytes.length; offset += ATTACHMENT_CHUNK_BYTES) {
      const content = bytes.subarray(offset, offset + ATTACHMENT_CHUNK_BYTES).toBase64();
      statements.push(env.DB.prepare(
        'INSERT INTO report_attachment_chunks (report_id, chunk_index, content) VALUES (?, ?, ?)'
      ).bind(id, offset / ATTACHMENT_CHUNK_BYTES, content));
    }
    await env.DB.batch(statements);
  } else {
    await insertReport.run();
  }

  if (idHash) await upsertInstallation(env.DB, idHash, {
    appVersion: input.appVersion,
    osVersion: input.diagnostics?.osVersion || '',
    arch: input.diagnostics?.arch || '',
    locale: input.diagnostics?.locale || '',
  });

  return json({ ok: true, id, createdAt: now }, 201, cors);
}

async function submitTelemetry(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const input = parseTelemetry(await readJson(request, 8_000));
  const idHash = await sha256Hex(input.installationId);
  if (await rateLimited(env, `telemetry:${idHash}`, num(env.TELEMETRY_RATE_LIMIT, 120))) {
    return json({ ok: false, error: 'Rate limited' }, 429, cors);
  }
  const now = iso(new Date());
  await upsertInstallation(env.DB, idHash, {
    appVersion: input.appVersion, osVersion: input.osVersion, arch: input.arch, locale: input.locale,
  });
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO telemetry_events (installation_id_hash, event_type, app_version, os_version, arch, locale, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(idHash, input.eventType, input.appVersion, input.osVersion, input.arch, input.locale, now),
    env.DB.prepare(
      'INSERT INTO activity_events (installation_id_hash, event_type, app_version, created_at) VALUES (?, ?, ?, ?)'
    ).bind(idHash, input.eventType, input.appVersion, now),
  ]);
  return json({ ok: true }, 202, cors);
}

async function submitDownload(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const input = parseDownload(await readJson(request, 8_000));
  const bucketKey = input.installationId || await clientHash(request, env);
  if (await rateLimited(env, `download:${bucketKey}`, num(env.DOWNLOAD_RATE_LIMIT, 60))) {
    return json({ ok: false, error: 'Rate limited' }, 429, cors);
  }
  const idHash = input.installationId ? await sha256Hex(input.installationId) : null;
  await env.DB.prepare(`
    INSERT INTO downloads (event_type, installation_id_hash, app_version, platform, referrer, channel, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).bind(input.eventType, idHash, input.appVersion, input.platform, input.referrer, input.channel, iso(new Date())).run();
  if (input.eventType === 'install' && idHash) {
    await env.DB.prepare(
      'INSERT INTO activity_events (installation_id_hash, event_type, app_version, created_at) VALUES (?, ?, ?, ?)'
    ).bind(idHash, 'install', input.appVersion, iso(new Date())).run().catch(() => undefined);
  }
  return json({ ok: true }, 202, cors);
}

function range(url: URL): { from: string; to: string } {
  const from = parseDay(url.searchParams.get('from'), 'from') || new Date(Date.now() - 30 * DAY_MS).toISOString().slice(0, 10);
  const to = parseDay(url.searchParams.get('to'), 'to') || new Date().toISOString().slice(0, 10);
  return { from: `${from}T00:00:00.000Z`, to: `${to}T23:59:59.999Z` };
}

async function overview(env: Env, url: URL): Promise<Response> {
  const { from, to } = range(url);
  const endTime = Date.parse(to);
  const startOfWindow = (days: number) => iso(new Date(endTime + 1 - days * DAY_MS));
  const [totals, openReports, active, daily, dailyInstalls, recent, reportsByType] = await Promise.all([
    env.DB.prepare(`
      SELECT
        SUM(CASE WHEN event_type = 'request' THEN 1 ELSE 0 END) AS downloads,
        SUM(CASE WHEN event_type = 'install' THEN 1 ELSE 0 END) AS installations
      FROM downloads WHERE created_at BETWEEN ? AND ?
    `).bind(from, to).first<Row>(),
    env.DB.prepare('SELECT COUNT(*) AS count FROM reports WHERE status = ?').bind('open').first<Row>(),
    env.DB.prepare(`
      SELECT
        COUNT(DISTINCT CASE WHEN created_at >= ? THEN installation_id_hash END) AS dau,
        COUNT(DISTINCT CASE WHEN created_at >= ? THEN installation_id_hash END) AS wau,
        COUNT(DISTINCT CASE WHEN created_at >= ? THEN installation_id_hash END) AS mau
      FROM activity_events WHERE created_at BETWEEN ? AND ?
    `).bind(startOfWindow(1), startOfWindow(7), startOfWindow(30), startOfWindow(30), to).first<Row>(),
    env.DB.prepare(`
      SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS events,
        COUNT(DISTINCT installation_id_hash) AS installations
      FROM activity_events WHERE created_at BETWEEN ? AND ? GROUP BY day ORDER BY day ASC
    `).bind(from, to).all<Row>(),
    env.DB.prepare(`
      SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count
      FROM downloads WHERE event_type = 'install' AND created_at BETWEEN ? AND ?
      GROUP BY day ORDER BY day ASC
    `).bind(from, to).all<Row>(),
    env.DB.prepare(`
      SELECT 'report' AS kind, id AS label, created_at AS at FROM reports WHERE created_at BETWEEN ? AND ?
      UNION ALL
      SELECT 'install' AS kind, app_version AS label, created_at AS at FROM downloads
        WHERE event_type = 'install' AND created_at BETWEEN ? AND ?
      ORDER BY at DESC LIMIT 12
    `).bind(from, to, from, to).all<Row>(),
    env.DB.prepare('SELECT type, COUNT(*) AS count FROM reports GROUP BY type').all<Row>(),
  ]);

  return json({
    from, to,
    downloads: Number(totals?.downloads ?? 0),
    installations: Number(totals?.installations ?? 0),
    uniqueInstallations: Number(totals?.installations ?? 0),
    dailyActive: Number(active?.dau ?? 0),
    weeklyActive: Number(active?.wau ?? 0),
    monthlyActive: Number(active?.mau ?? 0),
    openReports: Number(openReports?.count ?? 0),
    activity: (daily.results || []).map(row => ({ day: row.day, events: Number(row.events ?? 0), installations: Number(row.installations ?? 0) })),
    installActivity: (dailyInstalls.results || []).map(row => ({ day: row.day, count: Number(row.count ?? 0) })),
    recent: (recent.results || []).map(row => ({ kind: row.kind, label: row.label ?? '', at: row.at })),
    reportsByType: (reportsByType.results || []).map(row => ({ type: row.type, count: Number(row.count ?? 0) })),
  });
}

async function users(env: Env, url: URL): Promise<Response> {
  const { from, to } = range(url);
  const [totals, versions, os, arch, retention] = await Promise.all([
    env.DB.prepare(`
      SELECT COUNT(*) AS total,
        SUM(CASE WHEN first_seen_at BETWEEN ? AND ? THEN 1 ELSE 0 END) AS newInstallations
      FROM installations
    `).bind(from, to).first<Row>(),
    env.DB.prepare('SELECT app_version AS name, COUNT(*) AS count FROM installations GROUP BY app_version ORDER BY count DESC LIMIT 12').all<Row>(),
    env.DB.prepare('SELECT os_version AS name, COUNT(*) AS count FROM installations GROUP BY os_version ORDER BY count DESC LIMIT 12').all<Row>(),
    env.DB.prepare('SELECT arch AS name, COUNT(*) AS count FROM installations GROUP BY arch ORDER BY count DESC LIMIT 12').all<Row>(),
    env.DB.prepare(`
      SELECT
        COUNT(*) AS cohort,
        SUM(CASE WHEN EXISTS (SELECT 1 FROM activity_events a WHERE a.installation_id_hash = i.installation_id_hash
          AND julianday(a.created_at) > julianday(i.first_seen_at)
          AND julianday(a.created_at) <= julianday(i.first_seen_at) + 1) THEN 1 ELSE 0 END) AS day1,
        SUM(CASE WHEN EXISTS (SELECT 1 FROM activity_events a WHERE a.installation_id_hash = i.installation_id_hash
          AND julianday(a.created_at) > julianday(i.first_seen_at)
          AND julianday(a.created_at) <= julianday(i.first_seen_at) + 7) THEN 1 ELSE 0 END) AS day7,
        SUM(CASE WHEN EXISTS (SELECT 1 FROM activity_events a WHERE a.installation_id_hash = i.installation_id_hash
          AND julianday(a.created_at) > julianday(i.first_seen_at)
          AND julianday(a.created_at) <= julianday(i.first_seen_at) + 30) THEN 1 ELSE 0 END) AS day30
      FROM installations i WHERE i.first_seen_at BETWEEN ? AND ?
    `).bind(from, to).first<Row>(),
  ]);
  const total = Number(totals?.total ?? 0);
  const cohort = Number(retention?.cohort ?? 0);
  const percent = (value: number) => cohort ? Math.round((value / cohort) * 100) : 0;
  return json({
    from, to,
    totalInstallations: total,
    newInstallations: Number(totals?.newInstallations ?? 0),
    returningInstallations: Math.max(0, total - Number(totals?.newInstallations ?? 0)),
    retention: {
      cohort,
      day1: percent(Number(retention?.day1 ?? 0)),
      day7: percent(Number(retention?.day7 ?? 0)),
      day30: percent(Number(retention?.day30 ?? 0)),
    },
    appVersions: (versions.results || []).map(row => ({ name: row.name || 'unknown', count: Number(row.count ?? 0) })),
    macOSVersions: (os.results || []).map(row => ({ name: row.name || 'unknown', count: Number(row.count ?? 0) })),
    architectures: (arch.results || []).map(row => ({ name: row.name || 'unknown', count: Number(row.count ?? 0) })),
  });
}

async function downloads(env: Env, url: URL): Promise<Response> {
  const { from, to } = range(url);
  const limit = parseLimit(url.searchParams.get('limit'), 100, 200);
  const [counts, history, referrers, versions, platforms] = await Promise.all([
    env.DB.prepare(`
      SELECT SUM(CASE WHEN event_type = 'request' THEN 1 ELSE 0 END) AS requests,
        SUM(CASE WHEN event_type = 'install' THEN 1 ELSE 0 END) AS installs
      FROM downloads WHERE created_at BETWEEN ? AND ?
    `).bind(from, to).first<Row>(),
    env.DB.prepare(`
      SELECT event_type, app_version, platform, referrer, channel, created_at
      FROM downloads WHERE created_at BETWEEN ? AND ? ORDER BY created_at DESC LIMIT ?
    `).bind(from, to, limit).all<Row>(),
    env.DB.prepare(`SELECT referrer AS name, COUNT(*) AS count FROM downloads
      WHERE created_at BETWEEN ? AND ? AND referrer <> '' GROUP BY referrer ORDER BY count DESC LIMIT 12`).bind(from, to).all<Row>(),
    env.DB.prepare(`SELECT app_version AS name, COUNT(*) AS count FROM downloads
      WHERE created_at BETWEEN ? AND ? GROUP BY app_version ORDER BY count DESC LIMIT 12`).bind(from, to).all<Row>(),
    env.DB.prepare(`SELECT platform AS name, COUNT(*) AS count FROM downloads
      WHERE created_at BETWEEN ? AND ? GROUP BY platform ORDER BY count DESC`).bind(from, to).all<Row>(),
  ]);
  return json({
    from, to,
    requests: Number(counts?.requests ?? 0),
    confirmedInstalls: Number(counts?.installs ?? 0),
    history: (history.results || []).map(row => ({
      kind: row.event_type, appVersion: row.app_version ?? '', platform: row.platform ?? '',
      referrer: row.referrer ?? '', channel: row.channel ?? '', at: row.created_at,
    })),
    referrers: (referrers.results || []).map(row => ({ name: row.name || 'direct', count: Number(row.count ?? 0) })),
    versions: (versions.results || []).map(row => ({ name: row.name || 'unknown', count: Number(row.count ?? 0) })),
    platforms: (platforms.results || []).map(row => ({ name: row.name || 'unknown', count: Number(row.count ?? 0) })),
  });
}

async function listReports(env: Env, url: URL): Promise<Response> {
  const limit = parseLimit(url.searchParams.get('limit'), 50, 200);
  const status = parseStatus(url.searchParams.get('status'));
  const type = cleanString(url.searchParams.get('type'), 'type', 16);
  const query = parseQuery(url.searchParams.get('q'));
  const sort = cleanString(url.searchParams.get('sort'), 'sort', 20) || 'newest';
  const cursor = parseCursor(url.searchParams.get('cursor'));
  const descending = sort !== 'oldest';
  const direction = descending ? '<' : '>';
  const order = descending ? 'DESC' : 'ASC';

  const clauses: string[] = [];
  const values: unknown[] = [];
  if (status) { clauses.push('status = ?'); values.push(status); }
  if (type) { clauses.push('type = ?'); values.push(type); }
  if (query) {
    // D1 caps LIKE patterns at 50 bytes; report search accepts longer text.
    clauses.push('(instr(lower(subject), lower(?)) > 0 OR instr(lower(description), lower(?)) > 0)');
    values.push(query, query);
  }
  if (cursor) {
    const [cursorAt, cursorId] = cursor.split('|');
    if (cursorAt && cursorId) {
      clauses.push(`(created_at ${direction} ? OR (created_at = ? AND id ${direction} ?))`);
      values.push(cursorAt, cursorAt, cursorId);
    }
  }
  values.push(limit + 1);
  const sql = `SELECT * FROM reports${clauses.length ? ` WHERE ${clauses.join(' AND ')}` : ''}
    ORDER BY created_at ${order}, id ${order} LIMIT ?`;
  const rows = (await env.DB.prepare(sql).bind(...values).all<Row>()).results || [];
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return json({
    items: items.map(reportRow),
    nextCursor: rows.length > limit && last ? `${last.created_at}|${last.id}` : null,
  });
}

async function getReport(env: Env, id: string): Promise<Response> {
  const row = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first<Row>();
  if (!row) return json({ error: 'Report not found' }, 404);
  if (row.is_read === 0) {
    await env.DB.prepare('UPDATE reports SET is_read = 1 WHERE id = ?').bind(id).run();
  }
  return json({ report: { ...reportRow(row), unread: false } });
}

async function patchReport(request: Request, env: Env, id: string, adminHash: string): Promise<Response> {
  const input = await readJson<Record<string, unknown>>(request);
  const status = parseStatus(input.status);
  const priority = parsePriority(input.priority);
  const unread = parseBoolean(input.unread, 'unread');
  const notes = input.internalNotes === undefined ? null : cleanString(input.internalNotes, 'internalNotes', 20_000);
  const existing = await env.DB.prepare('SELECT id FROM reports WHERE id = ?').bind(id).first<Row>();
  if (!existing) return json({ error: 'Report not found' }, 404);
  await env.DB.prepare(`
    UPDATE reports SET
      status = COALESCE(?, status),
      priority = COALESCE(?, priority),
      internal_notes = COALESCE(?, internal_notes),
      is_read = COALESCE(?, is_read),
      updated_at = ?
    WHERE id = ?
  `).bind(status, priority, notes, unread === null ? null : (unread ? 0 : 1), iso(new Date()), id).run();
  await audit(env.DB, 'report.update', adminHash, id, [status && `status=${status}`, priority && `priority=${priority}`, notes !== null && 'notes'].filter(Boolean).join(','));
  return getReport(env, id);
}

async function attachment(env: Env, id: string): Promise<Response> {
  const row = await env.DB.prepare('SELECT attachment_key, attachment_type, attachment_name FROM reports WHERE id = ?').bind(id).first<Row>();
  if (!row?.attachment_key) return json({ error: 'Attachment not found' }, 404);
  const key = String(row.attachment_key);
  let body: Blob | ReadableStream<Uint8Array> | null;
  if (key.startsWith(D1_ATTACHMENT_PREFIX)) {
    const { results } = await env.DB.prepare(
      'SELECT content FROM report_attachment_chunks WHERE report_id = ? ORDER BY chunk_index'
    ).bind(id).all<{ content: string }>();
    body = results.length ? new Blob(results.map(chunk => Uint8Array.fromBase64(chunk.content))) : null;
  } else {
    body = (await env.ATTACHMENTS?.get(key))?.body ?? null;
  }
  if (!body) return json({ error: 'Attachment not found' }, 404);
  return new Response(body, {
    headers: {
      'Content-Type': String(row.attachment_type || 'application/octet-stream'),
      'Content-Disposition': `inline; filename="${String(row.attachment_name || 'attachment').replace(/["\r\n]/g, '')}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function deleteReport(env: Env, id: string, adminHash: string): Promise<Response> {
  const row = await env.DB.prepare('SELECT attachment_key FROM reports WHERE id = ?').bind(id).first<Row>();
  if (!row) return json({ error: 'Report not found' }, 404);
  if (row.attachment_key && !String(row.attachment_key).startsWith(D1_ATTACHMENT_PREFIX)) {
    await env.ATTACHMENTS?.delete(String(row.attachment_key));
  }
  await env.DB.prepare('DELETE FROM reports WHERE id = ?').bind(id).run();
  await audit(env.DB, 'report.delete', adminHash, id);
  return json({ ok: true });
}

async function deleteInstallation(env: Env, id: string, adminHash: string): Promise<Response> {
  const raw = cleanString(id, 'installationId', 36);
  const hash = await sha256Hex(installationId(raw));
  await env.DB.prepare('DELETE FROM installations WHERE installation_id_hash = ?').bind(hash).run();
  await env.DB.prepare('DELETE FROM telemetry_events WHERE installation_id_hash = ?').bind(hash).run();
  await env.DB.prepare('DELETE FROM activity_events WHERE installation_id_hash = ?').bind(hash).run();
  await audit(env.DB, 'installation.delete', adminHash, raw);
  return json({ ok: true });
}

async function runRetention(env: Env, adminHash: string): Promise<Response> {
  const reportCutoff = iso(new Date(Date.now() - num(env.DATA_RETENTION_DAYS, 365) * DAY_MS));
  const telemetryCutoff = iso(new Date(Date.now() - num(env.TELEMETRY_RETENTION_DAYS, 180) * DAY_MS));
  const downloadCutoff = iso(new Date(Date.now() - num(env.DOWNLOAD_RETENTION_DAYS, 365) * DAY_MS));
  const old = await env.DB.prepare('SELECT id, attachment_key FROM reports WHERE created_at < ?').bind(reportCutoff).all<Row>();
  for (const row of old.results || []) {
    if (row.attachment_key && !String(row.attachment_key).startsWith(D1_ATTACHMENT_PREFIX)) {
      await env.ATTACHMENTS?.delete(String(row.attachment_key));
    }
  }
  await env.DB.prepare('DELETE FROM reports WHERE created_at < ?').bind(reportCutoff).run();
  await env.DB.prepare('DELETE FROM telemetry_events WHERE created_at < ?').bind(telemetryCutoff).run();
  await env.DB.prepare('DELETE FROM activity_events WHERE created_at < ?').bind(telemetryCutoff).run();
  await env.DB.prepare('DELETE FROM downloads WHERE created_at < ?').bind(downloadCutoff).run();
  await env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(Math.floor(Date.now() / 1000) - 86_400).run();
  await audit(env.DB, 'retention.run', adminHash, '', `${old.results?.length ?? 0} reports removed`);
  return json({ ok: true, removedReports: old.results?.length ?? 0 });
}

export function createHandler(env: Env) {
  return {
    async fetch(request: Request, _ctx: ExecutionContext): Promise<Response> {
      const cors = corsHeaders(request, env);
      const url = new URL(request.url);
      const path = url.pathname.replace(/\/+$/, '') || '/';
      const method = request.method;

      if (method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      try {
        if (path === '/v1/health' && method === 'GET') {
          return json({ ok: true, service: 'control-analytics', version: 1 }, 200, cors);
        }
        if (path === '/v1/feedback' && method === 'POST') return await submitFeedback(request, env, cors);
        if (path === '/v1/telemetry' && method === 'POST') return await submitTelemetry(request, env, cors);
        if (path === '/v1/downloads' && method === 'POST') return await submitDownload(request, env, cors);

        if (path.startsWith('/v1/admin/')) {
          const admin = await isAdmin(request, env);
          if (!admin.ok) return json({ error: 'Unauthorized' }, 401, cors);
          const adminHeaders = { ...cors };
          const sendAdmin = (response: Response) => withCors(response, adminHeaders);

          if (path === '/v1/admin/session' && method === 'GET') {
            return json({ ok: true, role: 'admin' }, 200, adminHeaders);
          }
          if (path === '/v1/admin/overview' && method === 'GET') return sendAdmin(await overview(env, url));
          if (path === '/v1/admin/users' && method === 'GET') return sendAdmin(await users(env, url));
          if (path === '/v1/admin/downloads' && method === 'GET') return sendAdmin(await downloads(env, url));
          if (path === '/v1/admin/reports' && method === 'GET') return sendAdmin(await listReports(env, url));

          const reportMatch = path.match(/^\/v1\/admin\/reports\/([0-9a-f-]{36})(?:\/(attachment))?$/i);
          if (reportMatch) {
            const [, id, kind] = reportMatch;
            if (kind === 'attachment' && method === 'GET') return sendAdmin(await attachment(env, id));
            if (!kind && method === 'GET') return sendAdmin(await getReport(env, id));
            if (!kind && method === 'PATCH') return sendAdmin(await patchReport(request, env, id, admin.hash));
            if (!kind && method === 'DELETE') return sendAdmin(await deleteReport(env, id, admin.hash));
          }
          const installationMatch = path.match(/^\/v1\/admin\/installations\/([0-9a-f-]{36})$/i);
          if (installationMatch && method === 'DELETE') return sendAdmin(await deleteInstallation(env, installationMatch[1], admin.hash));
          if (path === '/v1/admin/retention/run' && method === 'POST') return sendAdmin(await runRetention(env, admin.hash));
          return json({ error: 'Not found' }, 404, adminHeaders);
        }
        return json({ error: 'Not found' }, 404, cors);
      } catch (error) {
        return failure(error, cors);
      }
    },

    async scheduled(_event: ScheduledEvent, _ctx: ExecutionContext): Promise<void> {
      await runRetention(env, 'scheduler');
    },
  };
}
