# Control Analytics backend

Cloudflare Worker with D1 for analytics, reports, and private screenshot attachments. An optional R2 binding can store screenshots instead. It backs both the in-app feedback composer in Control and the Control Analytics dashboard.

## What is collected

| Endpoint | Data | Privacy rule |
| --- | --- | --- |
| `POST /v1/feedback` | type, subject, description, optional contact email, optional screenshot, **opt-in** sanitized diagnostics | Only whitelisted diagnostic keys are persisted. Task names, notes, browsing history, blocked websites, and calendar contents cannot be submitted: unknown fields are discarded by `src/validation.ts`. |
| `POST /v1/telemetry` | random installation UUID v4, app version, macOS version, architecture, locale, event type | Requires `consent: true`. Never includes task content. |
| `POST /v1/downloads` | request/install event, optional installation UUID, version, platform, referrer **origin only**, channel | Full referrer paths and query strings are discarded. |

Administrative secrets are never embedded in distributed app builds. Clients post public ingestion events without a secret; only `/v1/admin/*` requires a bearer token.

## Endpoints

Public:

- `GET /v1/health`
- `POST /v1/feedback` — JSON or `multipart/form-data` (`type`, `subject`, `description`, `contactEmail`, `appVersion`, `diagnostics` JSON, optional `screenshot` PNG/JPEG/WebP ≤ 5 MB). Returns `{ ok, id, createdAt }`.
- `POST /v1/telemetry` — JSON with explicit consent.
- `POST /v1/downloads` — JSON request/install event.

Admin (`Authorization: Bearer <token>`):

- `GET /v1/admin/session`
- `GET /v1/admin/overview?from=YYYY-MM-DD&to=YYYY-MM-DD`
- `GET /v1/admin/users?from=&to=`
- `GET /v1/admin/downloads?from=&to=&limit=`
- `GET /v1/admin/reports?status=&type=&q=&sort=&limit=&cursor=`
- `GET|PATCH|DELETE /v1/admin/reports/:id`
- `GET /v1/admin/reports/:id/attachment`
- `DELETE /v1/admin/installations/:installationId`
- `POST /v1/admin/retention/run`

PATCH body accepts `status`, `priority`, `unread`, `internalNotes`. Every mutation is written to `admin_audit`.

## Deploy

Prerequisites are Node 20+, a Cloudflare account with D1, and Wrangler.

```bash
cd services/backend
npm ci --prefix ../..                                  # install dashboard dependencies
npm install                                         # install Worker development tools
npx wrangler login

# Apply migrations to the configured D1 database.
npx wrangler d1 migrations apply control-analytics --local
npx wrangler d1 migrations apply control-analytics --remote

# Test and deploy. The production Worker uses the existing D1 binding in wrangler.toml.
npx vitest run tests
npx tsc -p tsconfig.json --noEmit
npm run deploy
```

For a first deployment, generate a random admin token and IP salt with `openssl rand -hex 32` for each. Keep the admin token in a password manager. In a private file outside the repository, set `ADMIN_TOKEN_HASH` to the token's hex SHA-256 and `IP_SALT` to the salt. Run `npm run deploy -- --secrets-file /path/to/private-file` and delete the file once the deployment succeeds. Subsequent deployments reuse the existing Worker secrets. Rotating `IP_SALT` changes the hashes used by rate limits and installation metrics.

The Worker serves the compiled dashboard at `https://api.control.ibodullo.dev/` and the API under `/v1` on that same origin. Control uses this endpoint by default and supports `CONTROL_FEEDBACK_ENDPOINT` for local testing. Configure `ALLOWED_ORIGINS` in `wrangler.toml` for external browser clients. Native clients send no `Origin` header. If you already have screenshots in R2, keep the original bucket configured as the `ATTACHMENTS` binding. Existing D1 screenshots stay readable if you add R2 later.

A daily cron (`0 3 * * *`) calls the `scheduled` handler, which deletes reports, telemetry, activity, downloads, and attachments older than the configured retention windows, and installations not seen for `DATA_RETENTION_DAYS`. Administrators can trigger the same cleanup with `POST /v1/admin/retention/run`. `DELETE /v1/admin/installations/:installationId` handles a privacy request: it deletes the installation with its telemetry, activity and downloads, and removes the installation, network and diagnostics from its reports. The reports' text and contact email stay; delete those reports separately if asked. The audit log records the deletion without the ID.

## Local development

From `services/backend/`, create a local-only token and store its SHA-256 hash and a random IP salt in the ignored `.dev.vars` file.

```bash
TOKEN="$(openssl rand -hex 32)"
printf 'ADMIN_TOKEN_HASH=%s\nIP_SALT=%s\n' \
  "$(printf '%s' "$TOKEN" | shasum -a 256 | cut -d ' ' -f 1)" \
  "$(openssl rand -hex 32)" > .dev.vars
npm run analytics:build --prefix ../..
npm run migrate:local
npm run dev
```

Open the [local dashboard](http://127.0.0.1:8787) and click **Connect backend**. Enter the token you generated. The dashboard reads metrics and reports from the Worker and shows empty states for periods with no events. The token stays in memory until you disconnect or close or reload the page. Activity windows and chart dates use UTC. The round report button next to Settings sends a report and optional screenshot to the same Worker.

For frontend development with hot reload, keep the Worker running on port 8787 and run `npm run analytics:dev` from the repository root. Vite serves the dashboard on port 5174 and proxies `/v1` to Wrangler.

```bash
curl -s http://localhost:8787/v1/health
curl -s -X POST http://localhost:8787/v1/feedback \
  -H 'Content-Type: application/json' \
  -d '{"type":"general","subject":"Hello","description":"First report"}'
```

D1 migrations must be applied with `--local` before `wrangler dev --local` can serve data endpoints. Run `npm test` from the repository root to include the backend tests. Run `npm run typecheck` in `services/backend/` to check the Worker.

## Operational notes

- Rate limits use D1 counters. Every public endpoint has a limit per network (salted hash of the IPv4 address or IPv6 /64) and one for all senders together. Telemetry also has one per installation, but senders choose that ID, so it can't be the only limit. They are intended to deter abuse, not to replace a CDN-level WAF; configure Cloudflare rate limiting at the edge for stronger guarantees.
- Attachments require admin authentication. D1 stores screenshots in chunks and removes the chunks when their report is deleted. With the optional R2 binding, object keys use random UUIDs.
- Retention values are environment variables in `wrangler.toml`; changing them changes both the cron cleanup and the manual endpoint.
- `admin_audit` records admin actions with a hash of the token, not the token itself.
