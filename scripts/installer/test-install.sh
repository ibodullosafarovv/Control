#!/usr/bin/env bash
# Automated tests for src/website/v1/public/install.sh (served as /install.sh).
#
# Builds a small fake Control.app + DMG, serves release metadata from a
# local fixture, stubs spctl/open/process tools via PATH, and exercises:
# metadata parsing (perl/python3/grep), consent refusal, SHA-256 mismatch,
# Gatekeeper rejection, wrong bundle ID, a fresh install, an upgrade over
# an existing install, --dry-run, --launch, destination selection, and
# cleanup of temporary files / mounts on success and failure.
set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
INSTALLER="$ROOT/src/website/v1/public/install.sh"
PASS=0
FAIL=0
FAILED=""

pass() { PASS=$((PASS + 1)); printf 'PASS: %s\n' "$1"; }
fail() {
  FAIL=$((FAIL + 1)); FAILED="$FAILED\n  - $1"; printf 'FAIL: %s\n' "$1"
}
check() {
  # check <name> <condition-result 0=pass>
  if [ "$2" -eq 0 ]; then pass "$1"; else fail "$1"; fi
}

[ "$(uname -s)" = "Darwin" ] || { echo "tests require macOS" >&2; exit 1; }
[ -f "$INSTALLER" ] || { echo "installer not found: $INSTALLER" >&2; exit 1; }

WORK="$(mktemp -d "${TMPDIR:-/tmp}/control-installer-tests.XXXXXX")"
cleanup_work() {
  # Best effort: detach any fixture mount a failed test may have left.
  local mp
  for mp in "$WORK"/tmp*/control-install.*/mount; do
    [ -d "$mp" ] && hdiutil detach -force "$mp" >/dev/null 2>&1
  done
  chmod -R u+w "$WORK" 2>/dev/null
  rm -rf -- "$WORK"
}
trap cleanup_work EXIT

mkdir -p "$WORK/tmp" "$WORK/fakebin"
export HOME="$WORK/home"
mkdir -p "$HOME/Library/Application Support/Control"
INSTALL_LOCK="$HOME/Library/Application Support/Control/installation.lock"

# The installer must never read the developer's real session state in tests:
# point CONTROL_DATA_DIR at a fixture with no active session by default.
mkdir -p "$WORK/data-none"
printf '{"activeSession":null}\n' >"$WORK/data-none/data.json"
export CONTROL_DATA_DIR="$WORK/data-none"

# --- Fake app ---------------------------------------------------------------
make_fake_app() {
  # $1 = version label, $2 = bundle id
  local dest="$1" version="$2" bundle_id="$3"
  mkdir -p "$dest/Contents/MacOS" "$dest/Contents/Resources"
  cat >"$dest/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>${bundle_id}</string>
  <key>CFBundleExecutable</key><string>Control</string>
  <key>CFBundleName</key><string>Control</string>
  <key>CFBundleShortVersionString</key><string>9.9.9</string>
  <key>CFBundlePackageType</key><string>APPL</string>
</dict>
</plist>
EOF
  printf 'int main(void){return 0;}\n' | cc -x c - -arch arm64 -o "$dest/Contents/MacOS/Control"
  chmod +x "$dest/Contents/MacOS/Control"
  printf '%s\n' "$version" >"$dest/Contents/Resources/version.txt"
  codesign --force --sign - --deep "$dest" >/dev/null 2>&1
}

APP_SRC="$WORK/appsrc"
mkdir -p "$APP_SRC"
make_fake_app "$APP_SRC/Control.app" "new" "com.control.studyapp"
codesign --verify --deep --strict "$APP_SRC/Control.app" >/dev/null 2>&1
check "fake app is ad-hoc signed and verifies" $?

hdiutil create -volname Control -srcfolder "$APP_SRC" -ov -format UDZO \
  "$WORK/Control-arm64.dmg" >/dev/null 2>&1
