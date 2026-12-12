---
name: verify-control
description: Drive Control's Electron macOS app in Atlas with an isolated workspace, verify user journeys, and record evidence for software-update releases.
---

## Launch

Build from the repository root with `npm run package:mac -- --arm64 --publish never --config.mac.identity=-`.
Pick a new directory with `mktemp -d /tmp/control-verify.XXXXXX`, change its mode to 755, and use `ditto release/mac-arm64/Control.app "$run_dir/Control.app"`. Substitute the literal directory for RUN_DIR in Atlas commands. Use `atlas doctor` and record existing windows before launch. Launch in the helper:

```sh
atlas job start --name control-verify -- /usr/bin/env CONTROL_ALLOW_MULTIPLE_INSTANCES=1 CONTROL_UI_TEST_MODE=1 CONTROL_DATA_DIR=RUN_DIR/workspace RUN_DIR/Control.app/Contents/MacOS/Control
```

Create RUN_DIR/workspace with `atlas run -- /bin/mkdir RUN_DIR/workspace` only if the helper owns RUN_DIR. For a host-owned RUN_DIR, use a separate, fresh /tmp workspace made with `atlas run -- /usr/bin/mktemp -d /tmp/control-data.XXXXXX` and pass that printed path as CONTROL_DATA_DIR instead. Do not use an existing workspace. The renderer log must say “Control renderer loaded successfully.” On first run the focus introduction appears, and `Skip introduction` leads to the usable workspace.

## Doctor

Use `atlas job list` and `atlas job log JOB_ID` to confirm your job and renderer. Match its PID to the executable under RUN_DIR in `atlas apps`, and use `atlas elements --pid PID` to match the window. Verify the app version in Settings → General → Software Updates. Act on the window number from your job only.

## Drive

Check the [feature map](features/README.md). Use `atlas elements --pid PID --name 'Open settings'` and then the returned element ref. Use `atlas key --pid PID --window WINDOW cmd+6` to open Settings if the header button is covered. Use `atlas key --pid PID --window WINDOW cmd+q` for normal quit. For signed updates follow the [release runbook](../../../../docs/macos-release.md) and the software-updates feature map. The isolated UI launch intentionally disables the updater, privileged integrations, and external sync.

## Evidence

Save the command, job ID, running version and observed status. Use the Atlas screenshot tool for visible evidence. Collect a screenshot or job transcript before cleanup and retain it outside RUN_DIR and the workspace. For a real upgrade record the old and new launched versions, Team ID, manifest and ZIP checksum, and visible task, note, settings and Keychain continuity. A download, a staged update, and an installer exit are intermediate states.

## Cleanup

Stop only your recorded jobs via `atlas job stop JOB_ID` if they are still running. Remove the exact helper scratch workspace with `atlas run -- /bin/rm -rf WORKSPACE`, and remove your exact local RUN_DIR. Preserve evidence and verify it is still readable afterward.

## Helpers

Use the documented Atlas commands above. The repository's `npm test -- tests/updateController.test.ts tests/feedbackService.test.ts` covers simulated update transitions and event types. Run it before native rehearsals.
