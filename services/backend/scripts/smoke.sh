#!/usr/bin/env bash
# Local end-to-end smoke test for the Control Analytics Worker.
# Usage: bash scripts/smoke.sh [base-url] [admin-token]
set -euo pipefail

BASE="${1:-http://127.0.0.1:8787}"
TOKEN="${2:-local-admin-token}"
UUID="8f14e45f-ea0a-4f3a-9b0e-2c7a1d5e6f90"
PNG="$(mktemp -t control-analytics-smoke.XXXXXX.png)"
trap 'rm -f "$PNG"' EXIT
# 1x1 transparent PNG.
base64 -D > "$PNG" <<'B64'
iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==
B64

req() {
  local label="$1"; shift
  printf '\n== %s ==\n' "$label"
  curl -sS -w '\nHTTP %{http_code}\n' "$@"
}

req 'health' "$BASE/v1/health"

req 'feedback (valid JSON)' -X POST "$BASE/v1/feedback" \
  -H 'Content-Type: application/json' \
  -d '{"type":"bug","subject":"Smoke test","description":"A report created by the local smoke test.","diagnostics":{"enabled":true,"installationId":"'"$UUID"'","appVersion":"1.0.1","osVersion":"15.2","arch":"arm64","locale":"en-US","theme":"dark"}}'

req 'feedback (invalid type)' -X POST "$BASE/v1/feedback" \
  -H 'Content-Type: application/json' \
  -d '{"type":"spam","subject":"x","description":"y"}'

req 'screenshot upload' -X POST "$BASE/v1/feedback" \
  -F 'type=feature' \
  -F 'subject=Smoke screenshot' \
  -F 'description=Attachment check.' \
  -F "screenshot=@$PNG;type=image/png;filename=smoke.png"

req 'telemetry (consented)' -X POST "$BASE/v1/telemetry" \
  -H 'Content-Type: application/json' \
  -d '{"installationId":"'"$UUID"'","consent":true,"eventType":"active","appVersion":"1.0.1","osVersion":"15.2","arch":"arm64","locale":"en-US"}'

req 'telemetry (no consent)' -X POST "$BASE/v1/telemetry" \
  -H 'Content-Type: application/json' \
  -d '{"installationId":"'"$UUID"'","consent":false,"eventType":"active"}'

req 'download request' -X POST "$BASE/v1/downloads" \
  -H 'Content-Type: application/json' \
  -d '{"eventType":"request","platform":"macos","referrer":"https://example.com/campaign?secret=1","channel":"website","appVersion":"1.0.1"}'

req 'admin session (unauthorized)' "$BASE/v1/admin/session"

req 'admin session (authorized)' "$BASE/v1/admin/session" \
  -H "Authorization: Bearer $TOKEN"

req 'admin reports' "$BASE/v1/admin/reports?limit=5" \
  -H "Authorization: Bearer $TOKEN"

req 'admin overview' "$BASE/v1/admin/overview" \
  -H "Authorization: Bearer $TOKEN"

req 'admin users' "$BASE/v1/admin/users" \
  -H "Authorization: Bearer $TOKEN"

req 'admin downloads' "$BASE/v1/admin/downloads" \
  -H "Authorization: Bearer $TOKEN"

REPORT_ID="$(curl -sS "$BASE/v1/admin/reports?limit=1" -H "Authorization: Bearer $TOKEN" \
  | python3 -c 'import json,sys; items=json.load(sys.stdin).get("items",[]); print(items[0]["id"] if items else "")')"
if [[ -n "$REPORT_ID" ]]; then
  req 'admin report detail' "$BASE/v1/admin/reports/$REPORT_ID" \
    -H "Authorization: Bearer $TOKEN"
  req 'admin attachment' "$BASE/v1/admin/reports/$REPORT_ID/attachment" \
    -H "Authorization: Bearer $TOKEN"
  req 'admin PATCH report' -X PATCH "$BASE/v1/admin/reports/$REPORT_ID" \
    -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d '{"status":"triaged","priority":"high","unread":false,"internalNotes":"Smoke triage"}'
  req 'admin DELETE report' -X DELETE "$BASE/v1/admin/reports/$REPORT_ID" \
    -H "Authorization: Bearer $TOKEN"
fi
