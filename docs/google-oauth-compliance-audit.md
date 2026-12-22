# Google OAuth compliance audit (re-audit)

Date: December 3, 2026 · Branch: `compliance/google-oauth` · Scope: `services/electron/`, `src/desktop/`, `src/website/v1`, Privacy Policy, Terms, Guide, Support.
Not in scope: `ControlSwift/` (frozen archive, not shipped), `services/backend/` (reviewed only for telemetry and feedback), and the Google Cloud Console (not accessible to the auditor).

Legend: **PASS** verified in code and covered by a test or direct file evidence · **PARTIAL** implemented with a stated gap · **FAIL** requirement not met · **UNVERIFIED** cannot be confirmed from the repository.
"Fixed" means changed on this branch. Users receive the change only after a release is published.

## Summary

- Fixed in this branch: fail-closed token storage, legacy plaintext token removal with revocation, encryption at rest for Google-derived data and sync state, encrypted account identity, minimized stored Google event payloads, Spazio exclusion, two disconnect actions, widget and export redaction, removal of the account email from diagnostics, in-app disclosure and policy links.
- Still open: Control's own non-Google data in `data.json` and exports is plaintext (disclosed; relies on disk encryption), and the items in "Open items" below.

## Findings by implementation area

| Area | Result | Evidence |
| --- | --- | --- |
| Google sign-in (Control account) | PASS | Identity scopes only `openid email` (`services/electron/google/oauth.ts:226`); verified email required (`oauth.ts:295`); tokens discarded after sign-in (`services/electron/account.ts`). Identity stored encrypted (`account.ts:68-71`); sign-in is refused when the OS cannot encrypt (`account.ts:69`). Legacy plaintext identity migrated on read (`account.ts:30-38`). |
| OAuth flow | PASS | System browser, loopback `127.0.0.1`, PKCE S256, random state validated (`oauth.ts:209-247`). |
| Calendar / Tasks scopes | PASS | `calendar.events`, `calendar.calendarlist.readonly`, `tasks` (`services/electron/google/credentials.ts`), asserted in `tests/googleCompliance.test.ts`. |
| Token storage | PASS (fixed) | Tokens are stored only when encryption is available. `unavailableCipher` sets `refusePlain: true` (`credentials.ts:96-100`); a legacy plaintext token file is deleted and reported for revocation (`credentials.ts:133-138`). Tests: `googleCompliance.test.ts`, `googleSyncService.test.ts`. |
| Token refresh | PASS | `refreshTokens` (`oauth.ts:337`); permanent errors force reconnection. |
| Encryption in transit | PASS | All Google and Control endpoints are `https://`. The only HTTP is the loopback OAuth callback. |
| Encryption at rest, Google-derived events and tasks | PASS (fixed) | Written only to `google-data.json` as an encrypted envelope (`services/electron/store.ts:183-206`, `services/electron/secureJson.ts`). Plaintext Google records found in `data.json` are migrated on unlock (`store.ts:162`). Without encryption nothing Google-derived is written (`store.ts:205`). Unreadable files are never overwritten (`store.ts:150`, `store.ts:159`). Tests: `tests/googleLocalData.test.ts` (26 cases). |
| Encryption at rest, sync state | PASS (fixed) | `SyncStateStore` seals state with the cipher and re-saves legacy plaintext encrypted (`services/electron/google/state.ts:195-222`); refuses plaintext commits when a cipher is set. |
| Encryption at rest, other user data | **FAIL (disclosed)** | Control's own records in `data.json`, exports and backups are plaintext JSON, owner-only (0600). The policy and Settings warn about this. Not Google user data under the policy, but backups include Google-synced items (`SettingsView.tsx:1087` warns). |
| Data minimization | PASS (fixed) | Only `kind`, `eventType` and `taskId` of a Google event are kept (`services/electron/googleLocalData.ts:162-168`, applied at `mapping.ts:356` and on load in `store.ts`). Attendees, organizer, links and attachments are not stored. Google titles copied into notes, blocks and sessions are kept only in the encrypted sidecar. |
| Google-derived data in exports | PASS | Obsidian task export excludes Google tasks (`src/desktop/services/obsidian.ts:148`). Widget snapshot uses generic labels for Google items (`services/electron/widgetBridge.ts:12-13, 184, 267`). Companion and storage export paths reviewed (`services/electron/companion.ts`, `src/desktop/services/storage.ts`): no Google-only fields added. **UNVERIFIED:** full Settings backup contents beyond the warning. |
| Spazio | PASS (fixed) | Google tasks are excluded from lists and candidates and cannot be changed through Spazio, including tasks linked earlier (`src/desktop/services/spazioTasks.ts:28,69`, `src/desktop/App.tsx:941`). Covered by `tests/googleLocalData.test.ts:335-344`. Rule relies on the Google ID prefixes and Google-linked blocks (`src/desktop/services/googleDataScope.ts`). |
| macOS widgets | PASS (fixed) | Google items show "Calendar event" or "Google task" and no mode name (`widgetBridge.ts`). |
| Telemetry | PASS | Opt-in, fixed field whitelist, no Google data (`services/electron/feedback.ts:32-36`). |
| Feedback and diagnostics | PASS (fixed) | Account email removed from copied diagnostics (`services/electron/google/service.ts:354`). Feedback sends only what the user submits. |
| Logging | PARTIAL | Diagnostics log is redacted (`diagnostics.ts:22`) and local. Sync logger writes to console; Google error text could in principle contain event content. **UNVERIFIED** (low risk). |
| Disconnect | PASS (fixed) | Two actions: "Disconnect" (`service.ts:509`, keeps local copies) and "Disconnect and remove local data" (`service.ts:335, 536-549`; also `control:google:removeLocalData`). Both revoke the token at Google (`service.ts:528`) and clear local tokens. Neither deletes anything in Google. Tests: `tests/googleSyncService.test.ts`. |
| Local data removal | PASS (fixed) | Removes Google events and tasks in batches of at most 100, tasks first (`googleLocalData.ts` `localGoogleRemoval`), then sync state and mappings (`state.ts:251`, `service.ts:549`). A standalone "Remove Google data from this device" action is shown when local Google data exists (`SettingsView.tsx:703-736`). |
| Revocation failure handling | PARTIAL | Revocation runs before local tokens are cleared. If Google is offline the token may remain valid at Google until it expires or is revoked from the Google Account page. The UI reports the local result. **UNVERIFIED:** exact error path for a failed revocation request. |
| Locked and unreadable states | PASS | Sync and connect pause with a message when local Google data is locked or unreadable (`service.ts:201, 298, 445, 645`); fields `GoogleSyncStatus.localData` and IPC model `localData` (`ipcModels.ts`). |
| In-app policy links | PASS (fixed) | `GoogleDisclosure.tsx` (`LegalLinks`), Settings → Privacy, fixed-URL IPC `control:legal:open` (`services/electron/legal.ts`). |
| In-app disclosure before consent | PASS (fixed) | Notice beside Connect, Authorize Google Tasks and Continue with Google (`GoogleDisclosure.tsx`), including the Limited Use statement and the encrypted-storage statement. |
| Third-party data access | PASS | Network hosts: Google endpoints and `api.control.ibodullo.dev` only. No analytics, crash reporting or AI SDKs. |
| Backend retention | PASS | Daily cron in `services/backend/wrangler.toml`: feedback 365 days, telemetry 180, downloads 365. **UNVERIFIED:** Cloudflare encryption at rest; the policy makes no claim. |

