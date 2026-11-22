# React → SwiftUI parity ledger

React/Electron remains the behavioral specification. This ledger tracks what the native app actually implements, what is verified, and what still differs. It is a living document; the earlier "milestone" prose was superseded by the current inventory below.

Last updated: 2026-11-15.

## Verification snapshot

- `swift build --disable-sandbox` succeeds; `swift test --disable-sandbox` runs **83 tests, 0 failures**.
- Automated coverage: session rules/transitions/recovery, progress/streak, planner schedule parsing (absolute + flex), companion/purpose protocol, calendar-grid math and overlap layout, ICS export/import, Google sync engine (fake ports: create/update/delete, conflicts, remote deletion, retry/backoff, pagination, token resync, tombstones, mapping/hash/date-suffix).
- **Not** automatically verified: live GUI gestures/accessibility, Safari Automation permission, privileged hosts helper install/expiry, SelfControl, Google OAuth/network, real Obsidian vaults, WidgetKit/app-group install, notifications, signing/notarization.

## Session engine and accounting — implemented

Work/short/long break/chill; 1–1440m work, 0–1440m rest, 1–12 cycles; remaining-task cycles and queue expansion; no trailing break; every-N long breaks; per-task next-phase timing; auto-start preferences; pause totals; skip credits its cycle but only elapsed work; task completion independent of cycle completion; dwell allocation; one summary per session; rounding/<30s and <60s cancellation rules; planner source completes only on the final cycle; paused restart recovery; expired sessions record only persisted work as cancelled/app-restarted.

Known divergence: native resume caps work at the current phase duration after sleep, while React's delayed tick can overcount. This intentional correction avoids false focus credit.

## Enforcement and Shield — implemented, privileged paths pending live checks

Single declarative policy with global off, per-session override, chill/none disabling, pause retention, break rules for apps and websites; app bundle/name enforcement with TERM then KILL; protected-system/self exclusions; Safari all-document hostname checks failing closed on denied Automation; hosts DNS layer with validated domains, idempotent writes, readback, DNS flush; compiled privileged helper with fixed paths, validated lease, root state/lock, original hosts backup, atomic writes, launchd expiry; SelfControl CLI fallback with irreversible-start warning; enforce-before-timer and partial-failure consent.

Remaining: Chrome web-app shared-process exception; app child-process coverage; live validation of helper install/expiry; production signing/notarization and SMAppService packaging.

## Planner — substantially implemented (2026-11-15 update)

Implemented: day/week grid, date navigation, all-day rows, create/edit/delete, kind/mode assignment, completion toggle, move (snapped, 15-minute), **resize both edges**, **cross-day drag**, **drag-create**, **Alt-drag copy**, duplicate, recorded-session overlay, current-time line, mode/layer filters, zoom, Obsidian Markdown day plans, schedule templates (absolute sequential + flex), template CRUD, schedule generation into blocks, and day-schedule section merge.

New this session: a native port of `src/services/calendarGrid.ts` in `ControlCore/CalendarGrid.swift` plus 31 mirror tests, wired into `PlannerView` for:

- Apple/Google-style **overlap columns** (transitive clustering, greedy interval packing, rightward expansion, overnight/point handling).
- **Edge resize** with a 15-minute minimum and snapping.
- **Drag-create** on empty grid cells (opens the editor with the dragged range).
- **Alt-drag copy** that strips Google linkage/timestamps.
- Height capping via `nextSharedHorizon`.

Remaining: pointer/gesture behavior and accessibility need a live GUI pass; DST and overnight geometry are not fully modeled; reminder delivery and template approval/automation are not yet wired to the scheduler.

## Google Calendar — two-way incremental sync implemented, live OAuth unverified

Implemented: OAuth loopback flow with token refresh/revocation, credentials from settings or environment, calendar discovery + selection, and a native port of the Electron sync engine (`electron/google/syncEngine.ts`) in `ControlCore/GoogleSync.swift` behind injectable ports:

