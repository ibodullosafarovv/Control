# Software updates

## Sub-features

Installed version, automatic and manual checks, failure and retry, download progress, restart to install, focus-session protection.

## How to get to it (user POV)

Open Settings → General → Software Updates.

## Driving it with Atlas

Use the `Open settings` accessibility button. Check `Software Updates` and the displayed version. In isolated UI mode confirm that automatic updates are unavailable. For the native rehearsal follow the [local signed update runbook](../../../../../docs/signed-update-rehearsal.md) in a disposable macOS account. Record a task, note, setting, and a disposable Keychain-backed Google connection before upgrading. Exercise normal quit, tray quit, and Restart to Install on independent runs. Before restarting during a focus session, confirm the action is disabled. Relaunch and compare version and workspace data, including Keychain-backed data after restart.

## Gotchas

Use the same Developer ID team as the installed baseline. Check the feed embedded in the baseline, the ZIP checksum and version ordering first. A test build with UI isolation cannot exercise installation. A missing manifest or a same-version release blocks the native rehearsal.
