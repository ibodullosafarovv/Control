<div align="center">

<img src="src/assets/control-banner.svg" alt="Control — Focus without friction" width="100%" />

**Your tasks, your time, your attention. One local-first workspace.**

[**Website ↗**](https://control.ibodullo.dev) · [Downloads](https://github.com/ibodullosafarovv/Control-Releases/releases) · [Getting started](#getting-started) · [Documentation](docs/README.md)

[![CI](https://github.com/ibodullosafarovv/Control/actions/workflows/ci.yml/badge.svg)](https://github.com/ibodullosafarovv/Control/actions/workflows/ci.yml)
[![Documentation checks](https://github.com/ibodullosafarovv/Control/actions/workflows/docs.yml/badge.svg)](https://github.com/ibodullosafarovv/Control/actions/workflows/docs.yml)

<sub>MACOS + WINDOWS · LOCAL-FIRST · FREE TO USE</sub>

</div>

---

## A workspace for intentional work

Control brings planning and execution together. Organize what needs doing, give it time in your day, start a focus session, and review the work you completed without leaving the workspace.

The core tools work offline. Optional integrations connect the tools you already use.

## Features

| Workspace | What it does |
| --- | --- |
| **Tasks** | Organize a reorderable queue, with study modes and review scheduling. |
| **Planner** | Schedule tasks, events and reminders in day or week views. Export calendars as ICS. |
| **Focus** | Run configurable work and break cycles with audio cues and a menu-bar or system-tray countdown. |
| **Shield** | Apply optional website and app restrictions during sessions. |
| **Notes** | Capture thoughts by task, mode or folder. |
| **Stats** | Review session history, streaks and daily totals. |
| **Modes** | Reuse timer durations, colors and blocking configurations. |
| **Integrations** | Connect Google Calendar, Google Tasks and Obsidian when needed. |

## Install

Use the [official website](https://control.ibodullo.dev) and the [signed release repository](https://github.com/ibodullosafarovv/Control-Releases/releases) to find available downloads. Source version numbers are not proof that a corresponding signed release has been published.

| Platform | Requirements |
| --- | --- |
| macOS | Apple Silicon, macOS 13 or later |
| Windows | Windows 10 or 11, x64 |

On macOS, open the verified disk image and drag Control into Applications. On Windows, use the available installer or portable build. Verify the distribution source and publisher before running any package; unsigned builds have additional trust limitations.

macOS (Apple silicon) terminal install:

```bash
curl -fsSL https://control.ibodullo.dev/install.sh -o /tmp/control-install.sh && bash /tmp/control-install.sh
```

The installer downloads the latest stable release, verifies its SHA-256 digest against the GitHub release metadata, checks the app signature and Gatekeeper assessment, asks for your confirmation, and installs into Applications without an administrator password. It never bypasses Gatekeeper.

Website blocking is optional and may require administrator approval. For release preparation and signing details, consult the [macOS release runbook](docs/macos-release.md).

## Getting started

1. Add a concrete task in **Tasks**.
2. Create or select a reusable **Mode**.
3. Give the task a time in **Planner**.
4. Start a session in **Focus**.
5. Review your session history in **Stats**.

Start with the [first-session guide](docs/getting-started.md). Connect external tools only when you need them.

## Integrations

| Integration | Use |
| --- | --- |
| Google Calendar | Synchronize calendar events. |
| Google Tasks | Synchronize selected task lists and native Control tasks. |
| Obsidian | Generate day notes, sync Markdown task notes and apply planner templates. |

Google events and tasks have independent sync switches. Local focus blocks do not become Google Calendar events. See the [Google sync workflow](docs/google-sync-workflow.md) for details.

### Markdown templates

Save templates in the configured Obsidian vault under `Control/Templates/`.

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
```

The named mode must exist for a task. Events and reminders do not require a mode. Open **Day Planner → Plan → Templates → Schedule** to preview and apply the file. See the [complete template guide](docs/creating-templates.md).

## Data and privacy

Control stores its main workspace data locally.

| Platform | Default data location |
| --- | --- |
| macOS | `~/.control-app/data.json` |
| Windows | `%APPDATA%\\Control\\data.json` |

Use `CONTROL_DATA_DIR` to override the default directory. Optional Google integration has separate device-local sync state; the Obsidian vault also remains separate. Read the [backup guide](docs/backup-and-recovery.md) before resetting or reinstalling.

Telemetry is opt-in according to the [analytics backend documentation](services/backend/README.md). See the [privacy policy](https://control.ibodullo.dev/privacy) for public data disclosures.

## Documentation

| Using Control | Developing Control |
| --- | --- |
| [First session](docs/getting-started.md) | [Architecture](docs/architecture.md) |
| [Planner workflow](docs/planner-workflow.md) | [Development commands](docs/development.md) |
| [Google sync](docs/google-sync-workflow.md) | [Verification](docs/verification.md) |
| [Troubleshooting](docs/troubleshooting.md) | [Documentation checks](docs/documentation-checks.md) |
| [Backup and recovery](docs/backup-and-recovery.md) | [Release runbook](docs/macos-release.md) |

[Browse all documentation →](docs/README.md)

## Build from source

The active implementation uses Electron, React, TypeScript, Vite, Tailwind CSS and electron-builder. The native macOS widget remains part of the Electron application. The standalone SwiftUI implementation is frozen and preserved locally, outside active builds.

The desktop renderer, analytics dashboard, and website live in `src/`. Electron's main process and the analytics Worker live in `services/`. The native widget and haptics helper are in `services/macos/`, with build and release tooling in `scripts/` and project guides in `docs/`.

```bash
npm ci
npm run dev
npm run check
```

For documentation-only verification:

```bash
npm run docs:test
npm run docs:check
```

The required arm64 macOS package and signature checks are separate from the standard automated checks. See the [development guide](docs/development.md) and [repository instructions](AGENTS.md).

## License

Control is proprietary software provided free of charge. See [LICENSE](LICENSE) and the [Terms of Use](https://control.ibodullo.dev/terms). Third-party components remain subject to their respective licenses.

[Contribution guidance](.github/CONTRIBUTING.md) · [Security reporting](.github/SECURITY.md)

---

<div align="center">

**Plan. Focus. Review.**

[control.ibodullo.dev](https://control.ibodullo.dev)

</div>
