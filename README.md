<div align="center">

<img src="assets/control-banner.svg" alt="Control — Focus without friction" width="100%" />

**A local-first focus and planning workspace for macOS and Windows.**

[Features](#features) · [Install](#install) · [Getting started](#getting-started) · [Build from source](#build-from-source) · [Privacy](#data-and-privacy)

</div>

A personal study and deep-work app for macOS and Windows. Tasks, timed sessions, website and app blocking, day planning, and progress live in one local workspace.

No account, no AI features, no cloud dependency.

## Features

- **Tasks** — a reorderable queue, optionally tied to a study mode and a review schedule.
- **Timer** — configurable work, break, and cycle counts with audio cues and a menu-bar / system-tray countdown.
- **Shield** — blocks websites and selected apps during sessions. Uses the system hosts file (macOS can install an optional passwordless helper; Windows asks for administrator approval once per change).
- **Planner** — a day/week calendar for tasks, events, and reminders, with Google Calendar sync and `.ics` export.
- **Modes** — reusable presets for durations, cycles, colors, and blocklists.
- **Obsidian** — templates, generated day notes, and synced Markdown tasks. See [docs/creating-templates.md](docs/creating-templates.md).
- **Stats** — session history, streaks, and daily totals.
- **Notes** — quick captures filed by task, mode, or folder.

## Requirements

### macOS

- Apple Silicon Mac
- macOS 13 or later
- Administrator approval for website blocking (first launch offers an optional one-time passwordless helper)

### Windows

- Windows 10 or 11, x64
- Administrator approval for each website-blocking change (Windows shows a UAC prompt)

## Install

### macOS

1. Download `Control-1.0.0-arm64.dmg`.
2. Open the DMG and drag **Control** into `~/Applications` (or `/Applications`).
3. Launch Control and complete the one-field setup.

The release is ad-hoc signed, not notarized, so macOS may show a security warning on first launch. Only install a build you trust.

### Windows

1. Download `Control Setup 1.0.0.exe` for the installer, or `Control-1.0.0-portable.exe` to run without installing.
2. Launch Control and complete the one-field setup.
3. The build is not code-signed, so SmartScreen may show a warning on first launch. Only run a build you trust.

## Getting started

1. Add a few concrete tasks in **Tasks**.
2. Create or adjust a preset in **Modes**.
3. Pick a task and start a session.
4. Open **Planner** if you want timed blocks; connect Obsidian or Google Calendar if you use them.
5. Review **Stats** to see where the time went.

## Data and privacy

- macOS: app data is stored at `~/.control-app/data.json`.
- Windows: app data is stored at `%APPDATA%\Control\data.json`.
- Set `CONTROL_DATA_DIR` to use a different directory.
- Google Calendar sync is optional. OAuth credentials and tokens stay on this device.
- Website and app blocking changes system-level configuration while active.
- Back up the `data.json` file before reinstalling or troubleshooting. External files such as your Obsidian vault are not included in that backup.

## Documentation

- [Day planner templates](docs/creating-templates.md)
- [Planner calendar interactions](docs/day-planner-calendar.md)
- [Google Calendar setup](docs/google-calendar-setup.md)

## Markdown template quick start

Save `.md` files in `<Obsidian vault>/Control/Templates/`. Each `#` heading is one Day Planner entry with a `## Time` range and an explicit kind:

```md
# Focus session
## Time
09:00-10:00
## Blocking
Mode: {Deep Work}
## Task

# Class
## Time
10:30-11:30
## Event

# Submit assignment
## Time
17:00-17:05
## Reminder
```

Tasks require an existing Control mode. Events and reminders do not. Open **Day Planner → Plan → Templates → Schedule** to preview and apply the file. See the [complete template guide](docs/creating-templates.md) for variables, notes, sequential schedules, and validation rules.

## Build from source

### Native Swift version (macOS)

The SwiftUI version lives in `ControlSwift/` and requires Xcode with Swift 5.9
or later and macOS 13 or later. Build commands work without npm dependencies:

```bash
bash scripts/build-swift.sh test  # core tests
bash scripts/build-swift.sh app   # release/swift/Control Swift.app
bash scripts/build-swift.sh dmg   # release/Control-Swift-1.0.0-arm64.dmg
```

Equivalent npm commands are `swift:test`, `swift:build`, and `swift:package`.
Builds target the current Mac's architecture and are ad-hoc signed, not notarized.
The bundle includes the optional hosts helper and its installer scripts; building
does not install the helper or change system blocking rules.

Copy **Control Swift.app** to `~/Applications` to run the native app alongside
the Electron release. Native data lives in
`~/Library/Application Support/ControlSwift/data.json`; set
`CONTROL_SWIFT_DATA_DIR` to override it. On first launch, the native app imports
the existing Electron data without modifying its source. The two apps do not
sync subsequent edits. Avoid running focus sessions in both at once.

The native bundle does not yet include the Electron release's desktop widgets.

### Electron version

Requires Node.js and npm. Windows installers can be built from macOS, Windows, or Linux; Wine is not required because electron-builder edits Windows resources in pure JavaScript.

```bash
npm install
npm run dev          # build and launch Electron
npm run test         # vitest
npm run typecheck    # tsc
npm run package:dmg  # ad-hoc-signed macOS DMG in release/
npm run package:win  # Windows NSIS installer + portable exe in release/
```

macOS icon/widget builds additionally need macOS tooling (`sips`, `iconutil`, Xcode `actool`).

Stack: Electron 44, React 19, TypeScript, Vite 8, Tailwind CSS 4, electron-builder.

## Troubleshooting

- **App won't open (macOS)** — the build is not notarized; confirm the source before bypassing Gatekeeper.
- **SmartScreen warning (Windows)** — the build is unsigned; choose "More info → Run anyway" only for a build you trust.
- **Blocking doesn't work** — check the Shield page. On Windows, approve the UAC prompt when a session starts or ends; on macOS, check the one-time helper status.
- **Google Calendar doesn't sync** — verify the OAuth client, API enablement, and connection status in Settings. See the [setup guide](docs/google-calendar-setup.md).
- **Templates are not parsed** — check the vault path and template syntax, then preview before applying. See the [template guide](docs/creating-templates.md).
- **Data appears missing** — inspect `~/.control-app/` (macOS) or `%APPDATA%\Control\` (Windows), plus your backups, before resetting anything.

## License

MIT