- **Reconcile → drain → pull → apply-then-advance-cursors** run order, coalescing one pending operation per `localId`.
- Pagination (`nextPageToken`), incremental `syncToken` persistence, `410`/`400` full-resync fallback, tombstones pruned after 7 days.
- Two-way create/update/delete of mapped events, search-before-insert on `controlBlockId`, `If-Match`/`412` (local wins) conflicts, `404`/`410` remote deletion beats a pending edit, idempotent deletes.
- Retry/backoff with `Retry-After`, permanent vs transient vs auth classification, one refresh-and-retry on `401`.
- Content hashing for change detection, push eligibility (45-day floor or edited after connect), private-property round trip, all-day mapping, Control date-suffix preservation, recurrence fields preserved.
- App adapters: atomic file state at `Application Support/ControlSwift/google-sync/state.json`, `URLSession` API client, planner bridge that persists before advancing cursors, sanitized diagnostics log, calendar picker, 5-minute + focus + debounced-save triggers, disconnect with optional remote-event removal, needs-reauth presentation.

Remaining: live Google OAuth/network verification (all engine coverage uses fake ports; no real account was connected in this environment), and OS-level encryption (Keychain) for the stored OAuth token. Event reminders/colours are stored from Google but not surfaced in the native planner UI. Recurrence is preserved on round trip but new `RRULE`s are not authored in the native planner.

## Obsidian — implemented, watching pending

Implemented: vault selection/containment, individual/consolidated task Markdown sync with stable IDs and frontmatter, checkbox import/export and merge, planner day/template read/write, template CRUD, schedule generation, open-in-Obsidian and reveal.

Missing: automatic file watching/auto-sync, complete legacy folder migration details, and fixture-vault testing against a real vault before production writes. `PlannerMarkdown`/`ObsidianService` should get fixture-vault tests.

## Tasks, notes and modes

- Tasks: creation/edit/delete/complete, timing, cycles, targets, mode assignment, reorder, review grading, persisted cycle progress, scheduling, start linkage.
- Modes: strategies, allowlists/blocklists, timing, enforcement controls, folders, reorder, duplicate, import/export.
- Notes: create/edit/delete, folders, search, mode/task attribution, quick capture, markdown rendering, companion upsert/delete.

Remaining: minor contextual-edit/keyboard parity and any React-only review edge cases.

## History, activity and widgets

- History: heatmap, today/week/digest metrics, insights, session archive, per-session delete, clear all, app-activity timeline, distraction autopsy with one-click block. Residual: explicit count/date filter controls and per-session export (React's HistoryView is mostly matched).
- Activity: 30s app sampling, change-only events, 14-day/3000-sample cap; distraction cap 1000; both normalized on load.
- Widgets: schema-v1 state written every 15s (and at init) to `~/.control-app/widget-state.json` plus container mirror. Missing: signed app-group/WidgetKit installation and live reader verification.

## App shell, settings and lifecycle

Implemented: 13 themes and tokens, responsive layouts, command palette (navigation/theme/quick create), setup wizard/onboarding, settings tabs (General/Appearance/Integrations/Automation/Data), launch-at-login, global quick-note hotkey, menu-bar timer/actions, notifications (with beep fallback outside a bundle), deep links (`control://`), companion/purpose request files, React data import/export, ICS import/export, atomic persistence, single-writer lock, backup/reset.

Missing: signing, notarization, app-bundle/installer packaging, updater, exact synthesized sound set, and a live accessibility/high-contrast/reduced-motion pass.

## Explicit non-goals / deliberate divergence

- Automatic takeover of an active React session is not performed; import is explicit and non-destructive.
- Native resume never credits future cycles after sleep.
- Windows helpers are out of scope for the macOS port.

## Verification commands

```sh
CLANG_MODULE_CACHE_PATH=/private/tmp/control-swift-module-cache swift test --package-path ControlSwift --disable-sandbox
CLANG_MODULE_CACHE_PATH=/private/tmp/control-swift-module-cache swift build --package-path ControlSwift --disable-sandbox
```

Append live GUI/OS results with permissions and limitations stated explicitly. Do not claim production readiness until signing/packaging and live enforcement checks are complete.
