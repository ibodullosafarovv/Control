# Control repository instructions

<!-- codebase-memory-mcp:start -->
For structural codebase exploration, use the installed `codebase-memory` skill.
<!-- codebase-memory-mcp:end -->

## Build and push after every change

Before reporting completion for any repository change, build both macOS apps from the repository root.

- Build `release/swift/Control Swift.app` with `npm run swift:build`.
- Build `release/mac-arm64/Control.app` with `npm run package:mac -- --arm64 --publish never --config.mac.identity=-`.

Verify both app bundles with `codesign --verify --deep --strict` and confirm the Electron executable is arm64. If the icon or widget tooling is unavailable and those inputs are unchanged, package Electron with the existing generated assets and widget after running `npm run build`.

After verification, commit the changes for the task and push the current branch to `origin` on GitHub (`ibodullosafarovv/Control`). Confirm that the push succeeded before reporting completion. The app bundles are local build outputs.
