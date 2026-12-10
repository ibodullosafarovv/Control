import { parseDay, parseLimit } from './validation';

const DAY_MS = 86_400_000;

type Count = { count: number };
type Breakdown = Count & { name: string | null };

interface DownloadRow {
  event_type: string;
  app_version: string | null;
  platform: string | null;
  referrer: string | null;
  channel: string | null;
  created_at: string;
}

function breakdown(rows: Breakdown[], fallback: string) {
  return rows.map(row => ({ name: row.name || fallback, count: Number(row.count ?? 0) }));
}

function range(url: URL): { from: string; to: string } {
  const from = parseDay(url.searchParams.get('from'), 'from') || new Date(Date.now() - 30 * DAY_MS).toISOString().slice(0, 10);
  const to = parseDay(url.searchParams.get('to'), 'to') || new Date().toISOString().slice(0, 10);
  return { from: `${from}T00:00:00.000Z`, to: `${to}T23:59:59.999Z` };
}

export async function readOverview(db: D1Database, url: URL) {
  const { from, to } = range(url);
  const endTime = Date.parse(to);
  const startOfWindow = (days: number) => new Date(endTime + 1 - days * DAY_MS).toISOString();
  const [totals, openReports, active, daily, dailyInstalls, recent, reportsByType] = await Promise.all([
    db.prepare(`
      SELECT
        SUM(CASE WHEN event_type = 'request' THEN 1 ELSE 0 END) AS downloads,
        SUM(CASE WHEN event_type = 'install' THEN 1 ELSE 0 END) AS installations
      FROM downloads WHERE created_at BETWEEN ? AND ?
    `).bind(from, to).first<{ downloads: number | null; installations: number | null }>(),
    db.prepare('SELECT COUNT(*) AS count FROM reports WHERE status = ?').bind('open').first<Count>(),
    db.prepare(`
      SELECT
        COUNT(DISTINCT CASE WHEN created_at >= ? THEN installation_id_hash END) AS dau,
        COUNT(DISTINCT CASE WHEN created_at >= ? THEN installation_id_hash END) AS wau,
        COUNT(DISTINCT CASE WHEN created_at >= ? THEN installation_id_hash END) AS mau
      FROM activity_events WHERE created_at BETWEEN ? AND ?
    `).bind(startOfWindow(1), startOfWindow(7), startOfWindow(30), startOfWindow(30), to).first<{ dau: number; wau: number; mau: number }>(),
    db.prepare(`
      SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS events,
        COUNT(DISTINCT installation_id_hash) AS installations
      FROM activity_events WHERE created_at BETWEEN ? AND ? GROUP BY day ORDER BY day ASC
    `).bind(from, to).all<{ day: string; events: number; installations: number }>(),
    db.prepare(`
      SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count
      FROM downloads WHERE event_type = 'install' AND created_at BETWEEN ? AND ?
      GROUP BY day ORDER BY day ASC
    `).bind(from, to).all<Count & { day: string }>(),
    db.prepare(`
      SELECT 'report' AS kind, id AS label, created_at AS at FROM reports WHERE created_at BETWEEN ? AND ?
      UNION ALL
      SELECT 'install' AS kind, app_version AS label, created_at AS at FROM downloads
        WHERE event_type = 'install' AND created_at BETWEEN ? AND ?
      ORDER BY at DESC LIMIT 12
    `).bind(from, to, from, to).all<{ kind: string; label: string | null; at: string }>(),
    db.prepare('SELECT type, COUNT(*) AS count FROM reports GROUP BY type').all<Count & { type: string }>(),
  ]);

  const installations = Number(totals?.installations ?? 0);
  return {
    from, to,
    downloads: Number(totals?.downloads ?? 0),
    installations,
    uniqueInstallations: installations,
    dailyActive: Number(active?.dau ?? 0),
    weeklyActive: Number(active?.wau ?? 0),
    monthlyActive: Number(active?.mau ?? 0),
    openReports: Number(openReports?.count ?? 0),
    activity: daily.results.map(row => ({ day: row.day, events: Number(row.events ?? 0), installations: Number(row.installations ?? 0) })),
    installActivity: dailyInstalls.results.map(row => ({ day: row.day, count: Number(row.count ?? 0) })),
    recent: recent.results.map(row => ({ kind: row.kind, label: row.label ?? '', at: row.at })),
    reportsByType: reportsByType.results.map(row => ({ type: row.type, count: Number(row.count ?? 0) })),
  };
}

