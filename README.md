<div align="center">

<img src="assets/control-banner.svg" alt="Control — Focus without friction" width="100%" />

**A local-first focus and planning workspace for macOS and Windows.**

[Features](#features) · [Install](#install) · [Getting started](#getting-started) · [Build from source](#build-from-source) · [Privacy](#data-and-privacy)

</div>

A personal study and deep-work app for macOS and Windows. Tasks, timed sessions, website and app blocking, day planning, and progress live in one local workspace.

Control's core tools work offline.

## Features

- **Tasks** — a reorderable queue, optionally tied to a study mode and a review schedule.
- **Timer** — configurable work, break, and cycle counts with audio cues and a menu-bar / system-tray countdown.
- **Shield** — blocks websites and selected apps during sessions. On macOS, approve website blocking once on first launch. Windows asks for administrator approval once per hosts change.
- **Planner** — a day/week calendar for tasks, events, and reminders, with Google Calendar sync and `.ics` export.
- **Modes** — reusable presets for durations, cycles, colors, and blocklists.
- **Obsidian** — templates, generated day notes, and synced Markdown tasks. See [docs/creating-templates.md](docs/creating-templates.md).
- **Stats** — session history, streaks, and daily totals.
- **Notes** — quick captures filed by task, mode, or folder.

## Requirements

### macOS

- Apple Silicon Mac
- macOS 13 or later
- One-time macOS administrator approval for website blocking during first-launch setup

### Windows

- Windows 10 or 11, x64
- Administrator approval for each website-blocking change (Windows shows a UAC prompt)

## Install

### macOS

The latest macOS release is [Control 1.0.1 (dev signed)](https://github.com/ibodullosafarovv/Control-Releases/releases/tag/v1.0.1) for Apple silicon. The app inside the disk image is signed with Apple Developer ID and notarized. Install this release manually.

1. Download [Control-arm64.dmg](https://github.com/ibodullosafarovv/Control-Releases/releases/download/v1.0.1/Control-arm64.dmg).
2. Open the DMG and drag **Control** into `/Applications`.
3. Launch Control and follow the introduction to Focus.

For release preparation, signing, notarization, and update verification, see [macOS release instructions](docs/macos-release.md).

### Windows

1. Download `Control Setup 1.0.0.exe` for the installer, or `Control-1.0.0-portable.exe` to run without installing.
2. Launch Control and follow the introduction to Focus.
3. The build is not code-signed, so SmartScreen may show a warning on first launch. Only run a build you trust.

## Getting started

On macOS, set up website blocking in the introduction or under **Settings → General → Website blocking**, then approve the macOS prompt once. Setup is optional, and you can retry or return to it later. Replay the introduction from **Help → View Introduction**.

1. Add a few concrete tasks in **Tasks**.
2. Create or adjust a preset in **Modes**.
3. Pick a task and start a session.
4. Open **Planner** if you want timed blocks; connect Obsidian or Google if you use them.
5. Review **Stats** to see where the time went.

## Data and privacy

- macOS: app data is stored at `~/.control-app/data.json`.
- Windows: app data is stored at `%APPDATA%\Control\data.json`.
- Set `CONTROL_DATA_DIR` to use a different directory.
- Google Calendar and Google Tasks sync are optional. OAuth credentials and tokens stay on this device.
- Website and app blocking changes system-level configuration while active.
- Back up the `data.json` file before reinstalling or troubleshooting. External files such as your Obsidian vault are not included in that backup.

## Documentation

- [Day planner templates](docs/creating-templates.md)
- [Planner calendar interactions](docs/day-planner-calendar.md)
- [Google sync setup and OAuth verification](docs/google-calendar-setup.md)
- [Control Analytics setup](backend/README.md)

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

Electron is the sole active implementation. The standalone [SwiftUI port](ControlSwift/README.md) is frozen indefinitely, with its source and tests preserved in the local workspace.

Requires Node.js and npm. Windows installers can be built from macOS, Windows, or Linux; Wine is not required because electron-builder edits Windows resources in pure JavaScript.

```bash
npm ci
npm run dev
npm run check
npm run build
```

See the [developer command reference and workspace layout](docs/development.md) for packaging, release preparation, and documentation.

Stack: Electron 44, React 19, TypeScript, Vite 8, Tailwind CSS 4, electron-builder.

## Troubleshooting

- **App won't open (macOS)** — verify the download source and signing/notarization status; do not override a Gatekeeper warning.
- **SmartScreen warning (Windows)** — the build is unsigned; choose "More info → Run anyway" only for a build you trust.
- **Blocking doesn't work** — check the blocking rules on Focus. On Windows, approve the UAC prompt when a session starts or ends. On macOS, use **Settings → General → Website blocking** to install the optional passwordless helper.
- **Google Calendar doesn't sync** — verify the OAuth client, API enablement, and connection status in Settings. See the [setup guide](docs/google-calendar-setup.md).
- **Templates are not parsed** — check the vault path and template syntax, then preview before applying. See the [template guide](docs/creating-templates.md).
- **Data appears missing** — inspect `~/.control-app/` (macOS) or `%APPDATA%\Control\` (Windows), plus your backups, before resetting anything.

## License

Control is proprietary software provided free of charge. See [LICENSE](LICENSE) and the [Terms of Use](https://control.ibodullo.dev/terms). Third-party components remain subject to their respective licenses.
