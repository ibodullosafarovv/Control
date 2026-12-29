/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { clientNetwork, createHandler, type Env } from '../src/handler';
import { sha256Hex } from '../src/validation';

const ctx = {} as ExecutionContext;
const id = (n: number) => `8f14e45f-ea0a-4f3a-9b0e-${String(n).padStart(12, '0')}`;
const migrations = new URL('../migrations/', import.meta.url);

/** The real schema and queries, on an in-memory SQLite database. */
function database(until = '9999') {
  const db = new DatabaseSync(':memory:');
  const migrate = (from: string, to: string) => readdirSync(migrations).sort()
    .filter(name => name > from && name < to).forEach(name => db.exec(readFileSync(new URL(name, migrations), 'utf8')));
  migrate('', until);
  const prepare = (sql: string) => {
    let args: never[] = [];
    const statement = {
      bind(...values: never[]) { args = values; return statement; },
      async all() { return { success: true, results: db.prepare(sql).all(...args) }; },
      async first() { return db.prepare(sql).get(...args) ?? null; },
      async run() { return { success: true, results: [], meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
    };
    return statement;
  };
  const DB = { prepare, batch: async (list: Array<{ run(): Promise<unknown> }>) => { for (const item of list) await item.run(); return []; } };
  return { db, migrate, DB: DB as unknown as D1Database };
}

let store: ReturnType<typeof database>;
let env: Env;
beforeEach(async () => {
  store = database();
  env = { DB: store.DB, ADMIN_TOKEN_HASH: await sha256Hex('token'), IP_SALT: 'salt' };
});
const send = async (path: string, body: unknown, ip = '192.0.2.1') => (await createHandler(env).fetch(new Request(`https://api.example${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: JSON.stringify(body),
}), ctx)).status;
const telemetry = (n: number, ip?: string) => send('/v1/telemetry', { installationId: id(n), consent: true, eventType: 'active' }, ip);
const download = (n: number, ip?: string) => send('/v1/downloads', { installationId: id(n), eventType: 'install', platform: 'macos' }, ip);
const feedback = (n: number, ip?: string) => send('/v1/feedback', {
  type: 'bug', subject: 'Timer', description: 'It stops.', contactEmail: 'sender@example.com',
  diagnostics: { enabled: true, installationId: id(n), appVersion: '1.1.0' },
}, ip);
const count = (table: string) => Number(store.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n);
const everything = () => JSON.stringify(['reports', 'installations', 'activity_events', 'telemetry_events', 'downloads', 'rate_limits', 'admin_audit']
  .map(table => store.db.prepare(`SELECT * FROM ${table}`).all()));

describe('deleting one installation', () => {
  it('leaves nothing that identifies it and touches nobody else', async () => {
    for (const n of [1, 2]) expect([await telemetry(n), await download(n), await feedback(n)]).toEqual([202, 202, 201]);
    const hash = await sha256Hex(id(1));
    expect(everything()).toContain(hash);
    const response = await createHandler(env).fetch(new Request(`https://api.example/v1/admin/installations/${id(1)}`, {
      method: 'DELETE', headers: { Authorization: 'Bearer token' },
    }), ctx);
    expect(response.status).toBe(200);
    expect(everything()).not.toContain(hash);
    expect(everything()).not.toContain(id(1));
    expect([count('installations'), count('telemetry_events'), count('downloads'), count('reports'), count('admin_audit')]).toEqual([1, 1, 1, 2, 1]);
    expect(everything()).toContain(await sha256Hex(id(2)));
  });

  it('cleans IDs kept by older versions', () => {
    const old = database('0004');
    old.db.exec(`INSERT INTO admin_audit (action, target_id, admin_hash, created_at) VALUES ('installation.delete', '${id(1)}', 'h', ''), ('report.delete', 'r1', 'h', '')`);
    old.migrate('0004', '9999');
    expect(old.db.prepare('SELECT target_id FROM admin_audit ORDER BY id').all().map(row => row.target_id)).toEqual(['', 'r1']);
  });

  it('forgets installations that have not been seen for the retention period', async () => {
    await telemetry(1);
    await telemetry(2);
    store.db.prepare("UPDATE installations SET last_seen_at = '2020-01-01T00:00:00.000Z' WHERE installation_id_hash = ?").run(await sha256Hex(id(1)));
    await createHandler(env).scheduled({} as ScheduledEvent, ctx);
    expect(count('installations')).toBe(1);
  });
});

describe('flooding', () => {
  it('stops one network that invents a new ID for every request', async () => {
    Object.assign(env, { TELEMETRY_IP_RATE_LIMIT: '3', DOWNLOAD_RATE_LIMIT: '3' });
    for (const [submit, table] of [[telemetry, 'telemetry_events'], [download, 'downloads']] as const) {
      const statuses = [];
      for (let n = 0; n < 5; n++) statuses.push(await submit(n));
      expect(statuses).toEqual([202, 202, 202, 429, 429]);
      expect(count(table)).toBe(3);
      expect(await submit(9, '192.0.2.2')).toBe(202);
    }
  });

  it('counts all addresses of one IPv6 connection together', async () => {
    env.FEEDBACK_RATE_LIMIT = '1';
    expect(await feedback(1, '2001:db8:1:2::1')).toBe(201);
    expect(await feedback(2, '2001:db8:1:2:ffff::9')).toBe(429);
    expect(await feedback(3, '2001:db8:1:3::1')).toBe(201);
    expect(clientNetwork('2001:DB8::1')).toBe('2001:db8:0:0::/64');
    expect(clientNetwork('::1')).toBe('0:0:0:0::/64');
    expect(clientNetwork('::ffff:192.0.2.7')).toBe('192.0.2.7');
  });

  it('has a limit for everyone together, which a blocked network cannot use up', async () => {
    Object.assign(env, { FEEDBACK_RATE_LIMIT: '1', FEEDBACK_TOTAL_LIMIT: '2' });
    expect([await feedback(1), await feedback(1), await feedback(1)]).toEqual([201, 429, 429]);
    expect(await feedback(2, '192.0.2.2')).toBe(201);
    expect(await feedback(3, '192.0.2.3')).toBe(429);
  });
});