check "fixture DMG created" $?
[ -s "$WORK/Control-arm64.dmg" ]

DIGEST=$(shasum -a 256 "$WORK/Control-arm64.dmg" | awk '{print $1}')
SIZE=$(stat -f %z "$WORK/Control-arm64.dmg")

make_release_json() {
  # $1 = output, $2 = digest, $3 = pretty|compact
  if [ "$3" = "pretty" ]; then
    cat >"$1" <<EOF
{
  "tag_name": "v9.9.9",
  "prerelease": false,
  "assets": [
    {
      "name": "Control-x64.zip",
      "browser_download_url": "https://github.com/ibodullosafarovv/Control/releases/download/v9.9.9/Control-x64.zip",
      "digest": "sha256:0000000000000000000000000000000000000000000000000000000000000000",
      "size": 1
    },
    {
      "name": "Control-arm64.dmg",
      "browser_download_url": "https://github.com/ibodullosafarovv/Control/releases/download/v9.9.9/Control-arm64.dmg",
      "digest": "sha256:${2}",
      "size": ${SIZE}
    }
  ]
}
EOF
  else
    printf '{"tag_name":"v9.9.9","prerelease":false,"assets":[{"name":"Control-x64.zip","browser_download_url":"https://github.com/ibodullosafarovv/Control/releases/download/v9.9.9/Control-x64.zip","digest":"sha256:0000000000000000000000000000000000000000000000000000000000000000","size":1},{"name":"Control-arm64.dmg","browser_download_url":"https://github.com/ibodullosafarovv/Control/releases/download/v9.9.9/Control-arm64.dmg","digest":"sha256:%s","size":%s}]}\n' "$2" "$SIZE" >"$1"
  fi
}
make_release_json "$WORK/release.json" "$DIGEST" pretty
make_release_json "$WORK/release-compact.json" "$DIGEST" compact
make_release_json "$WORK/release-bad.json" "0000000000000000000000000000000000000000000000000000000000000000" pretty

# Wrong-bundle DMG.
BAD_SRC="$WORK/badappsrc"
mkdir -p "$BAD_SRC"
make_fake_app "$BAD_SRC/Control.app" "bad" "com.example.not-control"
hdiutil create -volname Control -srcfolder "$BAD_SRC" -ov -format UDZO \
  "$WORK/Control-bad-bundle.dmg" >/dev/null 2>&1
BAD_DIGEST=$(shasum -a 256 "$WORK/Control-bad-bundle.dmg" | awk '{print $1}')
BAD_SIZE=$(stat -f %z "$WORK/Control-bad-bundle.dmg")
sed "s/${DIGEST}/${BAD_DIGEST}/; s/\"size\": ${SIZE}/\"size\": ${BAD_SIZE}/" \
  "$WORK/release.json" >"$WORK/release-bad-bundle.json"

# --- Fake commands (PATH stubs) ---------------------------------------------
cat >"$WORK/fakebin/spctl" <<'EOF'
#!/usr/bin/env bash
if [ "${FAKE_SPCTL_FAIL:-0}" = "1" ]; then
  echo "fake: rejected" >&2
  exit 3
fi
echo "fake: accepted"
exit 0
EOF
cat >"$WORK/fakebin/pgrep" <<'EOF'
#!/usr/bin/env bash
exit 1
EOF
cat >"$WORK/fakebin/pkill" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
cat >"$WORK/fakebin/osascript" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
cat >"$WORK/fakebin/open" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"${OPEN_LOG:-/dev/null}"
exit 0
EOF
chmod +x "$WORK/fakebin/"*

# run_installer <logfile> <stdin-text> <extra env assignments...> -- <args...>
# Env for every run is set by the caller via exported variables below.
run_installer() {
  local logfile="$1" input="$2"
  shift 2
  [ "$1" = "--" ] && shift
  printf '%s' "$input" | env \
    PATH="$WORK/fakebin:$PATH" \
    TMPDIR="$WORK/tmp" \
    CONTROL_INSTALL_API_URL="file://$WORK/release.json" \
    CONTROL_INSTALL_DMG_FILE="$WORK/Control-arm64.dmg" \
    OPEN_LOG="$WORK/open.log" \
    bash "$INSTALLER" "$@" >"$logfile" 2>&1
}

