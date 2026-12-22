# Control desktop performance investigation

Baseline `2667c0beb0a6c7c26f4a61a0a1a8dd921ea658e4`, clean main. Local rollback branch `codex/control-before-perf-2667c0b`. The measurements support targeted reductions in work. They do not establish 100× faster operations, a faster startup, or a safe way to remove 30% of the desktop source. The largest ratio came from a deliberately oversized session. The strongest user-facing result was typing with a long history.

## Measured results

Apple M5, macOS 27.3 arm64, Node 26.14.0, Electron 44.11.6, Playwright 1.67.0-alpha-2026-12-17. Same machine, locked application dependencies, production builds launched from source, isolated UI mode, fresh profiles. Baseline trials preceded candidate trials. Each series started with an empty run excluded from the table, then alternated 5,000 and 100 sessions three times. Cells are medians across three processes per size. Raw [baseline](control-before.jsonl) and [candidate](control-after.jsonl) include every trial.

| Measurement | 100 before | 100 after | 5,000 before | 5,000 after |
|---|---:|---:|---:|---:|
| Launch to Tasks tab visible, ms | 1127 | 1139 | 1135 | 1132 |
| Median key round trip, ms | 1.057 | 0.953 | 2.501 | 0.911 |
| p95 key round trip, ms | 3.461 | 3.889 | 7.080 | 2.833 |
| Renderer task duration, ms | 32.73 | 29.61 | 100.63 | 26.36 |
| Renderer script duration, ms | 14.71 | 13.71 | 87.23 | 12.70 |
| Layout duration, ms | 3.53 | 3.37 | 2.87 | 3.03 |
| Used JS heap, MiB | 11.48 | 9.77 | 11.84 | 11.43 |
| Store inode changed while typing | no | no | no | no |
| New task persisted after Enter | yes | yes | yes | yes |

The 41-character composer workload showed 2.75× lower median key latency and 6.87× less script time with 5,000 sessions. The 100-session p95 increased by 0.43 ms. Large-history layout rose by 0.16 ms. With three trials and scheduler variation, small differences are inconclusive. Treat these as observations, not release thresholds. No evidence of reduced disk writes. Unchanged inode checks for atomic replacement, not every filesystem operation. Enter is checked separately by rereading data.json and matching title and archive size.

The harness times Playwright keyboard calls including automation overhead, without waiting for presentation. CDP Performance deltas measure renderer main-thread work as a CPU proxy, JS execution and layout, not system CPU percentage, React commit counts, frame presentation or GPU activity. Heap is a point sample without forced GC, not process RSS. Launch includes automation startup and excludes first-time binary installation. Test mode disables some native services. No claim about cold installed launch, long-run memory or battery life.

### Domain workloads

Node, TypeScript transpiled to ES2022. Median per-call milliseconds from nine batches after three warmup batches. Deterministic synthetic fixtures, one process per revision. [Baseline](domain-before.txt) and [candidate](domain-after.txt).

| Operation | Before | After | Ratio |
|---|---:|---:|---:|
| Split 53 minutes, 20 completed tasks | 0.00267 | 0.00236 | 1.13× |
| Same, 500 tasks | 1.121 | 0.0804 | 13.9× |
| Same, 2,000 tasks | 18.913 | 0.535 | 35.3× |
| Timeline and per-app usage, 3,000 samples | 0.799 | 0.396 | 2.01× |
| Weekly digest, 5,000 sessions | 1.169 | 0.605 | 1.93× |

The allocation benchmark permutes tasks relative to session order. It measures the equal split only. Thousands of completed tasks in a single session are a scaling probe. The saving at 20 tasks is under one microsecond. Ratios cannot be combined or extrapolated to the whole product.

## Architecture and behavioral inventory

[Behavior inventory](behavior.txt) lists all 635 named cases in the root test run by file, including two new allocation tests. This is an index of recorded contracts. It cannot certify every path through the following features.

| Area | Features and ownership | Evidence and remaining exposure |
|---|---|---|
| Shell | Onboarding, account, workspace tabs, palette, shortcuts, themes, text and motion accessibility, sound, notifications, launch and window state | Navigation and real composer driven. Settings combinations and screen readers untested manually |
| Tasks | Capture, edit, complete, priority groups, drag order, queue, reviews, task settings, mode assignment, progress | Typed and verified persistence. Queue, lifecycle, review and allocation tests |
| Planner | Day grid, scheduling, all-day events, overlap, drag and resize, recurrence/templates, Markdown, automatic execution and conflicts | Grid, scheduling, template and auto-execution tests. No live calendar |
| Focus | Modes and folders, work and breaks, cycles, pauses, skips, recovery, completion, lock and distraction rules, tray, companion and widget | Session flow and blocking tests. No OS restrictions activated. Widget packaged |
| Stats | Daily goals, archive and deletion, heatmap, weekly review, app tracking, attribution and distractions | Keyboard and year selection driven. Synthetic session states and domain comparisons |
| Notes and local data | Notes, folders, quick capture, local snapshots, migration, backup and recovery, encrypted Google sidecar | Notes, storage and migration tests. No live vault or restore |
| Integrations | Google Calendar and Tasks, OAuth, offline sync, Obsidian, Spazio, CLI, macOS haptics, Windows helpers | Mapping, sync, bridge and CLI tests. No real accounts or Windows machine |
| Distribution and support | Software updates, installer, reports, consented telemetry, Worker, analytics, public tour | Local API and installer fixtures, analytics build and web tests. No live release or delivery |

