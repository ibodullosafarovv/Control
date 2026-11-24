# Control Swift archive

Control Swift is the standalone native macOS port of Control, built with SwiftUI and AppKit with a separate `ControlCore` library. It is frozen indefinitely as of November 24, 2026. Electron is the sole active implementation. The Swift source and tests are preserved for reference. Development, parity work, default builds, and releases exclude this port unless it is explicitly reactivated.

## Last known working snapshot

Control Swift **1.0.0 (build 1)**, source revision [`cc4c686`](https://github.com/ibodullosafarovv/Control/commit/cc4c68606bde969e59f40f5844add1173c231782), November 24, 2026. The existing local `Control Swift.app` was checked as an arm64 bundle and passed strict code-signature verification at the freeze. The last recorded automated verification was **83 passing XCTest cases** on November 15. The freeze did not rerun the Swift tests or verify interactive behavior.

## State and known limitations

- The port includes Focus and persistent timers, tasks, modes, blocking rules, a day/week planner, notes, session history and stats, and local settings.
- Blocking includes app and domain rules, Safari tab checks, and an optional privileged hosts helper. Live Safari Automation, helper installation and expiry, and SelfControl behavior are unverified.
- Google Calendar two-way incremental sync has automated engine coverage with simulated services. Live OAuth and network behavior are unverified, and the OAuth token lacks Keychain storage. Obsidian task and planner sync support manual operation. Automatic vault watching and planner reminder and template approval automation are incomplete.
- The local bundle is ad-hoc signed. Developer ID signing, notarization, and updating were unverified or incomplete. The port writes widget state but has no embedded WidgetKit extension. Live GUI gestures and accessibility also remain incompletely verified.

The [historical implementation inventory](PARITY.md) records the earlier verification snapshot and more detailed limitations.

## Reproduce the archived build

Use the frozen source revision above, macOS 13 or later, and Xcode with Swift 5.9 or later. From the repository root, the retained standalone script can be run manually.

```sh
bash scripts/build-swift.sh test
bash scripts/build-swift.sh app
bash scripts/build-swift.sh dmg
```

The bundle is written to `release/swift/Control Swift.app`. Building does not install the hosts helper.

Swift data is stored separately at `~/Library/Application Support/ControlSwift/data.json`, or at the location specified by `CONTROL_SWIFT_DATA_DIR`. The port supports snapshot import from Electron and export back to Electron’s format. Imports leave the Electron source data intact, and the two apps do not sync subsequent edits.