no_leftovers() {
  # No installer workdirs remain, and the fixture DMG is not still mounted.
  local leftovers
  leftovers=$(find "$WORK/tmp" -maxdepth 1 -name 'control-install.*' 2>/dev/null)
  [ -z "$leftovers" ] || return 1
  if hdiutil info 2>/dev/null | grep -q "control-install\.\|Control-arm64\.dmg"; then
    # hdiutil info lists mounted images only; a mention means a leak.
    return 1
  fi
  return 0
}

# --- Static checks ------------------------------------------------------------
bash -n "$INSTALLER"
check "bash syntax (bash 3.2)" $?
check "explicit no-launch overrides inherited launch" "$(
  CONTROL_INSTALL_LAUNCH=1 bash -c 'source "$1"; parse_args --no-launch; [ "$LAUNCH_MODE" = no ]' _ "$INSTALLER"
  printf '%s' "$?"
)"

if grep -Eq '^[[:space:]]*sudo[[:space:]]' "$INSTALLER"; then
  fail "installer never invokes sudo"
else
  pass "installer never invokes sudo"
fi
if grep -Eq 'xattr[[:space:]]+(-d|--delete)|spctl[[:space:]]+--master-disable|spctl[[:space:]]+--add|--force[[:space:]]+--sign' "$INSTALLER"; then
  fail "installer contains no Gatekeeper/quarantine bypass"
else
  pass "installer contains no Gatekeeper/quarantine bypass"
fi
if grep -q "pkill" "$INSTALLER"; then
  fail "installer never force-kills Control"
else
  pass "installer never force-kills Control"
fi
case "$(cat "$INSTALLER")" in
  *"https://api.github.com/repos/"*"ibodullosafarovv/Control"*) pass "installer targets ibodullosafarovv/Control latest release" ;;
  *) fail "installer targets ibodullosafarovv/Control latest release" ;;
esac

bash "$INSTALLER" --help >"$WORK/help.log" 2>&1
check "--help exits 0" $?
grep -q -- "--dry-run" "$WORK/help.log"
check "--help documents --dry-run" $?

# --- Parser unit tests (sourced functions) ------------------------------------
parser_case() {
  # $1 = name, $2 = parser, $3 = json file, $4 = expected digest
  local name="$1" parser="$2" json="$3" want_digest="$4" out
  out=$(
    CONTROL_INSTALL_JSON_PARSER="$parser" bash -c '
      source "$1" >/dev/null 2>&1
      parse_release "$2"
      printf "%s|%s|%s|%s" "$RELEASE_TAG" "$ASSET_URL" "$ASSET_DIGEST" "$ASSET_SIZE"
    ' _ "$INSTALLER" "$json" 2>/dev/null
  )
  case "$out" in
    "v9.9.9|https://github.com/ibodullosafarovv/Control/releases/download/v9.9.9/Control-arm64.dmg|${want_digest}|"*)
      pass "$name" ;;
    *) fail "$name (got: $out)" ;;
  esac
}
parser_case "perl parses pretty JSON, picks correct asset" perl "$WORK/release.json" "$DIGEST"
parser_case "perl parses compact JSON" perl "$WORK/release-compact.json" "$DIGEST"
parser_case "python3 parses pretty JSON" python3 "$WORK/release.json" "$DIGEST"
parser_case "python3 parses compact JSON" python3 "$WORK/release-compact.json" "$DIGEST"
parser_case "grep fallback parses pretty JSON" grep "$WORK/release.json" "$DIGEST"

