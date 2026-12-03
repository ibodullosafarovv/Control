# Google OAuth compliance audit

Date: December 3, 2026 · Scope: Electron app (`electron/`, `src/`), `backend/`, website `website/v1`, Privacy Policy, Terms.
Not in scope: `ControlSwift/` (frozen archive, not shipped) and the Google Cloud Console (not accessible to the auditor).

Legend: **PASS** verified in code or by test · **FAIL** requirement not met · **UNVERIFIED** cannot be confirmed from the repository.
"Fixed" means changed on branch `compliance/google-oauth`; it takes effect for users only after a release.

## Why the policy was rejected

The December 2 rejection named two gaps. Both were gaps in the document, not hidden behavior:

1. **Safeguards** were scattered across "Storage and retention". The rewrite adds a dedicated section.
2. **Recipients** were never listed together. The rewrite adds "Who receives or can access Google user data" (Google, you and Control on your device, the macOS widgets, Spazio, files and services you choose, feedback you send, and nobody else).

## Findings by implementation area

| Area | Result | Evidence |
| --- | --- | --- |
| Google sign-in (Control account) | PASS | `electron/account.ts` uses `identityOnly` → scopes `openid email` only (`electron/google/oauth.ts:226`); requires a verified email (`oauth.ts:295`); tokens are discarded (`account.ts:52`) and only `{provider, subject, email}` is saved in `control-account.json`; sign-out removes it (`account.ts:64`). |
| OAuth flow | PASS | System browser (`shell.openExternal`), loopback `127.0.0.1` listener, PKCE S256 and random state (`oauth.ts:209-233`), state validated (`oauth.ts:247`). |
| Calendar / Tasks integration | PASS | Endpoints are `googleapis.com/calendar/v3`, `tasks.googleapis.com/tasks/v1` (documented APIs). Scopes in code equal the documented set (`credentials.ts:53-60`), now asserted by `tests/googleCompliance.test.ts`. |
| Token storage | **FAIL → Fixed** | Before: when `safeStorage` was unavailable, tokens were written unencrypted (`plainCipher`, old `service.ts:103`). Now `unavailableCipher` refuses to store them and ignores any legacy plaintext file (`credentials.ts`, `service.ts`). Tests: `googleCompliance.test.ts`, `googleSyncService.test.ts`. |
| Token refresh | PASS | `refreshTokens` (`oauth.ts:337`); `invalid_grant`/`unauthorized_client` are treated as permanent and force reconnection. |
| Encryption in transit | PASS | Every Google URL is `https://`; feedback endpoint allows `http` only for localhost (`electron/feedback.ts:23`). The only HTTP is the loopback OAuth callback. |
| Encryption at rest, tokens | PASS (after fix) | `safeStorage` (macOS Keychain) in `service.ts:85-105`; file mode 0600 (`safeFiles.ts:35`). |
| Encryption at rest, synced content | **FAIL (disclosed)** | Events and tasks live in plain `data.json` (`electron/store.ts`), owner-only mode, no app-level encryption. Exports are plain JSON. The policy says so. Relies on OS disk encryption. |
| Local workspace storage | PASS | Paths `~/.control-app` / `%APPDATA%\Control` (`platform.ts`); atomic writes. |
| Data minimization | PARTIAL | Imported events keep the full raw Google event, including attendee and organizer details, in `googleRaw` (`mapping.ts:352`). Disclosed in the policy; consider trimming it. |
| Telemetry | PASS | Opt-in (`feedback.ts:32-36`), fixed whitelist of fields, no Google data; backend discards unknown fields (`backend/src/validation.ts`, `backend/README.md`). |
| Feedback | PASS | Only what the user submits; screenshots are user-selected files (`FeedbackComposer.tsx`). Diagnostics sent are device/app info and install ID, not the sync log (`feedback.ts:77-87`). |
| Backend retention | PASS | Daily cron (`backend/wrangler.toml`): feedback 365 days, telemetry 180, downloads 365; admin delete endpoints exist (`handler.ts:537-554`). Not verified: encryption at rest at Cloudflare, so the policy makes no claim. |
| Logging | PASS / UNVERIFIED | Diagnostics log is redacted (`diagnostics.ts:22`) and local. The sync logger writes to the console only; error text from Google could in principle contain event content (UNVERIFIED, low risk). |
| Spazio | PARTIAL | Unix socket in a private directory, mode 0600, owner check (`spazioBridge.ts:87-110`). Google tasks and calendar-sourced tasks are excluded from candidates and cannot be linked (`src/services/spazioTasks.ts:27,66`). **Gap:** a task already linked to Spazio that is later assigned to a Google list stays in Spazio's project list. Disclosed in the policy; fixing it needs a product decision. |
| macOS widgets | PASS | Local snapshot file only (`widgetBridge.ts`); disclosed. |
| Third-party data access | PASS | Network hosts in app code: Google endpoints and `api.control.ibodullo.dev` only. No analytics, crash-reporting or AI SDKs. Updates come from GitHub Releases. |
| Disconnect and revocation | PASS (best effort) | `service.ts:489-512` revokes at Google and deletes `google-tokens.json`. Revocation failures are swallowed, so the UI reports success even if offline. Local copies, mappings and email remain (`state.json`); disclosed. |
| Data deletion | PARTIAL | No in-app "remove synced Google data" control. Steps are in the policy. Recommended feature. |
| In-app policy links | **FAIL → Fixed** | The app had no link to either document. Added `GoogleDisclosure.tsx` (`LegalLinks`), Settings → Privacy, and fixed-URL IPC `control:legal:open` (`electron/legal.ts`; renderer cannot choose a URL). |
| In-app disclosure before consent | **FAIL → Fixed** | The only text was "Sync calendar events and tasks…". Added a notice naming the app, data, uses and the Limited Use statement beside Connect, Authorize Google Tasks and Continue with Google. |