## Requirement checklist

Sources: Cloud Help 13806988 (policy), Workspace API user data policy, API Services User Data Policy, Cloud Help 13807380 (scope justification). The Google API Terms page was not itemized.

| # | Requirement | Result |
| --- | --- | --- |
| P1 | Policy linked from homepage and in the app | PASS (footer; in-app links added) |
| P2 | Keep current; notify users of changes | PARTIAL: the policy promises notice; there is no in-app change notice |
| P3 | Hosted on a domain you own and have verified | UNVERIFIED: confirm `ibodullo.dev` in Search Console |
| P4 | Clearly the app's own policy | PASS |
| P5 | Plain HTML page | PASS |
| P6 | Responsive URL for the consent screen | PASS (desktop and mobile tests); console field UNVERIFIED |
| P7 | Policy URL differs from homepage | PASS |
| P8 | Policy tied to the app's brand/domain | PASS |
| P9–P10 | Data accessed; how used | PASS |
| P11 | Who receives or can access data | PASS (new section, "Who receives or can access Google user data") |
| P12 | Safeguards | PASS (new section; describes encryption, migration and disconnect behavior, versions after the fix) |
| P13 | Retention | PASS |
| P14 | How to request deletion | PASS |
| P15, P17 | Limited use; no ads, brokers, lending, AI training | PASS |
| P16 | AI/ML statement | PASS (app has no AI features) |
| P18 | Update console URL or reply to the verification email | UNVERIFIED: your action |
| W3 | Public Limited Use statement | PASS |
| W4 | Minimum scopes, requested in context | PARTIAL: first connect requests Calendar and Tasks together. `calendar.events` needs read and write; `tasks` has no narrower write scope. |
| W6 | No permanent copies or databases | PARTIAL: Google-derived records persist locally until the user disconnects with removal or removes local data (disclosed) |
| W10 | No human reading without consent | PASS |
| W12–W14 | In-app disclosure, timing, affirmative consent | PASS. Google's consent screen is the affirmative action. |
| W15 | Help docs on managing and deleting data | PASS (Guide "Google Calendar and Tasks" section, Support page, policy) |
| W16 | Encryption in transit | PASS |
| W17 | Encrypt stored tokens | PASS |
| W17b | Encrypt other stored Google user data | PASS (sidecar, sync state, identity). Other Control data remains plaintext and is disclosed. |
| W18 | Encrypt exports | **FAIL (disclosed)**: exports and backups are plaintext JSON with a warning |
| W19 | Keys in HSM or equivalent | UNVERIFIED: keys are managed by the OS Keychain; no HSM |
| W20 | Prompt-injection protection | N/A (no AI) |
| W21 | ISO 27001 / OWASP practice | UNVERIFIED: IPC input validation exists and is tested; no formal assessment |
| W22 | Restricted-scope CASA assessment | UNVERIFIED: confirm scope classification in the Verification Center |
| W23 | Incident reporting process | UNVERIFIED: no documented process |
| S1 | Client credentials kept confidential | UNVERIFIED: desktop clients embed a secret by design (`resolveClientConfig`); confirm a Desktop-type client |
| S2 | Scopes match consent screen and justification | PASS in code; console UNVERIFIED |