# An authenticated CLI parent supplies the release it already validated and
# the user approved. A missing API fixture proves there is no second fetch.
ln -s "$$:cli" "$INSTALL_LOCK"
approved_install() {
  local log="$1" url="$2" digest="$3" size="$4"
  env PATH="$WORK/fakebin:$PATH" TMPDIR="$WORK/tmp" \
    CONTROL_INSTALL_LOCK_HELD=1 CONTROL_INSTALL_API_URL="file://$WORK/missing-release.json" \
    CONTROL_INSTALL_DMG_FILE="$WORK/Control-arm64.dmg" \
    CONTROL_INSTALL_APPROVED_TAG=v9.9.9 CONTROL_INSTALL_APPROVED_URL="$url" \
    CONTROL_INSTALL_APPROVED_SHA256="$digest" CONTROL_INSTALL_APPROVED_SIZE="$size" \
    bash "$INSTALLER" --yes --dry-run --no-launch --dest-dir "$WORK/approved-apps" >"$log" 2>&1
}
approved_url="https://github.com/ibodullosafarovv/Control/releases/download/v9.9.9/Control-arm64.dmg"
approved_install "$WORK/approved.log" "$approved_url" "$DIGEST" "$SIZE"
check "CLI approved metadata verifies without another release fetch" $?
grep -q 'Using the approved Control release' "$WORK/approved.log"
check "CLI approved metadata path is reported" $?
approved_install "$WORK/approved-bad-url.log" "https://example.invalid/Control-arm64.dmg" "$DIGEST" "$SIZE"
[ $? -ne 0 ] && grep -q 'Refusing unexpected download URL' "$WORK/approved-bad-url.log"
check "CLI approved metadata rejects an unexpected URL" $?
approved_install "$WORK/approved-bad-digest.log" "${approved_url}" "$(printf '%064d' 0)" "$SIZE"
[ $? -ne 0 ] && grep -q 'SHA-256 mismatch' "$WORK/approved-bad-digest.log"
check "CLI approved metadata still verifies artifact digest" $?
approved_install "$WORK/approved-bad-size.log" "$approved_url" "$DIGEST" 0
[ $? -ne 0 ] && grep -q 'invalid asset size' "$WORK/approved-bad-size.log"
check "CLI approved metadata rejects invalid size" $?
approved_install "$WORK/approved-size-mismatch.log" "$approved_url" "$DIGEST" "$((SIZE + 1))"
[ $? -ne 0 ] && grep -q 'Downloaded file size mismatch' "$WORK/approved-size-mismatch.log"
check "CLI approved metadata still verifies artifact size" $?
rm -f "$INSTALL_LOCK"
approved_install "$WORK/approved-no-parent-lock.log" "$approved_url" "$DIGEST" "$SIZE"
[ $? -ne 0 ] && grep -q 'parent does not hold the installation lock' "$WORK/approved-no-parent-lock.log" \
  && ! grep -q 'Using the approved Control release' "$WORK/approved-no-parent-lock.log"
check "CLI approved metadata requires the parent-held lock" $?

env PATH="$WORK/fakebin:$PATH" TMPDIR="$WORK/tmp" \
  CONTROL_INSTALL_LOCK_HELD=0 CONTROL_INSTALL_API_URL="file://$WORK/missing-release.json" \
  CONTROL_INSTALL_APPROVED_TAG=v9.9.9 CONTROL_INSTALL_APPROVED_URL="$approved_url" \
  CONTROL_INSTALL_APPROVED_SHA256="$DIGEST" CONTROL_INSTALL_APPROVED_SIZE="$SIZE" \
  bash "$INSTALLER" --yes --dry-run --no-launch --dest-dir "$WORK/standalone-apps" >"$WORK/standalone-fetch.log" 2>&1
[ $? -ne 0 ] && grep -q 'Fetching the latest stable Control release' "$WORK/standalone-fetch.log"
check "standalone installer still fetches release metadata" $?