## Requirement checklist

Sources: Cloud Help 13806988 (policy), Workspace API user data policy, API Services User Data Policy, Cloud Help 13807380 (scope justification). The Google API Terms page was not itemized.

| # | Requirement | Result |
| --- | --- | --- |
| P1 | Policy linked from homepage and prominent in the app | PASS (site footer; app fixed) |
| P2 | Keep current; notify users of changes | PARTIAL: the policy promises it; there is no in-app change notice |
| P3 | Hosted on a domain you own and have verified | UNVERIFIED: confirm `ibodullo.dev` in Search Console / the console |
| P4 | Clearly the app's own policy, not a template | PASS |
| P5 | Plain HTML page, no embedded file | PASS |
| P6 | Responsive URL, entered on the consent screen | PASS responsive (desktop and mobile tests); console field UNVERIFIED |
| P7 | Policy URL differs from homepage | PASS |
| P8 | Policy tied to the app's brand/domain | PASS (same domain) |
| P9–P10 | Data accessed; how used | PASS |
| P11 | With whom data is shared | **FAIL → rewritten** (new section) |
| P12 | Safeguards | **FAIL → rewritten** (new section; true for all versions only after the fix ships, so the text names versions after 1.0.1) |
| P13 | Retention | PASS |
| P14 | How to request deletion | PASS |
| P15, P17 | Limited use; no ads, brokers, lending, AI training | PASS |
| P16 | AI/ML statement | PASS (stated; the app has no AI features) |
| P18 | Update the console URL or reply to the review email | UNVERIFIED: your action |
| W3 | Public Limited Use statement | PASS (policy, terms, in-app) |
| W4 | Minimum scopes, requested in context | PARTIAL: first connect asks for Calendar and Tasks together; incremental only for Tasks later. `calendar.events` needs read and write; `tasks` has no narrower write scope. A reviewer may ask. |
| W6 | No permanent copies or databases | PARTIAL: see `googleRaw` |
| W10 | No human reading without consent | PASS (data never leaves the device) |
| W12–W14 | In-app disclosure, timing, affirmative consent | PASS (fixed). The notice is beside the button, not a blocking dialog. Google's own consent screen is the affirmative action. |
| W15 | Help docs on managing and deleting data | PARTIAL: policy and `docs/google-calendar-setup.md` cover it; website Guide and Support pages do not |
| W16 | Encryption in transit | PASS |
| W17 | Encrypt stored tokens | PASS (after fix) |
| W17b/W18 | Encrypt other stored user data and exports | **FAIL (disclosed)** |
| W19 | Keys in an HSM or equivalent | UNVERIFIED: desktop keys are managed by the OS Keychain; no HSM |
| W20 | Prompt-injection protection | N/A (no AI) |
| W21 | ISO 27001 / OWASP practice | UNVERIFIED: IPC input validation exists and is tested; no formal assessment |
| W22 | Restricted-scope CASA assessment | UNVERIFIED: confirm each scope's classification in the Verification Center |
| W23 | Incident reporting process | UNVERIFIED: no documented process |
| S1 | Client credentials kept confidential | UNVERIFIED: desktop clients ship an embedded secret by design (`resolveClientConfig`); confirm it is a Desktop-type client |
| S2 | Scopes match consent screen and justification | PASS in code vs `docs/google-calendar-setup.md`; console UNVERIFIED |

## Tests

- `npx vitest run`: 48 files, 576 passed, 1 skipped (pre-existing).
- `tsc -p tsconfig.json` and `tsc -p tsconfig.electron.json`: clean. ESLint on changed files: clean.
- New: `tests/googleCompliance.test.ts` (fail-closed storage, scope set, revocation, fixed legal URLs, IPC guard, disclosure text) and a refusal test in `tests/googleSyncService.test.ts`.
- Website: `npm run test:static`, production `npm run build`, 22-route and 10-case release tests, privacy/terms render tests (desktop and mobile), guided walkthrough with Stop test (desktop and mobile): all pass.

## Remaining blockers before submitting

1. Release an app build containing these changes. The policy's safeguards and in-app disclosure describe that build.
2. Deploy the website (policy and terms) and keep the console privacy URL `https://control.ibodullo.dev/privacy/`.
3. Verify domain ownership, scope classification and the OAuth client type in the console; reply to the verification email.
4. Decide on the Spazio edge case and on trimming `googleRaw`.
5. Record the demo video showing the in-app notice, the consent screen, a disconnect, and the retained local copy.
6. Confirm `control@ibodullo.dev` is the monitored contact address.