export async function readUsers(db: D1Database, url: URL) {
  const { from, to } = range(url);
  const [totals, versions, os, arch, retention] = await Promise.all([
    db.prepare(`
      SELECT COUNT(*) AS total,
        SUM(CASE WHEN first_seen_at BETWEEN ? AND ? THEN 1 ELSE 0 END) AS newInstallations
      FROM installations
    `).bind(from, to).first<{ total: number; newInstallations: number | null }>(),
    db.prepare('SELECT app_version AS name, COUNT(*) AS count FROM installations GROUP BY app_version ORDER BY count DESC LIMIT 12').all<Breakdown>(),
    db.prepare('SELECT os_version AS name, COUNT(*) AS count FROM installations GROUP BY os_version ORDER BY count DESC LIMIT 12').all<Breakdown>(),
    db.prepare('SELECT arch AS name, COUNT(*) AS count FROM installations GROUP BY arch ORDER BY count DESC LIMIT 12').all<Breakdown>(),
    db.prepare(`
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
    `).bind(from, to).first<{ cohort: number; day1: number | null; day7: number | null; day30: number | null }>(),
  ]);
  const total = Number(totals?.total ?? 0);
  const newInstallations = Number(totals?.newInstallations ?? 0);
  const cohort = Number(retention?.cohort ?? 0);
  const percent = (value: number) => cohort ? Math.round((value / cohort) * 100) : 0;
  return {
    from, to,
    totalInstallations: total,
    newInstallations,
    returningInstallations: Math.max(0, total - newInstallations),
    retention: {
      cohort,
      day1: percent(Number(retention?.day1 ?? 0)),
      day7: percent(Number(retention?.day7 ?? 0)),
      day30: percent(Number(retention?.day30 ?? 0)),
    },
    appVersions: breakdown(versions.results, 'unknown'),
    macOSVersions: breakdown(os.results, 'unknown'),
    architectures: breakdown(arch.results, 'unknown'),
  };
}

export async function readDownloads(db: D1Database, url: URL) {
  const { from, to } = range(url);
  const limit = parseLimit(url.searchParams.get('limit'), 100, 200);
  const [counts, history, referrers, versions, platforms] = await Promise.all([
    db.prepare(`
      SELECT SUM(CASE WHEN event_type = 'request' THEN 1 ELSE 0 END) AS requests,
        SUM(CASE WHEN event_type = 'install' THEN 1 ELSE 0 END) AS installs
      FROM downloads WHERE created_at BETWEEN ? AND ?
    `).bind(from, to).first<{ requests: number | null; installs: number | null }>(),
    db.prepare(`
      SELECT event_type, app_version, platform, referrer, channel, created_at
      FROM downloads WHERE created_at BETWEEN ? AND ? ORDER BY created_at DESC LIMIT ?
    `).bind(from, to, limit).all<DownloadRow>(),
    db.prepare(`SELECT referrer AS name, COUNT(*) AS count FROM downloads
      WHERE created_at BETWEEN ? AND ? AND referrer <> '' GROUP BY referrer ORDER BY count DESC LIMIT 12`).bind(from, to).all<Breakdown>(),
    db.prepare(`SELECT app_version AS name, COUNT(*) AS count FROM downloads
      WHERE created_at BETWEEN ? AND ? GROUP BY app_version ORDER BY count DESC LIMIT 12`).bind(from, to).all<Breakdown>(),
    db.prepare(`SELECT platform AS name, COUNT(*) AS count FROM downloads
      WHERE created_at BETWEEN ? AND ? GROUP BY platform ORDER BY count DESC`).bind(from, to).all<Breakdown>(),
  ]);
  return {
    from, to,
    requests: Number(counts?.requests ?? 0),
    confirmedInstalls: Number(counts?.installs ?? 0),
    history: history.results.map(row => ({
      kind: row.event_type, appVersion: row.app_version ?? '', platform: row.platform ?? '',
      referrer: row.referrer ?? '', channel: row.channel ?? '', at: row.created_at,
    })),
    referrers: breakdown(referrers.results, 'direct'),
    versions: breakdown(versions.results, 'unknown'),
    platforms: breakdown(platforms.results, 'unknown'),
  };
}
