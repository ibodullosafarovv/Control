#!/usr/bin/env bash
# Publishes (or updates) the Homebrew formula for ibctrl in the tap repo
# github.com/ibodullosafarovv/homebrew-tap.
#
# Usage:
#   publish-tap.sh --version 0.1.0 --sha256 <hex-of-arm64-tarball>
#                  [--tap-dir DIR] [--dry-run]
#
# The formula installs the prebuilt arm64 tarball from the ibctrl GitHub
# prerelease in ibodullosafarovv/Control. The release MUST be a prerelease:
# a non-prerelease ibctrl release would become the repo's "Latest" release
# and break the website installer, which fetches releases/latest.
#
# Creates the tap repo (public, via gh) if it does not exist yet. Commits
# only when the formula actually changes.
set -euo pipefail

VERSION="" SHA256="" TAP_DIR="" DRY_RUN=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --version) VERSION="$2"; shift 2 ;;
    --sha256) SHA256="$2"; shift 2 ;;
    --tap-dir) TAP_DIR="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    *) echo "publish-tap: unknown argument $1" >&2; exit 2 ;;
  esac
done
[ -n "$VERSION" ] || { echo "publish-tap: --version is required" >&2; exit 2; }
[ -n "$SHA256" ] || { echo "publish-tap: --sha256 is required" >&2; exit 2; }
case "$SHA256" in
  *[!0-9a-f]*|'') echo "publish-tap: --sha256 must be lowercase hex" >&2; exit 2 ;;
esac
[ "${#SHA256}" -eq 64 ] || { echo "publish-tap: --sha256 must be 64 hex characters" >&2; exit 2; }

URL="https://github.com/ibodullosafarovv/Control/releases/download/ibctrl-v$VERSION/ibctrl-$VERSION-arm64.tar.gz"

FORMULA="$(cat <<EOF
class Ibctrl < Formula
  desc "Official native CLI to install and manage Control for macOS"
  homepage "https://control.ibodullo.dev/download/"
  version "$VERSION"
  url "$URL"
  sha256 "$SHA256"

  depends_on macos: :ventura

  def install
    bin.install "ibctrl"
  end

  test do
    assert_match "ibctrl", shell_output("#{bin}/ibctrl --help")
    assert_match "$VERSION", shell_output("#{bin}/ibctrl version --offline")
  end
end
EOF
)"

if [ "$DRY_RUN" = 1 ]; then
  printf '%s\n' "$FORMULA"
  exit 0
fi

# --- Tap checkout ------------------------------------------------------------
if [ -z "$TAP_DIR" ]; then
  TAP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/homebrew-tap.XXXXXX")"
  CREATED_TMP=1
else
  CREATED_TMP=0
fi
cleanup() { [ "$CREATED_TMP" = 1 ] && rm -rf "$TAP_DIR"; }
trap cleanup EXIT

if [ ! -d "$TAP_DIR/.git" ]; then
  if gh repo view ibodullosafarovv/homebrew-tap >/dev/null 2>&1; then
    gh repo clone ibodullosafarovv/homebrew-tap "$TAP_DIR" >/dev/null
  else
    # gh repo create takes no clone destination; create, then clone.
    gh repo create ibodullosafarovv/homebrew-tap --public \
      --description "Homebrew tap for ibodullo.dev tools (ibctrl)" >/dev/null
    gh repo clone ibodullosafarovv/homebrew-tap "$TAP_DIR" >/dev/null
  fi
fi

mkdir -p "$TAP_DIR/Formula"
printf '%s\n' "$FORMULA" >"$TAP_DIR/Formula/ibctrl.rb"
ruby -c "$TAP_DIR/Formula/ibctrl.rb" >/dev/null || { echo "publish-tap: formula syntax check failed" >&2; exit 1; }

cd "$TAP_DIR"
git add Formula/ibctrl.rb
if git diff --cached --quiet; then
  printf 'publish-tap: formula already at version %s; nothing to publish\n' "$VERSION"
  exit 0
fi
git commit -m "ibctrl $VERSION" >/dev/null
git push origin HEAD:main
printf 'publish-tap: published ibctrl %s to ibodullosafarovv/homebrew-tap\n' "$VERSION"
printf 'install with: brew install ibodullosafarovv/tap/ibctrl\n'
