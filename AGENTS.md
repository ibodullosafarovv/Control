# Control repository instructions

<!-- codebase-memory-mcp:start -->
For structural codebase exploration, use the installed `codebase-memory` skill.
<!-- codebase-memory-mcp:end -->

## Commit attribution

Do not add automatic AI co-author attribution or AI session trailers to commit messages. Preserve legitimate human authorship and co-author attribution.

## Active implementation

Electron is the sole active Control implementation. The standalone SwiftUI app in `ControlSwift/` is frozen indefinitely. Preserve its source and tests. Exclude it from development, feature parity, and build, test, and release workflows unless the user explicitly asks to resume work on it.

The native macOS widget under `services/macos/ControlWidgets/` ships with Electron and remains part of its build.

## Build and push after every change

Before reporting completion for any repository change, build `release/mac-arm64/Control.app` from the repository root with `npm run package:mac -- --arm64 --publish never --config.mac.identity=-`.

Verify the app with `codesign --verify --deep --strict` and confirm the Electron executable is arm64. If the icon or widget tooling is unavailable and those inputs are unchanged, package Electron with the existing generated assets and widget after running `npm run build`.

After verification, commit the changes for the task and push them to the `main` branch of `origin` on GitHub (`ibodullosafarovv/Control`). Confirm that the push to `main` succeeded before reporting completion. Do not force-push. The app bundle is a local build output.