## Tests

- `npx vitest run`: 49 files, 596 passed, 1 skipped (pre-existing). Ran on Linux arm64 after installing the Linux rolldown binding with `--no-save`; `package.json` and the lockfile are unchanged.
- New: `tests/googleLocalData.test.ts` (26 cases: migration, encryption failure, locked and unreadable states, removal batches, Spazio isolation), `tests/googleCompliance.test.ts` (10 cases), and `tests/googleSyncService.test.ts` (16 cases, including refusal and removal).
- `tsc -p tsconfig.json` and `tsc -p electron/tsconfig.build.json`: clean.
- Website: `npm run test:static`, production `npm run build`, and privacy, terms, guide and support render tests (desktop and mobile): see the website run log before release.

## Open items

1. **FAIL (disclosed):** exports and backups are plaintext. Options: encrypt backups, or keep the warning.
2. **PARTIAL:** revocation when offline; confirm the error path.
3. **PARTIAL:** notice of policy changes to users.
4. **PARTIAL:** minimum-scope justification for combined Calendar and Tasks consent.
5. **PARTIAL:** Google-derived records persist until removal (disclosed).
6. **UNVERIFIED:** console items (domain verification, client type, scope classification, CASA, incident process, verification email reply).
7. **UNVERIFIED:** keychain path is tested with a reversible mock, not on a real macOS Keychain; no end-to-end run in the packaged app.
8. **Required before submitting:** publish an app build containing these changes; deploy the website; record the demo video.