# --- Behaviour tests -----------------------------------------------------------
# Consent refused.
run_installer "$WORK/decline.log" "n
" -- --dest-dir "$WORK/dest-decline"
rc=$?
[ $rc -ne 0 ] && [ ! -e "$WORK/dest-decline/Control.app" ] && grep -q "cancelled" "$WORK/decline.log"
check "declining consent installs nothing" $?
no_leftovers; check "decline leaves no temp files" $?

# SHA-256 mismatch.
printf 'y\n' | env PATH="$WORK/fakebin:$PATH" TMPDIR="$WORK/tmp" \
  CONTROL_INSTALL_API_URL="file://$WORK/release-bad.json" \
  CONTROL_INSTALL_DMG_FILE="$WORK/Control-arm64.dmg" \
  bash "$INSTALLER" --dest-dir "$WORK/dest-badsum" >"$WORK/badsum.log" 2>&1
rc=$?
[ $rc -ne 0 ] && [ ! -e "$WORK/dest-badsum/Control.app" ] && grep -q "SHA-256 mismatch" "$WORK/badsum.log"
check "SHA-256 mismatch aborts before install" $?
no_leftovers; check "checksum failure cleans up temp files" $?

# Gatekeeper rejection (stubbed spctl fails).
printf 'y\n' | env PATH="$WORK/fakebin:$PATH" TMPDIR="$WORK/tmp" FAKE_SPCTL_FAIL=1 \
  CONTROL_INSTALL_API_URL="file://$WORK/release.json" \
  CONTROL_INSTALL_DMG_FILE="$WORK/Control-arm64.dmg" \
  bash "$INSTALLER" --dest-dir "$WORK/dest-gk" >"$WORK/gk.log" 2>&1
rc=$?
[ $rc -ne 0 ] && [ ! -e "$WORK/dest-gk/Control.app" ] && grep -q "Gatekeeper rejected" "$WORK/gk.log" \
  && grep -q -- "--allow-unsigned" "$WORK/gk.log"
check "Gatekeeper rejection aborts before install and names the opt-in" $?
no_leftovers; check "Gatekeeper failure unmounts and cleans up" $?

# Gatekeeper rejection with explicit --allow-unsigned: signature and
# digest still verified (stubbed spctl fails, codesign is real), install
# proceeds with loud warnings.
printf '' | env PATH="$WORK/fakebin:$PATH" TMPDIR="$WORK/tmp" FAKE_SPCTL_FAIL=1 \
  CONTROL_INSTALL_API_URL="file://$WORK/release.json" \
  CONTROL_INSTALL_DMG_FILE="$WORK/Control-arm64.dmg" \
  bash "$INSTALLER" --yes --allow-unsigned --no-launch --dest-dir "$WORK/dest-unsigned" >"$WORK/unsigned.log" 2>&1
rc=$?
[ $rc -eq 0 ] && [ -d "$WORK/dest-unsigned/Control.app" ] \
  && grep -q "Installing anyway" "$WORK/unsigned.log" \
  && grep -q "Unsigned build" "$WORK/unsigned.log"
check "--allow-unsigned installs despite Gatekeeper rejection, with warnings" $?
no_leftovers; check "unsigned install cleans up temp files" $?

# Wrong bundle ID.
printf 'y\n' | env PATH="$WORK/fakebin:$PATH" TMPDIR="$WORK/tmp" \
  CONTROL_INSTALL_API_URL="file://$WORK/release-bad-bundle.json" \
  CONTROL_INSTALL_DMG_FILE="$WORK/Control-bad-bundle.dmg" \
  bash "$INSTALLER" --dest-dir "$WORK/dest-bundle" >"$WORK/bundle.log" 2>&1
rc=$?
[ $rc -ne 0 ] && [ ! -e "$WORK/dest-bundle/Control.app" ] && grep -q "unexpected bundle ID" "$WORK/bundle.log"
check "wrong bundle ID aborts before install" $?

