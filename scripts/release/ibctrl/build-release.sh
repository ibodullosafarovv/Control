#!/usr/bin/env bash
# Builds the ibctrl release artifacts into IBCTRL_DIST_DIR
# (default: <repo>/release/cli, git-ignored):
#
#   ibctrl-<version>-arm64.tar.gz   single-file native arm64 binary (Homebrew)
#   ibctrl-<version>.tar.gz         full CLI source tree (audit/reproducibility)
#   SHA256SUMS                      checksums for both archives
#   manifest.json                   version, commit, artifact checksums
#
# The installer embedded in the binary is synced from
# src/website/v1/public/install.sh first, so a release can never ship a stale
# copy of the canonical engine.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
VERSION="$(sed -n 's/.*static let value = "\([^"]*\)".*/\1/p' "$ROOT/src/cli/Sources/IBCtrlCore/Version.swift" | head -1)"
[ -n "$VERSION" ] || { echo "build-release: could not read CLI version" >&2; exit 1; }
[ "$(uname -s)" = "Darwin" ] || { echo "build-release: macOS required" >&2; exit 1; }
[ "$(uname -m)" = "arm64" ] || { echo "build-release: Apple silicon required" >&2; exit 1; }

bash "$ROOT/scripts/release/ibctrl/sync-installer.sh"

BUILD_LOG="$(mktemp "${TMPDIR:-/tmp}/ibctrl-build.XXXXXX")"
trap 'rm -f "$BUILD_LOG"' EXIT
swift build -c release --package-path "$ROOT/src/cli" >"$BUILD_LOG" 2>&1 || {
  cat "$BUILD_LOG" >&2
  echo "build-release: swift build failed" >&2
  exit 1
}
BIN="$ROOT/src/cli/.build/release/ibctrl"
[ -x "$BIN" ] || { echo "build-release: binary missing at $BIN" >&2; exit 1; }

# arm64 Mach-O requires a signature to run at all; the linker provides an
# ad-hoc one, and we normalize it explicitly so archives are stable.
codesign --force --sign - "$BIN" >/dev/null 2>&1 || \
  codesign --force --sign - --timestamp=none "$BIN" >/dev/null
codesign --verify --strict "$BIN" || { echo "build-release: signature verification failed" >&2; exit 1; }
case "$(lipo -archs "$BIN")" in
  arm64) ;;
  *) echo "build-release: expected arm64-only binary, got $(lipo -archs "$BIN")" >&2; exit 1 ;;
esac

# Smoke checks on the exact artifact that will ship.
"$BIN" --version >/dev/null
"$BIN" version --offline >/dev/null
"$BIN" status --offline >/dev/null

DIST="${IBCTRL_DIST_DIR:-$ROOT/release/cli}"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/ibctrl-release.XXXXXX")"
trap 'rm -rf "$STAGE"; rm -f "$BUILD_LOG"' EXIT
mkdir -p "$DIST" "$STAGE/bin" "$STAGE/src/ibctrl-$VERSION"

cp "$BIN" "$STAGE/bin/ibctrl"
chmod +x "$STAGE/bin/ibctrl"
tar -czf "$DIST/ibctrl-$VERSION-arm64.tar.gz" -C "$STAGE/bin" ibctrl

cp "$ROOT/src/cli/Package.swift" "$ROOT/src/cli/README.md" "$STAGE/src/ibctrl-$VERSION/"
cp -R "$ROOT/src/cli/Sources" "$ROOT/src/cli/Tests" "$STAGE/src/ibctrl-$VERSION/"
find "$STAGE/src" -name '.DS_Store' -delete
tar -czf "$DIST/ibctrl-$VERSION.tar.gz" -C "$STAGE/src" "ibctrl-$VERSION"

rm -rf "$STAGE"
trap 'rm -f "$BUILD_LOG"' EXIT

(cd "$DIST" && shasum -a 256 "ibctrl-$VERSION-arm64.tar.gz" "ibctrl-$VERSION.tar.gz" >SHA256SUMS)
BIN_SHA="$(shasum -a 256 "$BIN" | awk '{print $1}')"
COMMIT="$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || printf 'unknown')"
cat >"$DIST/manifest.json" <<EOF
{
  "applicationName": "ibctrl",
  "version": "$VERSION",
  "architecture": "arm64",
  "signature": "adhoc",
  "binarySha256": "$BIN_SHA",
  "gitCommit": "$COMMIT",
  "artifacts": [
    "ibctrl-$VERSION-arm64.tar.gz",
    "ibctrl-$VERSION.tar.gz",
    "SHA256SUMS"
  ]
}
EOF

printf 'built ibctrl %s\n' "$VERSION"
ls -lh "$DIST"
cat "$DIST/SHA256SUMS"