React App and useWorkspaceData own live workspace snapshots and coordinate session transitions. The renderer storage adapter serializes saves and drains pending work around external mutations. The typed preload bridge exposes specific requests and events. Electron validates data, owns the file store, coalesces writes, handles durable commits and mediates privileged integrations. Google credentials and protected data have separate storage and failure handling. The native widget ships alongside Electron. CLI, backend, analytics and website have separate deliverables. The frozen standalone SwiftUI port was excluded.

The top-level snapshot still represents modes and folders, samples, distractions, notes and folders, tasks, sessions, pending Google deletions, active session, settings and plans. No schema, preference, IPC, dependency, sync, privilege, stylesheet or release policy changes. No migration needed. Revert the task commit to roll back. Do not roll back user data.

## Ranked decisions

1. **Task composer, low complexity, moderate invalidation risk.** Every draft edit recalculated local days for the entire session history. Memoize the scalar total by session-array identity, day and time zone. App replaces the array on completion, cancellation, deletion and reset. No global cache. This removes repeated work even when the parent still renders. Future in-place mutations would invalidate this assumption.
2. **Stats, low complexity, low risk.** Use one deduplicated timeline for the strip, usage and count. Keep last-sample-wins and the public usage helper. Parse session dates once in the weekly digest, accumulate both weeks in one pass and retain first-seen ties. Keep local midnight splitting for the heatmap separate from start-day accounting in weekly stats. Share eligibility and local date formatting across consumers. Round the private day map in place.
3. **Completion, moderate complexity, moderate risk.** Replace repeated linear indexOf in sort comparisons with a first-occurrence rank map. For m session IDs and k eligible tasks, ordering now costs expected O(m + k log k) instead of O(m k log k). Both splits share membership and application. Unlisted stamped tasks historically sort first for dwell and last for even shares. Preserve this difference and stable ties.
4. **Archive and planner, unmeasured, moderate to high risk.** History still renders every session row. Capture scroll, keyboard focus, accessibility and delete costs before virtualizing. Calendar overlap placement scans earlier intervals and adjacent lanes. Profile dense clusters before changing span logic. PlannerView spans 2,317 lines and App spans 1,541. Splitting files alone would not remove work.
5. **IPC and disk, unmeasured under saves, high risk.** Whole-snapshot validation and serialization can grow with history. Store writes are already coalesced. Draft typing showed no store replacement. Replacing the snapshot protocol with deltas would require ordering, replay, crash recovery, external merge and durable-acknowledgement proofs. Retain validation and save barriers. Next measure bridge payload bytes, queue wait and flush counts during bulk imports and sync.
6. **Startup and code volume, uncertain benefit.** Both builds emitted the same 688.32 kB icons chunk (180.57 kB gzip). Check actual load and parse cost before restricting dynamic icon selection. Do not delete public helpers, platform adapters or the separate web demo based on graph reachability alone.

## Code size

Tracked desktop production source under src, electron and macos, extensions ts, tsx, css, swift and m, excluding declaration files. Physical lines including comments fell from 41,482 to 41,467, a net 15 lines (0.036%). Nonblank lines fell from 38,289 to 38,275. The root tests grew from 9,429 to 9,445 lines. Benchmarks, documentation and verification skill are separate. Generated assets, build output, dependencies, tests, distribution scripts, CLI, website, backend and analytics contribute zero to the desktop denominator. A 30% cut would require roughly 12,445 lines. No evidence supports that cut with retained behavior.

## Reproduction and checks

Use separate clean checkouts at the baseline and candidate. Install locked dependencies and run npm run build in each. Copy the candidate scripts/performance directory into the baseline checkout. Provide Playwright externally through NODE_PATH, without changing the app lockfile. Use the same local time zone, hardware and binary cache. From each root run

```sh
node scripts/performance/domain.cjs
node scripts/performance/desktop.cjs 0 5000 100 5000 100 5000 100
git ls-files src electron macos | grep -E '\.(tsx?|css|swift|m)$' | grep -v '\.d\.ts$' | xargs cat | awk 'NF{n++}END{print NR,n}'
```

The saved driver also checks the visible submitted title, explicitly resolves Electron and accepts leap-year rolling ranges. A separate empty/100 run passed those checks after cleanup. See the [verification skill](../../.agents/skills/verify-control/SKILL.md).

- Baseline 632 passed, one opt-in skipped. New order tests passed against both versions. Focused progress, activity and review suite 38 passed. Full npm run check passed including lint, typechecks, app and analytics builds. With a local Wrangler Worker and three migrations in a disposable database, 635/635 passed. Worker smoke returned expected success, invalid-input and unauthorized responses.
- A separate deterministic differential check compared allocation, weekly digest and local day maps against archived baseline modules on 2,000 fixtures each in America/New_York and Asia/Tashkent. No differences, including duplicate IDs, missing dates and mixed membership.
- Real Electron tests checked task submission, archive count, ArrowLeft moving seven days and leap-year selection. A temporary Vite page using the real FocusHeatmap showed 0 minutes for empty, paused and excluded, 45 for completed and cancelled, and 45 on February 29, 2020. No component seam shipped.
- Backend 18, Swift CLI 54, installer 39 and documentation 11 passed. Documentation checker passed. Website static and camera-motion checks passed. **Two website tests failed on both revisions** using headless Chrome and Python Playwright 1.66.1. Cursor expected over 100 visible samples at line 15. Walkthrough expected phase 2 after stopping at line 20. Later assertions in those tests remain unverified. No web code or expectations changed.
- Packaged with npm run package:mac -- --arm64 --publish never --config.mac.identity=-. Strict deep codesign verification passed. Both main executable and Electron framework were arm64. Local ad-hoc signature only, no notarization. UI trials used the built source app. Installed bundle behavior, live integrations and exhaustive feature parity remain unverified.
