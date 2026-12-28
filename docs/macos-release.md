# Electron macOS release candidate

Status: **this runbook does not authorize publication**. The dependency review below is a historical snapshot, not a current audit. Run `npm run release:status` before preparing a handoff and again before publication. Do not create a tag or release without the owner's approval. The frozen ControlSwift app is outside this process.

## Dependency review (2026-11-25)

`npm audit` reports six moderate affected packages and no high or critical findings. `npm audit --omit=dev` reports zero findings. These six entries are one transitive build-tool issue, not six independent advisories:

| Package (installed) | Review |
| --- | --- |
| minimatch (9.0.9 and 10.2.6) | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249): crafted glob patterns may cause excessive resource use. These instances are used by build tooling. |
| @electron/universal 2.0.3 | Depends on affected minimatch; used when packaging Electron. |
| app-builder-lib 26.18.1 | Depends on affected minimatch and affected packaging packages. |
| dmg-builder 26.18.1 | Depends on app-builder-lib. |
| electron-builder-squirrel-windows 26.18.1 | Depends on app-builder-lib; Windows packaging path. |
| electron-builder 26.18.1 | Direct development dependency, pulls in the affected packaging chain. |

The build should only process trusted repository content and configuration. This limits exposure but does not eliminate the vulnerability. npm suggests a major downgrade to electron-builder 25.1.0; that is not evidence of a safe or compatible fix and was not applied. Re-run `npm audit` before release, track upstream fixes, and assess any new findings. The lockfile records exact dependencies; use `npm ci` on a supported Node version (CI uses Node 22).

## Distribution repositories

- `ibodullosafarovv/Control` is the intended authoritative repository for stable application releases and the feed configured for newly packaged apps. Each stable release needs the installer-compatible `Control-arm64.dmg`, the versioned DMG and ZIP, and `latest-mac.yml` for the same version.
- Historical apps may still contain the `Control-Releases` feed. Changing this repository's configuration does not migrate those installed apps; a separately approved and verified bridge is needed before relying on automatic migration.
- `Control-Unsigned` and `Control-Releases` are historical distribution repositories. Unsigned publication is disabled; prepare unsigned builds locally for a signing handoff.
- `ibodullosafarovv/Control` **prereleases** tagged `ibctrl-v*` are the distribution channel for the `ibctrl` CLI (Homebrew formula in `ibodullosafarovv/homebrew-tap`). They must stay prereleases: a normal release there would become the repo's Latest and break the website installer's `releases/latest` lookup. See [../cli/README.md](../src/cli/README.md).

## ibctrl CLI channel

`ibctrl` (in `../src/cli`) embeds `src/website/v1/public/install.sh` at build
time — the one canonical install engine — and executes that embedded,
checksum-verified copy. It installs the latest stable `Control-arm64.dmg`
from this repository, exactly like the website terminal installer, so it
inherits the signing state of that release: an unsigned latest release is
rejected by Gatekeeper and the default install aborts safely; passing
`--allow-unsigned` to `ibctrl install`/`install.sh` installs it anyway
after signature+digest verification; `ibctrl` then clears quarantine on
the installed copy automatically (direct `install.sh` leaves that manual).
Release flow:
Build with `scripts/release/ibctrl/build-release.sh` locally, publish the approved `ibctrl-v*` prerelease, then update the tap formula with
`scripts/release/ibctrl/publish-tap.sh`. Do not confuse the CLI prerelease
with app releases when reading `npm run release:status` output.

## Build and handoff

On a trusted macOS arm64 machine with Xcode, XcodeGen, and Node 22.12 or later, check out the exact approved commit, then:

```sh
npm ci
npm run check
npm audit
npm run package:mac -- --arm64 --publish never --config.mac.identity=-
codesign --verify --deep --strict --verbose=2 release/mac-arm64/Control.app
lipo -archs release/mac-arm64/Control.app/Contents/MacOS/Control
```

The last command must print `arm64`. For a local signing handoff, run
`npm run release:unsigned:prepare` from a clean checkout. Add `-- --dry-run`
to verify the ZIP round trip without keeping a package. Preparation records
the source commit, app fingerprint, and ZIP checksum. Use `-- --skip-build`
to reuse an app stamped by the unsigned workflow for the same clean commit. The app is an ad-hoc-signed input, not a distributable release. Transfer it and this repository's `scripts/release/signed.sh` securely to the signer; independently verify the input and script against the approved commit. Do not transfer private keys or Apple credentials. If generated icons or widget tooling are unavailable and their inputs are unchanged, the repository permits `npm run build` followed by `npx electron-builder --mac --dir --arm64 --publish never --config.mac.identity=-` using existing generated assets. That fallback does not prove a clean rebuild of those assets.

## Signer instructions

On the signer's Mac, install Xcode and Node, import the **Developer ID Application** identity and private key into the signer's keychain, and ensure Apple notarization access for the same team. Register the widget bundle ID `com.control.widgets.ControlWidgets` and obtain a matching Developer ID provisioning profile with the required widget entitlements if the signing team requires it. The widget uses a home-relative sandbox temporary exception; Apple acceptance and actual WidgetKit behavior must be validated, not assumed. Inspect the script and the app before signing.