# Fresh install.
mkdir -p "$WORK/userdata"; printf 'keep me\n' >"$WORK/userdata/data.json"
run_installer "$WORK/fresh.log" "y
n
" -- --dest-dir "$WORK/dest-fresh"
rc=$?
[ $rc -eq 0 ] && [ "$(cat "$WORK/dest-fresh/Control.app/Contents/Resources/version.txt" 2>/dev/null)" = "new" ]
check "fresh install succeeds" $?
[ "$(cat "$WORK/userdata/data.json")" = "keep me" ]
check "fresh install leaves user data untouched" $?
no_leftovers; check "successful install cleans up temp files" $?
leftovers=$(find "$WORK/dest-fresh" -maxdepth 1 -name '.Control.app.*' 2>/dev/null)
[ -z "$leftovers" ]
check "successful install leaves no staging/backup bundles" $?

# Upgrade over an existing install: stale files must not survive the swap,
# sibling user data must survive.
mkdir -p "$WORK/dest-upgrade"
make_fake_app "$WORK/dest-upgrade/Control.app" "old" "com.control.studyapp"
printf 'stale\n' >"$WORK/dest-upgrade/Control.app/Contents/Resources/stale.txt"
printf 'keep me too\n' >"$WORK/dest-upgrade/user-data.txt"
run_installer "$WORK/upgrade.log" "y
n
" -- --dest-dir "$WORK/dest-upgrade"
rc=$?
[ $rc -eq 0 ] && [ "$(cat "$WORK/dest-upgrade/Control.app/Contents/Resources/version.txt")" = "new" ] && \
  [ ! -e "$WORK/dest-upgrade/Control.app/Contents/Resources/stale.txt" ]
check "upgrade replaces bundle cleanly (no stale files)" $?
[ "$(cat "$WORK/dest-upgrade/user-data.txt")" = "keep me too" ]
check "upgrade preserves sibling user data" $?

# Dry run installs nothing.
run_installer "$WORK/dry.log" "y
" -- --dry-run --dest-dir "$WORK/dest-dry"
rc=$?
[ $rc -eq 0 ] && [ ! -e "$WORK/dest-dry/Control.app" ] && grep -q "would be installed" "$WORK/dry.log"
check "--dry-run verifies but installs nothing" $?

# Launch flag uses `open` on the installed app (stubbed).
: >"$WORK/open.log"
printf '' | env PATH="$WORK/fakebin:$PATH" TMPDIR="$WORK/tmp" \
  CONTROL_INSTALL_API_URL="file://$WORK/release.json" \
  CONTROL_INSTALL_DMG_FILE="$WORK/Control-arm64.dmg" OPEN_LOG="$WORK/open.log" \
  bash "$INSTALLER" --yes --launch --dest-dir "$WORK/dest-launch" >"$WORK/launch.log" 2>&1
rc=$?
[ $rc -eq 0 ] && grep -q "$WORK/dest-launch/Control.app" "$WORK/open.log"
check "--launch opens the installed app" $?

# Default destination: writable system dir wins.
mkdir -p "$WORK/sysapps" "$WORK/userapps"
printf 'y\nn\n' | env PATH="$WORK/fakebin:$PATH" TMPDIR="$WORK/tmp" \
  CONTROL_INSTALL_API_URL="file://$WORK/release.json" \
  CONTROL_INSTALL_DMG_FILE="$WORK/Control-arm64.dmg" \
  CONTROL_INSTALL_SYSTEM_APPS_DIR="$WORK/sysapps" \
  CONTROL_INSTALL_USER_APPS_DIR="$WORK/userapps" \
  bash "$INSTALLER" >"$WORK/dest-sys.log" 2>&1
rc=$?
[ $rc -eq 0 ] && [ -d "$WORK/sysapps/Control.app" ] && [ ! -e "$WORK/userapps/Control.app" ]
check "default install prefers writable /Applications" $?

