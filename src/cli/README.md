# ibctrl

The official native CLI for Control on macOS (Apple silicon). Swift +
Swift Argument Parser, one self-contained arm64 binary, no Python/Node
runtime. Homebrew:

```bash
brew install ibodullosafarovv/tap/ibctrl
ibctrl install
```

Keeping the website installer: `curl -fsSL https://control.ibodullo.dev/install.sh`
still works for users without Homebrew. Both paths run the same canonical
engine (below).

## Commands

```text
ibctrl              Interactive menu (arrow keys on a terminal,
                    numbered list in a pipe)
ibctrl install      Download, verify, install the latest stable release
ibctrl update       Install only when a newer release exists (else no-op)
ibctrl uninstall    Remove Control after confirmation; data preserved
ibctrl version      CLI + installed + latest versions (--offline)
ibctrl doctor       Platform, signature, Gatekeeper, disk, lock, network
ibctrl open         Launch Control
ibctrl status       Installed/running/focus/update state (--offline)
ibctrl help         ArgumentParser help for every command
```

Common flags: `--yes` skips the (always printed) confirmation plan,
`--launch` opens Control after install/update, `--dest-dir DIR` installs
into `DIR/Control.app` (also `CONTROL_INSTALL_DEST_DIR`), and
`--allow-unsigned` (install/update) installs a build that Gatekeeper
rejects as unsigned/notarized — SHA-256 and code-signature verification
still run, and the plan warns before consent. In the engine directly:
`install.sh --allow-unsigned` / `CONTROL_INSTALL_ALLOW_UNSIGNED=1`.

## Architecture

- `Sources/IBCtrlCore` — testable core: version/release validation,
  app discovery, focus guard, install lock, doctor evaluation, services.
- `Sources/ibctrl` — thin ArgumentParser executable + interactive menu.
- **One canonical engine.** `src/website/v1/public/install.sh` is the only
  download/verify/swap implementation. At build time
  `scripts/release/ibctrl/sync-installer.sh` embeds it (base64 + SHA-256)
  into the binary; `ibctrl` executes that embedded copy after verifying
  its checksum. A mutable remote script is never downloaded or executed.
  CI fails if the embedded copy drifts from the website file.

### Safety model (install / update / uninstall)

Order is fixed: **lock → focus guard → fetch+validate metadata → printed
plan → explicit consent → act**.

- **Lock:** atomic `mkdir` lockdir in `$TMPDIR` (`ibctrl-install.lockdir`,
  owner pid inside; no `flock` on macOS). Shared with the engine, which is
  told via `CONTROL_INSTALL_LOCK_HELD=1` when ibctrl holds it. Stale locks
  (owner process gone) are broken automatically; `doctor` reports them.
- **Focus guard:** reads `~/.control-app/data.json` (`activeSession`,
  honouring `CONTROL_DATA_DIR` like the app). Any active — or unreadable —
  saved session refuses the operation. The engine re-checks immediately
  before replacing anything and only ever asks the exact target copies
  being replaced to quit gracefully; it never force-kills Control.
- **Verification:** release tag must be stable `vX.Y.Z`; the asset must be
  `Control-arm64.dmg` with a SHA-256 digest from GitHub metadata and a
  download URL under this repo's `releases/download/<tag>/` path. The
  engine then verifies size + digest, mounts read-only, and requires
  bundle ID, arm64, `codesign --verify --deep --strict`, and
  `spctl --assess` before and after the swap. Gatekeeper is never bypassed
  silently: only explicit `--allow-unsigned` consent downgrades a
  rejection to a warning (signature/digest still required).
- **Rollback:** the engine stages beside the target, moves the old bundle
  aside, verifies the new copy (including Gatekeeper), and restores the
  old bundle on any failure. Uninstall stages backups the same way and
  rolls back if a move fails. `doctor` reports leftovers from a
  hard-killed install instead of deleting a possibly-only-good backup.
- **Data preservation:** installs, updates, and uninstalls never touch
  `~/.control-app` or the Chromium profile. No `sudo` anywhere; an
  unwritable `/Applications` falls back to `~/Applications`.
- **Duplicates:** every writable existing copy is reported and replaced;
  unwritable copies are left untouched with a warning.

### Exit codes

| code | meaning                                        |
|------|------------------------------------------------|
| 0    | success (incl. `update` already up to date)    |
| 1    | generic failure (engine output explains)       |
| 3    | network failure                                |
| 4    | verification failure (digest/signature/assets) |
| 5    | cancelled by the user                          |
| 6    | another install/update/uninstall in progress   |
| 7    | refused: focus session active / Control running|
| 8    | Control is not installed                       |
| 64   | usage error (ArgumentParser)                   |
| 130  | interrupted (Ctrl-C)                           |

`NO_COLOR`, `TERM=dumb`, and non-TTY output all disable colour and the
arrow-key menu (numbered fallback). Running from any directory works:
the embedded engine is extracted to a private temp file by absolute path.

## Build & test

```bash
swift test --package-path src/cli
swift build -c release --package-path src/cli
src/cli/.build/release/ibctrl --help
bash scripts/release/ibctrl/sync-installer.sh   # re-embed install.sh
bash scripts/installer/test-install.sh          # canonical engine tests
```

## Distribution

- `scripts/release/ibctrl/build-release.sh` builds the optimized arm64
  binary (ad-hoc signed), smoke-tests it, and writes
  `ibctrl-<v>-arm64.tar.gz`, source tarball, `SHA256SUMS`, `manifest.json`.
- `.github/workflows/ibctrl.yml` tests on pushes/PRs touching the CLI and
  publishes on `ibctrl-v*` tags **as a prerelease** in
  `ibodullosafarovv/Control` — deliberately: a normal release would become
  the repo's "Latest" and break the app installer's `releases/latest`
  lookup.
- `scripts/release/ibctrl/publish-tap.sh` writes `Formula/ibctrl.rb`
  into `ibodullosafarovv/homebrew-tap` (creating the repo if needed),
  pointing at the prerelease tarball. In CI it runs when the
  `TAP_PUSH_TOKEN` secret is set; locally it uses `gh` auth.

## Known limitations

- `ibctrl install` installs the same *latest stable* release as the
  website installer, so it inherits that release's signing state. If the
  latest release is unsigned/notarized, Gatekeeper assessment rejects it
  and the default install safely aborts (previous install untouched) —
  `doctor` spells this out. Pass `--allow-unsigned` to install such a
  build anyway: digest and signature are still verified, the plan warns
  explicitly, and `ibctrl` then clears quarantine on the installed copy
  itself (`xattr -dr com.apple.quarantine <app>`, verified afterwards),
  so that one command leaves the app launchable. The direct
  `install.sh --allow-unsigned` path does not run xattr; it prints the
  manual command instead. A signed/notarized release remains the
  supported path for a smooth first launch.
- The in-app auto-updater (`electron-updater`) reads a different feed
  (`ibodullosafarovv/Control-Releases`, per `docs/macos-release.md`). That
  pre-existing dual-channel setup is unchanged: `ibctrl`/website installs
  track `ibodullosafarovv/Control` releases.
- A stale lock whose pid has been reused by an unrelated long-lived
  process looks live until that process exits (`doctor` shows the pid).
- Uninstall removes app bundles only. A leftover
  `~/Library/LaunchAgents/com.control.studyapp.plist` is reported by
  `ibctrl doctor`, not deleted silently.
