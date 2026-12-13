# Verification guide

A green unit-test result is not proof that a signed desktop application works. Record verification at the level actually tested.

## Automated checks

From the repository root:

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run check
```

The full check includes the application build, backend typecheck and analytics build. It does not replace the repository's native package requirement.

## Documentation-only verification

Run `npm run docs:test` and `npm run docs:check`. These verify the checker and its maintained link scope, not application runtime behavior. See [documentation checks](documentation-checks.md). The native package gate still applies before merging.

## Native macOS package

On a trusted Apple Silicon Mac with the required build tools, follow the [development guide](development.md) and [macOS release runbook](macos-release.md). Verify the resulting application signature and executable architecture.

Do not publish from verification alone. Release approval and distribution signing are separate gates.

## Record evidence

For each check, record the commit, environment, command, exit status and relevant output. Mark unavailable tests as not run. Use the [desktop smoke-test checklist](desktop-smoke-test.md) for user-facing verification.