```sh
security find-identity -v -p codesigning
xcrun notarytool store-credentials control-release
npm run release:signed:prepare -- /absolute/path/Control.app CERTIFICATE_SHA1 control-release /absolute/path/widget.provisionprofile
```

Use the 40-character SHA-1 of the intended Developer ID Application identity. Follow Apple's prompts for the credentials; never include secrets in command history. The fourth argument may be omitted only if no profile is required; test that assumption with Apple and WidgetKit. The script makes a copy, signs nested code and the app, submits the app to Apple, staples it, creates a ZIP, then signs, notarizes, and staples a DMG. It checks signatures and Gatekeeper, and writes `Control-1.0.1-arm64.dmg`, `Control-1.0.1-arm64-mac.zip`, and `latest-mac.yml` in a fresh directory under `../Control-Workspace/packages/`. For stand-alone signing on a machine without the repository, `bash signed.sh` still writes alongside the input and refuses existing output names. Keep the full notary logs, review warnings, and stop on any failure. Signing and notarization have not yet been exercised with a Developer ID identity; this workflow requires end-to-end validation. The manually generated metadata provides a full-download update; no differential blockmap is generated.

On a clean Mac, download the DMG, confirm Gatekeeper accepts it without overrides, install and launch the app, and verify widget registration and state, key functions, and persistence. Extract the ZIP and independently verify the signed/stapled app. Verify the metadata's ZIP name, size and SHA-512 against the final ZIP. Exercise upgrade from a genuinely installed older **same-team Developer ID-signed** version using the local rehearsal feed and confirm download, quit, replacement, relaunch and data preservation. A first release signed by a different identity cannot be assumed to update an existing installation. The legacy v1.0.0 release in the source repository contains a DMG and metadata but no update ZIP. Its signing identity and migration path must be established. Do not publish a test release without approval.

## Upgrade and rollback rehearsal

Use the actual distributed installer and a disposable workspace on the same Mac.
Record the old app's designated requirement and Team ID, and repeat that check on
the signed candidate. Compare the installed version against the candidate and
assign a higher version before testing automatic updates.

1. Quit Control, then take a protected backup of the complete workspace directory
   and keep the verified old installer. Keep the backup outside the active data
   path and protect it with disk encryption. Workspaces from v1.0.1 can contain
   plaintext Google data. Keep OS Keychain items on the same Mac.
2. Upgrade a copy of the workspace. Check that tasks, notes and planned events
   are present, Google data has moved out of the plaintext file, and the signed
   app can reopen the migrated data through Safe Storage after a restart. Run an
   automatic update against a controlled feed with the intended signing identity.
3. To roll back, quit the candidate and move its whole data directory aside.
   Restore the pre-upgrade directory as a unit and open it with the verified
   previous app. Keep the newer directory encrypted and available to the
   candidate so work created since the upgrade can be recovered separately.
   Restoring a local backup does not roll back Google server changes or restore
   revoked OAuth access.
4. Verify the previous app opens the restored tasks, notes and plans, and that
   the candidate still opens the archived upgraded workspace. The v1.0.1 store
   rejects the newer sidecar selector and opens a recovery workspace if launched
   directly against migrated data.

The checksum-matched v1.0.1 app and the candidate passed this store-level
rehearsal with invented tasks and notes and a test cipher. The candidate also
migrated a v1.0.1 fixture through the actual macOS app. Production Keychain
continuity and the automatic update still require the signed build.

## Automatic update verification

The installed 1.0.1 app was verified as Developer ID team `4BV47RN242`. Its
embedded feed is `ibodullosafarovv/Control-Releases`. On December 12, 2026 the
feed's only stable release was `v1.0.1`, containing `Control-arm64.dmg` alone.
The signed app's real update check returned HTTP 404 for `latest-mac.yml`.
There was no higher-version signed ZIP to install.

Follow the [local signed update rehearsal](signed-update-rehearsal.md) to stage
the distributed baseline, sign two higher-version test builds, and serve their
update ZIPs and manifests on loopback. The procedure includes the fault cases and
evidence needed before publication. The production 1.0.1 bundle is sealed and
continues to point at GitHub.

## WidgetKit release check

On the same signed test install, use Notification Center or the desktop widget
gallery to add Today's Plan, Quick Note, Focus Timer and Quick Stats. Confirm the
host runs the extension from the installed app. With a disposable workspace,
make a local note and start and stop a focus session. Check that the widgets
reflect the changes after a timeline refresh. With disposable Google records,
check that the plan and note show the generic Google labels. Remove the temporary
widgets when finished. Registration and view rendering should be recorded
separately from a successful timeline refresh in the signed host.

Once the owner approves publication, create the matching version tag and GitHub release in `ibodullosafarovv/Control`, upload the versioned DMG, `Control-arm64.dmg`, ZIP and metadata together, and verify the public feed and upgrade again. Never publish the intermediate ad-hoc bundle or regenerate the ZIP after calculating metadata. The current updater still installs a downloaded update on ordinary quit; explicit restart approval has not yet been implemented.