# Default destination: unwritable system dir falls back to ~/Applications.
chmod 555 "$WORK/sysapps"
printf 'y\nn\n' | env PATH="$WORK/fakebin:$PATH" TMPDIR="$WORK/tmp" \
  CONTROL_INSTALL_API_URL="file://$WORK/release.json" \
  CONTROL_INSTALL_DMG_FILE="$WORK/Control-arm64.dmg" \
  CONTROL_INSTALL_SYSTEM_APPS_DIR="$WORK/sysapps" \
  CONTROL_INSTALL_USER_APPS_DIR="$WORK/userapps" \
  bash "$INSTALLER" >"$WORK/dest-user.log" 2>&1
rc=$?
chmod 755 "$WORK/sysapps"
# The system copy from the previous test exists but is unwritable, so the
# installer must update/install the user copy instead of failing or sudo-ing.
[ $rc -eq 0 ] && [ -d "$WORK/userapps/Control.app" ]
check "unwritable /Applications falls back to ~/Applications without sudo" $?

# Active focus session: refuse before installing anything.
mkdir -p "$WORK/data-active"
printf '{"activeSession":{"id":"fixture-session"}}\n' >"$WORK/data-active/data.json"
printf 'y\n' | env PATH="$WORK/fakebin:$PATH" TMPDIR="$WORK/tmp" \
  CONTROL_DATA_DIR="$WORK/data-active" \
  CONTROL_INSTALL_API_URL="file://$WORK/release.json" \
  CONTROL_INSTALL_DMG_FILE="$WORK/Control-arm64.dmg" \
  bash "$INSTALLER" --dest-dir "$WORK/dest-focus" >"$WORK/focus.log" 2>&1
rc=$?
[ $rc -ne 0 ] && [ ! -e "$WORK/dest-focus/Control.app" ] && grep -q "focus session is active" "$WORK/focus.log"
check "active focus session blocks installation untouched" $?
no_leftovers; check "focus refusal cleans up temp files and lock" $?

# Concurrent installer: a live lock owner blocks a second run.
sleep 60 &
LOCK_OWNER=$!
ln -s "$LOCK_OWNER" "$INSTALL_LOCK"
printf 'y\n' | env PATH="$WORK/fakebin:$PATH" TMPDIR="$WORK/tmp" \
  CONTROL_INSTALL_API_URL="file://$WORK/release.json" \
  CONTROL_INSTALL_DMG_FILE="$WORK/Control-arm64.dmg" \
  bash "$INSTALLER" --dest-dir "$WORK/dest-lock" >"$WORK/lock.log" 2>&1
rc=$?
kill "$LOCK_OWNER" 2>/dev/null; wait "$LOCK_OWNER" 2>/dev/null
rm -f "$INSTALL_LOCK"
[ $rc -ne 0 ] && [ ! -e "$WORK/dest-lock/Control.app" ] && grep -q "already in progress" "$WORK/lock.log"
check "concurrent installer is refused by the lock" $?

# A dead owner is retained because a filesystem child may still be running.
sh -c 'exit 0' &
DEAD_OWNER=$!
wait "$DEAD_OWNER" 2>/dev/null
ln -s "$DEAD_OWNER" "$INSTALL_LOCK"
run_installer "$WORK/stale-lock.log" "y
n
" -- --dest-dir "$WORK/dest-stale-lock"
rc=$?
[ $rc -ne 0 ] && [ "$(readlink "$INSTALL_LOCK")" = "$DEAD_OWNER" ] && [ ! -e "$WORK/dest-stale-lock/Control.app" ]
check "stale installation lock requires inspection" $?
rm -f "$INSTALL_LOCK"
no_leftovers; check "stale-lock recovery cleans up temp files and lock" $?
[ ! -L "$INSTALL_LOCK" ]
check "successful install releases the lock" $?

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if [ "$FAIL" -gt 0 ]; then
  printf 'Failures:%b\n' "$FAILED" >&2
  exit 1
fi
echo "ALL INSTALLER TESTS PASSED"
