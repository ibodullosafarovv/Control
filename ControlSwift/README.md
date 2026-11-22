# Control Swift

Native macOS port of Control, using SwiftUI, AppKit, Foundation, and a small `ControlCore` library for UI-independent logic. Requires macOS 13+ and the Xcode toolchain. React/Electron remains the behavioral specification; this build is not yet a signed, production replacement.

## Build and test

```sh
cd ControlSwift
swift build --disable-sandbox
swift test --disable-sandbox
swift run
```

Automated verification: `swift build` succeeds and **60 XCTest cases pass** (`ControlCoreTests`). Live GUI, OS-permission, helpers, Google OAuth, and WidgetKit checks are still manual and are tracked in [PARITY.md](PARITY.md).

## Data

Native data lives at `~/Library/Application Support/ControlSwift/data.json` (override with `CONTROL_SWIFT_DATA_DIR`). Writes are atomic and serialized; malformed data blocks writes instead of being overwritten.

React data lives at `~/.control-app/data.json`. Settings → Data can:

- **Import React data** — merge a chosen snapshot (matching native IDs win), with a backup and the full source snapshot retained.
- **Export React data** — write a React-readable `data.json` (with backup) for the Electron app.
- **Import / export ICS**, and reset native data.

The React source file is never modified, and importing does not activate integrations or adopt a live React session.

## Current feature set

- Persistent multi-cycle timer (work/short/long break/chill), pause, skip, remaining-task cycles, no trailing break, restart recovery, one history row per run.
- Mode-based enforcement: app blocklists/allowlists, Safari host verification, hosts/DNS layer, SelfControl fallback, optional privileged helper with lease expiry.
- Planner: day/week grid with all-day rows, recorded-session overlay, now line, overlap columns, move, resize both edges, drag-create, Alt-drag copy, cross-day drag, duplicate, complete, delete; Markdown day plans and schedule templates in an Obsidian vault.
- Tasks with timing, cycles, targets, reorder, review grading; modes with folders/reorder; notes with folders, search, attribution.
- History & stats: heatmap, weekly digest, insights, app-activity timeline, distraction autopsy with one-click blocking, session archive with delete/clear.
- Integrations: Google Calendar OAuth + sync, Obsidian task sync + planner Markdown, ICS import/export, companion/deep links (`control://`), global quick-note hotkey.
- App shell: all 13 themes, command palette, menu-bar timer/actions, notifications, launch-at-login, setup wizard/onboarding, widget state bridge, activity sampling and distraction recording.

Remaining known gaps (Google incremental/two-way sync, Obsidian file watching, template approval automation, signing/packaging, live OS verification) are listed in [PARITY.md](PARITY.md).
