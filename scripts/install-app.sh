#!/usr/bin/env bash
#
# Installs the packaged Control.app into every location where Control is
# already installed, so the copy the user launches is never an older build.
#
# Locations:
#   - /Applications/Control.app is the normal drag-to-Applications install.
#     /Applications is writable by admins, so a normal admin user needs no
#     elevation.
#   - ~/Applications/Control.app is the per-user fallback (and what this
#     script creates when Control is not installed yet). macOS treats it as a
#     first-class Applications folder: Launchpad, Spotlight and the widget
#     gallery all pick it up.
#
# Both locations use the same bundle id. If both copies exist they must be
# replaced with the same build, otherwise macOS may launch — and register the
# WidgetKit extension from — the stale copy. The script therefore updates
# every existing install and stops a running Control from ANY path first.
#
# The WidgetKit extension must keep a stable on-disk path. PlugInKit
# registers the .appex by absolute path, so moving the app would make the
# widget re-register under a new path and lose its existing instances. This
# script only ever replaces these two fixed locations.
#
# Usage:
#   npm run install:app          # packages (--dir) and installs
#   bash scripts/install-app.sh  # installs an existing release/mac-arm64 build

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$REPO_ROOT/release/mac-arm64/Control.app"
SYSTEM_TARGET="/Applications/Control.app"
USER_TARGET="$HOME/Applications/Control.app"
APPEX_REL="Contents/PlugIns/ControlWidgetsExtension.appex"
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
CONTROL_PROCESS_PATTERN="Control.app/Contents/MacOS/Control$"

die() { echo "error: $*" >&2; exit 1; }

[ -d "$SRC" ] || die "$SRC not found - run 'npm run package:mac' first."
[ -d "$SRC/$APPEX_REL" ] || die "the WidgetKit extension is missing from the build ($SRC/$APPEX_REL)."

# Update every existing install. If none exists, create the per-user copy.
TARGETS=()
for candidate in "$SYSTEM_TARGET" "$USER_TARGET"; do
  [ -d "$candidate" ] || continue
  if [ ! -w "$candidate" ]; then
    echo "warning: cannot write $candidate - skipping" >&2
    continue
  fi
  TARGETS+=("$candidate")
done
if [ "${#TARGETS[@]}" -eq 0 ]; then
  TARGETS=("$USER_TARGET")
fi

# 1. Stop a running app from any install path so every bundle can be replaced
#    cleanly (and so macOS cannot keep activating an old process afterward).
if pgrep -f "$CONTROL_PROCESS_PATTERN" >/dev/null 2>&1; then
  echo "==> Quitting the running app"
  osascript -e 'tell application id "com.control.studyapp" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 20); do
    pgrep -f "$CONTROL_PROCESS_PATTERN" >/dev/null 2>&1 || break
    sleep 0.25
  done
  pkill -f "$CONTROL_PROCESS_PATTERN" >/dev/null 2>&1 || true
  sleep 0.5
fi

# 2. Replace each bundle. `ditto` preserves symlinks, permissions and extended
#    attributes; `cp -R` mangles the Electron framework symlinks.
for TARGET in "${TARGETS[@]}"; do
  PARENT="$(dirname "$TARGET")"
  mkdir -p "$PARENT"
  [ -w "$PARENT" ] || die "cannot write to $PARENT"
  rm -rf "$TARGET"
  ditto "$SRC" "$TARGET"
  echo "==> Installed -> $TARGET"

  # 3. Re-register with LaunchServices so PlugInKit picks up the embedded
  #    WidgetKit extension (the .appex) and refreshes its registration.
  if [ -x "$LSREGISTER" ]; then
    "$LSREGISTER" -f "$TARGET" >/dev/null 2>&1 || true
  fi

  # 4. Sanity check: the extension must be embedded inside the app, never beside it.
  [ -d "$TARGET/$APPEX_REL" ] || die "the WidgetKit extension is missing from $TARGET"
done

# 5. Relaunch the primary (system-wide) install when present.
open "${TARGETS[0]}"
echo "==> Relaunched Control (${TARGETS[0]})"
