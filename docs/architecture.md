# Architecture

Electron is the sole active implementation of Control. The standalone SwiftUI port in the local-only `ControlSwift/` directory is frozen indefinitely, outside feature parity, CI, and release workflows. The native WidgetKit extension remains part of the Electron macOS bundle.

The React renderer owns user
interaction and display state; Electron's main process owns operating-system
access, file persistence, integrations, and privileged blocking operations.

## Boundaries

- `src/desktop/` is the renderer. Components render workspaces; `src/desktop/services/` contains
  pure domain logic, storage adapters, and renderer-side IPC clients.
- `services/electron/` is the main process. It validates IPC input, performs native and
  filesystem work, and never trusts renderer data as privileged instructions.
- `services/electron/preload.ts` is the explicit bridge. New native capabilities must be
  added here with narrow types rather than exposing Electron APIs to the UI.
- `src/desktop/types/` contains the shared persisted-data contract. Migrations belong
  next to storage so older local data remains readable.

## Data flow

1. `App.tsx` loads local data through `storage` and owns top-level session/UI
   orchestration.
2. A user action calls a typed service or callback.
3. Renderer services invoke the preload API when native work is needed.
4. The main process validates, executes, persists, then returns a typed result.

## Testing and release checks

Run `npm run check` before release. It runs linting, TypeScript, unit tests,
and a production build. Browser-visible OAuth behavior is tested separately
from the real loopback listener; native packaging is validated with
`npm run package:mac` on macOS.

## Growth rules

- Keep components focused on one workspace; extract stateful behavior into
  feature hooks before a component becomes a second application controller.
- Prefer pure functions in `src/desktop/services/` and test them directly.
- Load infrequently opened workspaces lazily.
- Treat IPC schemas and persisted data as public compatibility contracts.
