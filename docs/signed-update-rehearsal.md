# Signed automatic update rehearsal

Use a disposable Apple Silicon macOS account or VM. The rehearsal keeps Control's
bundle ID so macOS, Squirrel and Keychain see the same app across upgrades.
Keep production Control closed in this account. The feed runs on the **test
Mac** at `http://127.0.0.1:41781/` and has its own updater cache. No GitHub release,
tag, DNS change or public server is involved.

Two hops cover different paths. The distributed **1.0.1** updater tests the
upgrade to **1.0.2**. The hardened updater in 1.0.2 tests the upgrade to **1.0.3**
through the new Settings controls. Both test builds use the same current source.
These versions are local overrides for the rehearsal.

## Prepare the three signing inputs

From this checkout on an Apple Silicon Mac with Xcode, XcodeGen and the locked
npm dependencies, run the following. `/Applications/Control.app` must be the
original Developer ID–signed 1.0.1. If the baseline is elsewhere, pass the
absolute path to its `Control.app`.

```sh
npm ci
npm run release:rehearsal -- stage /Applications/Control.app

for version in 1.0.2 1.0.3; do
  npm run package:mac -- --arm64 --publish never --config.mac.identity=- \
    "--config.extraMetadata.version=$version" \
    "--config.directories.output=release/update-rehearsal-build/$version" || break
  npm run release:rehearsal -- stage \
    "release/update-rehearsal-build/$version/mac-arm64/Control.app" || break
done
```

If only icon or widget tooling fails and those inputs are unchanged and already
generated, run `npm run build` and use the same arguments with
`npx electron-builder --mac --dir` in place of `npm run package:mac --`. Then
stage each built app as above. Use the three printed signing input paths under
`release/update-rehearsal/`. Stage verifies the version in both the bundle and
packaged app, checks the architecture, verifies the original baseline and
changes the feed only in each copy. That change invalidates the copied app's
signature until the signer seals it again. Transfer the copies with an archive
that preserves macOS bundle metadata, for example `ditto -c -k --sequesterRsrc
--keepParent /path/to/Control.app /path/to/one-input.zip`. Give each archive a
versioned name and extract the three inputs into separate directories on the
signer's Mac. Keep each bundle named `Control.app`.

## Signer steps

1. On the signing Mac, open the same source revision and install the locked
   dependencies with `npm ci`. Run `security find-identity -v -p codesigning`.
   Select the 40-character SHA-1 of a **Developer ID Application** identity
   from team **4BV47RN242**. Configure the team's notarization credentials once
   with `xcrun notarytool store-credentials control-release`, following Apple's
   prompts.
2. Run the command below for each staged app. Pass the team's widget
   provisioning profile if the bundle already has one, or the signer needs
   one for the widget entitlements. Omit the final argument only when no
   profile is needed. Keep the notarization logs.

   ```sh
   npm run release:rehearsal -- sign /absolute/staged/path/Control.app \
     CERTIFICATE_SHA1 control-release /absolute/path/widget.provisionprofile
   ```

3. Each signing command creates a DMG, the final signed and stapled
   `Control-VERSION-arm64-mac.zip`, and `latest-mac.yml` beside its staged
   input. Bring the output directories to the test Mac. Keep the ZIP and
   manifest for each version together. These artifacts have a loopback feed
   and are for the rehearsal only. Verify each directory:

   ```sh
   npm run release:rehearsal -- verify /absolute/path/to/signed-output-directory
   ```

   Verification independently checks the ZIP filename, size and SHA-512,
   extracts the app, checks its embedded version and feed, and verifies the
   Developer ID requirement, signature, Gatekeeper assessment and stapled
   ticket. Start from the signed **DMG** for each baseline. The staged input
   `Control.app` should never be the installed copy.

## Test on the disposable Mac

Run `npm ci` in the checkout on the test Mac. **Keep the feed stopped while
seeding the workspace.** In the disposable account install the signed **1.0.1**
app from its rehearsal DMG into Applications. Turn off Launch at Login, then
create a sample task, note, and distinct setting. If testing Google/Keychain,
connect a disposable Google account and save a known record. Quit and back up
the entire test workspace while Control is closed. Keep the original signed
rehearsal installers to restore each baseline between independent trials.

In one terminal, start the feed with the **1.0.2** signed output directory:

```sh
npm run release:rehearsal -- serve /absolute/path/to/1.0.2-output
```

1. Launch 1.0.1 and watch the feed receive requests for the manifest and ZIP.
   Wait for the download/staging notice. Use normal **Command-Q**, then reopen
   Control from Applications. Check the running version in About Control or
   the new Software Updates panel. Confirm the task, note, settings and
   Keychain-backed data survived. Repeat with **Quit Control** from the tray
   on a fresh 1.0.1 install and restored test workspace. If a path fails,
   capture the evidence before moving on.
2. Stop the feed with Control-C and restart it against **1.0.3**. Begin each
   subsequent trial with an installed 1.0.2 and an independent copy of its
   test workspace. In **Settings → General → Software Updates**, check
   repeatedly and confirm one payload is downloaded. During an active focus
   session, confirm **Restart to Install** is disabled. Finish the session,
   choose **Restart to Install**, and verify 1.0.3 actually launches and opens
   the saved workspace. Repeat normal quit and tray quit with 1.0.2 as the
   installed baseline to exercise both hardened paths with a staged update.
3. For failure cases use a fresh disposable account or reset the rehearsal
   updater cache at `~/Library/Caches/control-rehearsal-updater` while
   Control is closed so a healthy cached ZIP cannot satisfy a later fault test. Launch with the loopback feed stopped and
   confirm an error, then start the server and use **Try Again**. For a
   network-recovery trial, start with network access disabled, reconnect and
   observe an automatic check without pressing Retry. Loopback can remain
   reachable when Wi-Fi is off, so distinguish the in-app offline state from
   a server that is simply down. If macOS continues to report online,
   record that the network-recovery case could not be exercised in that setup.
4. Stop the server between scenarios. Pass `missing-manifest`,
   `missing-zip`, or `corrupt-zip` as the argument after the 1.0.3 output
   directory. The server first verifies the healthy signed assets, then
   simulates errors in the response. For each scenario, confirm the UI
   offers retry, the running version stays at 1.0.2, and no restart is
   offered. Switch the server back to healthy and retry.

Record the installed and newly launched versions, the signature requirement
and Team ID, server requests, screenshots, and which data survived each run.
A successful download or installer exit does not count as an installation.
For a manual rollback, follow the [release runbook](macos-release.md#upgrade-and-rollback-rehearsal).
Stop the loopback server and remove only the disposable account/VM or the
scratch workspace and rehearsal app you created. Keep the evidence.
