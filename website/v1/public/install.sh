#!/usr/bin/env bash
# Control terminal installer for macOS (Apple silicon).
#
#   curl -fsSL https://control.ibodullo.dev/install.sh -o /tmp/control-install.sh && bash /tmp/control-install.sh
#
# Downloads the latest stable Control-arm64.dmg from the public GitHub
# repository ibodullosafarovv/Control, verifies its SHA-256 digest against
# the release metadata, verifies the app signature and Gatekeeper
# assessment, then installs into /Applications or ~/Applications.
# Nothing is installed without explicit consent, no administrator
# privileges are requested, and Gatekeeper is never bypassed.
set -euo pipefail

CONTROL_REPO="${CONTROL_INSTALL_REPO:-ibodullosafarovv/Control}"
ASSET_NAME="Control-arm64.dmg"
API_URL="${CONTROL_INSTALL_API_URL:-https://api.github.com/repos/${CONTROL_REPO}/releases/latest}"
EXPECTED_BUNDLE_ID="com.control.studyapp"
APP_NAME="Control.app"

ASSUME_YES=0
LAUNCH_MODE="prompt" # prompt|yes|no
DRY_RUN=0
DEST_DIR_OVERRIDE=""

WORKDIR=""
MOUNT_POINT=""
MOUNTED=0
STAGING_PATH=""

info() { printf '%s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Control terminal installer (macOS, Apple silicon)

Usage: bash install.sh [options]

Options:
  --yes          Skip the installation consent prompt (still prints the plan)
  --launch       Launch Control after a successful install
  --no-launch    Do not ask to launch Control after installation
  --dry-run      Download and verify, print where Control would be installed, install nothing
  --dest-dir DIR Install into DIR/Control.app instead of choosing a standard location
  -h, --help     Show this help

Environment overrides (advanced/testing):
  CONTROL_INSTALL_REPO              GitHub repo, default ibodullosafarovv/Control
  CONTROL_INSTALL_API_URL           Release API URL (default: latest release of the repo)
  CONTROL_INSTALL_DMG_FILE          Use this local DMG file instead of downloading
  CONTROL_INSTALL_DEST_DIR          Same as --dest-dir
  CONTROL_INSTALL_SYSTEM_APPS_DIR   Default /Applications
  CONTROL_INSTALL_USER_APPS_DIR     Default ~/Applications
  CONTROL_INSTALL_YES=1             Same as --yes
  CONTROL_INSTALL_LAUNCH=1          Same as --launch
  CONTROL_INSTALL_JSON_PARSER       perl|python3|grep (default: first available)
EOF
}

cleanup() {
  if [ "$MOUNTED" = 1 ] && [ -n "$MOUNT_POINT" ]; then
    hdiutil detach "$MOUNT_POINT" >/dev/null 2>&1 || \
      hdiutil detach -force "$MOUNT_POINT" >/dev/null 2>&1 || true
    MOUNTED=0
  fi
  # Remove only this run's staging bundle, never a user install.
  case "$STAGING_PATH" in
    */.Control.app.installing.*) rm -rf -- "$STAGING_PATH" ;;
  esac
  case "$WORKDIR" in
    */control-install.*) rm -rf -- "$WORKDIR" ;;
  esac
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1"
}

lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }

prompt_yes_no() {
  # $1 = question. Returns 0 for yes, 1 otherwise. Default is always No.
  local question="$1" reply=""
  if [ -t 0 ]; then
    printf '%s [y/N] ' "$question" >&2
    read -r reply </dev/tty || reply=""
  else
    printf '%s [y/N] ' "$question" >&2
    read -r reply || reply=""
  fi
  case "$(lower "$reply")" in
    y|yes) return 0 ;;
    *) return 1 ;;
  esac
}

sha256_of() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    openssl dgst -sha256 -r "$1" | awk '{print $1}'
  fi
}

file_size() {
  stat -f %z "$1" 2>/dev/null || stat -c %s "$1" 2>/dev/null || wc -c <"$1" | tr -d ' '
}

human_size() {
  awk -v n="$1" 'BEGIN { if (n >= 1048576) printf "%.1f MB", n/1048576; else if (n >= 1024) printf "%.1f KB", n/1024; else printf "%d B", n }'
}

# --- Release metadata -------------------------------------------------------
# Sets RELEASE_TAG, ASSET_URL, ASSET_DIGEST (lowercase hex, no prefix), ASSET_SIZE.
RELEASE_TAG=""
ASSET_URL=""
ASSET_DIGEST=""
ASSET_SIZE=""

parse_release_grep() {
  # Fallback for GitHub's pretty-printed JSON. Fails loudly if the expected
  # fields are not present (e.g. an error response), never guesses.
  local json="$1"
  RELEASE_TAG=$(grep -m1 -E '"tag_name"[[:space:]]*:' "$json" | sed -E 's/.*"tag_name"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/') || true
  # The asset block is the object carrying our asset name; fields follow it.
  local block
  block=$(awk -v name="\"$ASSET_NAME\"" '
    index($0, "\"name\":") && index($0, name) {found=1}
    found {print}
    found && /^    \}/ {exit}
  ' "$json")
  ASSET_URL=$(printf '%s\n' "$block" | grep -m1 -E '"browser_download_url"[[:space:]]*:' | sed -E 's/.*"browser_download_url"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/') || true
  ASSET_DIGEST=$(printf '%s\n' "$block" | grep -m1 -E '"digest"[[:space:]]*:[[:space:]]*"sha256:' | sed -E 's/.*"digest"[[:space:]]*:[[:space:]]*"sha256:([0-9A-Fa-f]+)".*/\1/') || true
  ASSET_SIZE=$(printf '%s\n' "$block" | grep -m1 -E '"size"[[:space:]]*:' | sed -E 's/.*"size"[[:space:]]*:[[:space:]]*([0-9]+).*/\1/') || true
}

parse_release_perl() {
  local json="$1" out
  out=$(perl -MJSON::PP -e '
    my ($file, $asset) = @ARGV;
    local $/;
    open(my $fh, "<", $file) or die "cannot open $file";
    my $data = <$fh>;
    my $rel = JSON::PP->new->decode($data);
    die "unexpected release JSON\n" unless ref $rel eq "HASH" && $rel->{tag_name};
    for my $a (@{$rel->{assets} || []}) {
      next unless ($a->{name} // "") eq $asset;
      my $d = $a->{digest} // "";
      $d = lc $1 if $d =~ /^sha256:([0-9A-Fa-f]+)$/;
      print join("\t", $rel->{tag_name}, $a->{browser_download_url} // "", $d, $a->{size} // ""), "\n";
      exit 0;
    }
    die "asset $asset not found in release\n";
  ' "$json" "$ASSET_NAME" 2>/dev/null) || return 1
  IFS="$(printf '\t')" read -r RELEASE_TAG ASSET_URL ASSET_DIGEST ASSET_SIZE <<EOF
$out
EOF
}

parse_release_python3() {
  local json="$1" out
  out=$(python3 -c '
import json, sys
rel = json.load(open(sys.argv[1]))
for a in rel.get("assets", []):
    if a.get("name") == sys.argv[2]:
        d = a.get("digest", "")
        if d.lower().startswith("sha256:"):
            d = d[7:]
        print("\t".join([rel.get("tag_name", ""), a.get("browser_download_url", ""), d.lower(), str(a.get("size", ""))]))
        sys.exit(0)
sys.exit(1)
' "$json" "$ASSET_NAME" 2>/dev/null) || return 1
  IFS="$(printf '\t')" read -r RELEASE_TAG ASSET_URL ASSET_DIGEST ASSET_SIZE <<EOF
$out
EOF
}

parse_release() {
  local json="$1" parser="${CONTROL_INSTALL_JSON_PARSER:-}"
  RELEASE_TAG=""; ASSET_URL=""; ASSET_DIGEST=""; ASSET_SIZE=""
  if [ -z "$parser" ]; then
    if command -v perl >/dev/null 2>&1; then parser="perl";
    elif command -v python3 >/dev/null 2>&1; then parser="python3";
    else parser="grep"; fi
  fi
  case "$parser" in
    perl) parse_release_perl "$json" || die "Could not parse release metadata with perl (is $API_URL a valid release response?)." ;;
    python3) parse_release_python3 "$json" || die "Could not parse release metadata with python3 (is $API_URL a valid release response?)." ;;
    grep) parse_release_grep "$json" ;;
    *) die "Unknown CONTROL_INSTALL_JSON_PARSER: $parser" ;;
  esac

  [ -n "$RELEASE_TAG" ] || die "Release metadata has no tag_name. The latest stable release could not be identified."
  case "$RELEASE_TAG" in
    v[0-9]*.[0-9]*.[0-9]*) ;;
    *) die "Latest release tag is not a stable version tag: $RELEASE_TAG" ;;
  esac
  case "$RELEASE_TAG" in
    *[!A-Za-z0-9.+-]*) die "Latest release tag contains unexpected characters: $RELEASE_TAG" ;;
  esac
  [ -n "$ASSET_URL" ] || die "Release $RELEASE_TAG has no $ASSET_NAME asset."
  [ -n "$ASSET_DIGEST" ] || die "Release metadata has no SHA-256 digest for $ASSET_NAME. Refusing to download unverified media."
  ASSET_DIGEST=$(lower "$ASSET_DIGEST")
  case "$ASSET_DIGEST" in
    *[!0-9a-f]*|'') die "Release metadata SHA-256 digest is malformed." ;;
  esac
  [ "${#ASSET_DIGEST}" -eq 64 ] || die "Release metadata SHA-256 digest is malformed (expected 64 hex characters)."
  case "$ASSET_URL" in
    "https://github.com/${CONTROL_REPO}/releases/download/"*) ;;
    *) die "Refusing unexpected download URL for $ASSET_NAME: $ASSET_URL" ;;
  esac
  case "$ASSET_SIZE" in
    ''|*[!0-9]*) ASSET_SIZE="" ;;
  esac
}

# --- App verification -------------------------------------------------------
bundle_id_of() { plutil -extract CFBundleIdentifier raw "$1/Contents/Info.plist" 2>/dev/null; }

verify_app() {
  # $1 = .app path, $2 = label for messages. Hard-fails on any problem.
  local app="$1" label="${2:-$1}" bid exec_name archs
  [ -d "$app" ] || die "$label is missing ($app)."
  [ -f "$app/Contents/Info.plist" ] || die "$label has no Contents/Info.plist."
  bid=$(bundle_id_of "$app") || bid=""
  [ "$bid" = "$EXPECTED_BUNDLE_ID" ] || die "$label has unexpected bundle ID '${bid:-unknown}' (expected $EXPECTED_BUNDLE_ID). Refusing to install."
  exec_name=$(plutil -extract CFBundleExecutable raw "$app/Contents/Info.plist" 2>/dev/null) || exec_name=""
  [ -n "$exec_name" ] && [ -f "$app/Contents/MacOS/$exec_name" ] || die "$label is missing its executable."
  archs=$(lipo -archs "$app/Contents/MacOS/$exec_name" 2>/dev/null) || die "Could not inspect the architecture of $label."
  case " $archs " in
    *" arm64 "*) ;;
    *) die "$label is not an Apple silicon (arm64) build (found: $archs)." ;;
  esac
  local check_output=""
  if ! check_output=$(codesign --verify --deep --strict --verbose=2 "$app" 2>&1); then
    printf '%s\n' "$check_output" >&2
    die "Code signature verification failed for $label. Control was not installed."
  fi
  if ! check_output=$(spctl --assess --type execute --verbose=4 "$app" 2>&1); then
    printf '%s\n' "$check_output" >&2
    die "Gatekeeper rejected $label (not validly signed and notarized, or the assessment failed). Control was not installed. macOS security checks are never bypassed by this installer."
  fi
}

verify_app_light() {
  # Staged/post-swap check: identity + architecture + signature only.
  # (Full signature + Gatekeeper verification ran on the mounted app.)
  local app="$1" bid exec_name archs
  [ -d "$app" ] && [ -f "$app/Contents/Info.plist" ] || return 1
  bid=$(bundle_id_of "$app") || return 1
  [ "$bid" = "$EXPECTED_BUNDLE_ID" ] || return 1
  exec_name=$(plutil -extract CFBundleExecutable raw "$app/Contents/Info.plist" 2>/dev/null) || return 1
  [ -n "$exec_name" ] && [ -x "$app/Contents/MacOS/$exec_name" ] || return 1
  archs=$(lipo -archs "$app/Contents/MacOS/$exec_name" 2>/dev/null) || return 1
  case " $archs " in *" arm64 "*) ;; *) return 1 ;; esac
  codesign --verify --deep --strict "$app" >/dev/null 2>&1 || return 1
}

# --- Destination choice -----------------------------------------------------
# Read-only: prints one target .app path per line. Never uses sudo.
choose_targets() {
  local system_dir="${CONTROL_INSTALL_SYSTEM_APPS_DIR:-/Applications}"
  local user_dir="${CONTROL_INSTALL_USER_APPS_DIR:-$HOME/Applications}"
  local candidate parent found=0
  if [ -n "$DEST_DIR_OVERRIDE" ]; then
    printf '%s/%s\n' "$DEST_DIR_OVERRIDE" "$APP_NAME"
    return 0
  fi
  for candidate in "$system_dir/$APP_NAME" "$user_dir/$APP_NAME"; do
    [ -d "$candidate" ] || continue
    parent=$(dirname "$candidate")
    if [ -w "$parent" ]; then
      printf '%s\n' "$candidate"
      found=1
    else
      warn "Existing install at $candidate is not writable; it will be left untouched."
    fi
  done
  [ "$found" = 1 ] && return 0
  if [ -w "$system_dir" ]; then
    printf '%s/%s\n' "$system_dir" "$APP_NAME"
  else
    printf '%s/%s\n' "$user_dir" "$APP_NAME"
  fi
}

quit_running_control() {
  local pattern="Control.app/Contents/MacOS/Control$" i
  pgrep -f "$pattern" >/dev/null 2>&1 || return 0
  info "==> Quitting the running Control app so it can be replaced safely"
  osascript -e 'tell application id "com.control.studyapp" to quit' >/dev/null 2>&1 || true
  i=0
  while [ "$i" -lt 20 ]; do
    pgrep -f "$pattern" >/dev/null 2>&1 || break
    sleep 0.25
    i=$((i + 1))
  done
  if pgrep -f "$pattern" >/dev/null 2>&1; then
    pkill -f "$pattern" >/dev/null 2>&1 || true
    sleep 0.5
  fi
}

LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

install_one() {
  # $1 = source .app in the mounted DMG, $2 = target .app path.
  local src="$1" target="$2"
  local parent backup=""
  parent=$(dirname "$target")
  mkdir -p "$parent" || die "Cannot create $parent"
  [ -w "$parent" ] || die "Cannot write to $parent. Control was not installed there (no sudo was attempted)."

  STAGING_PATH="$parent/.Control.app.installing.$$"
  rm -rf -- "$STAGING_PATH"
  ditto "$src" "$STAGING_PATH" || die "Failed to copy Control.app to a staging location in $parent."
  verify_app_light "$STAGING_PATH" || { warn "Staged copy failed verification; the existing install (if any) was left untouched."; die "Staged copy verification failed for $target."; }

  if [ -e "$target" ]; then
    backup="$parent/.Control.app.backup.$$"
    rm -rf -- "$backup"
    mv "$target" "$backup" || die "Failed to move the existing $target aside."
  fi

  if ! mv "$STAGING_PATH" "$target"; then
    warn "Failed to move the new app into place."
    if [ -n "$backup" ] && [ -e "$backup" ]; then
      mv "$backup" "$target" || true
      info "==> Restored your previous Control.app at $target"
    fi
    die "Installation into $target failed."
  fi
  STAGING_PATH=""

  if ! verify_app_light "$target"; then
    warn "The installed copy at $target failed post-install verification."
    rm -rf -- "$target"
    if [ -n "$backup" ] && [ -e "$backup" ]; then
      mv "$backup" "$target" || true
      info "==> Restored your previous Control.app at $target"
      backup=""
    fi
    die "Post-install verification failed for $target."
  fi

  # Full Gatekeeper re-assessment of the installed copy.
  if ! spctl --assess --type execute --verbose=4 "$target" >/dev/null 2>&1; then
    warn "Gatekeeper rejected the installed copy at $target."
    rm -rf -- "$target"
    if [ -n "$backup" ] && [ -e "$backup" ]; then
      mv "$backup" "$target" || true
      info "==> Restored your previous Control.app at $target"
      backup=""
    fi
    die "Gatekeeper assessment failed for the installed copy."
  fi

  if [ -n "$backup" ] && [ -e "$backup" ]; then
    # Only the previous app bundle is removed. User data (for example
    # ~/.control-app) lives outside the bundle and is never touched.
    rm -rf -- "$backup"
  fi
  if [ -x "$LSREGISTER" ]; then
    "$LSREGISTER" -f "$target" >/dev/null 2>&1 || true
  fi
  info "==> Installed -> $target"
}

parse_args() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --yes) ASSUME_YES=1 ;;
      --launch) LAUNCH_MODE="yes" ;;
      --no-launch) LAUNCH_MODE="no" ;;
      --dry-run) DRY_RUN=1 ;;
      --dest-dir)
        [ "$#" -ge 2 ] || die "--dest-dir needs a directory argument."
        DEST_DIR_OVERRIDE="$2"; shift ;;
      --dest-dir=*) DEST_DIR_OVERRIDE="${1#--dest-dir=}" ;;
      -h|--help) usage; exit 0 ;;
      *) die "Unknown argument: $1 (see --help)" ;;
    esac
    shift
  done
  [ -z "$DEST_DIR_OVERRIDE" ] && DEST_DIR_OVERRIDE="${CONTROL_INSTALL_DEST_DIR:-}"
  [ "${CONTROL_INSTALL_YES:-0}" = 1 ] && ASSUME_YES=1
  if [ "${CONTROL_INSTALL_LAUNCH:-}" = 1 ]; then LAUNCH_MODE="yes"; fi
}

main() {
  parse_args "$@"

  [ "$(uname -s)" = "Darwin" ] || die "Control terminal install requires macOS. On this system, download Control from https://control.ibodullo.dev/download/ instead."
  local arch
  arch=$(uname -m)
  if [ "$arch" != "arm64" ]; then
    # A shell running under Rosetta reports x86_64 on Apple silicon hardware.
    local translated=""
    translated=$(sysctl -n sysctl.proc_translated 2>/dev/null || printf '')
    [ "$translated" = "1" ] || die "Control for macOS requires Apple silicon (found architecture: $arch). This installer provides the arm64 build only."
  fi

  local tool
  for tool in curl hdiutil codesign spctl ditto plutil lipo shasum grep sed awk; do
    require_cmd "$tool"
  done
  command -v perl >/dev/null 2>&1 || command -v python3 >/dev/null 2>&1 || command -v grep >/dev/null 2>&1

  WORKDIR=$(mktemp -d "${TMPDIR:-/tmp}/control-install.XXXXXX") || die "Could not create a temporary directory."
  MOUNT_POINT="$WORKDIR/mount"
  local dmg_path="$WORKDIR/$ASSET_NAME"
  local metadata_path="$WORKDIR/release.json"

  info "==> Fetching the latest stable Control release from ${CONTROL_REPO}"
  # The https-only restriction applies to the real API by default. A
  # file:// API URL is only possible via the explicit testing override.
  if [ "${API_URL}" != "${API_URL#https://}" ]; then
    curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 --retry-delay 2 \
      -H 'Accept: application/vnd.github+json' -H 'User-Agent: Control-Installer' \
      -o "$metadata_path" "$API_URL" || die "Could not fetch release information from $API_URL."
  else
    curl -fsSL --retry 3 --retry-delay 2 \
      -H 'Accept: application/vnd.github+json' -H 'User-Agent: Control-Installer' \
      -o "$metadata_path" "$API_URL" || die "Could not fetch release information from $API_URL."
  fi
  parse_release "$metadata_path"

  local targets=""
  targets=$(choose_targets) || die "Could not choose an installation directory."
  [ -n "$targets" ] || die "No writable installation directory found (/Applications or ~/Applications)."

  info ""
  info "Control $RELEASE_TAG is ready to install:"
  info "  Source:      $ASSET_URL"
  if [ -n "$ASSET_SIZE" ]; then
    info "  Download:    $(human_size "$ASSET_SIZE") ($ASSET_NAME)"
  else
    info "  Download:    $ASSET_NAME"
  fi
  info "  SHA-256:     $ASSET_DIGEST"
  info "  Install to:"
  printf '%s\n' "$targets" | while IFS= read -r line; do info "    $line"; done
  info "  Your existing Control data will not be modified."
  info ""

  if [ "$ASSUME_YES" != 1 ]; then
    prompt_yes_no "Install Control $RELEASE_TAG now?" || die "Installation cancelled. Nothing was installed."
  fi

  if [ -n "${CONTROL_INSTALL_DMG_FILE:-}" ]; then
    info "==> Using supplied disk image: $CONTROL_INSTALL_DMG_FILE"
    cp "$CONTROL_INSTALL_DMG_FILE" "$dmg_path" || die "Could not read $CONTROL_INSTALL_DMG_FILE."
  else
    info "==> Downloading $ASSET_NAME $( [ -n "$ASSET_SIZE" ] && printf '(%s)' "$(human_size "$ASSET_SIZE")" )"
    curl -fSL --proto '=https' --proto-redir '=https' --retry 3 --retry-delay 2 \
      -H 'User-Agent: Control-Installer' -o "$dmg_path" "$ASSET_URL" || die "Download failed. Nothing was installed."
  fi

  local actual_size actual_digest
  actual_size=$(file_size "$dmg_path")
  if [ -n "$ASSET_SIZE" ] && [ "$actual_size" != "$ASSET_SIZE" ]; then
    die "Downloaded file size mismatch (expected $ASSET_SIZE bytes, got $actual_size). Refusing to continue."
  fi
  actual_digest=$(sha256_of "$dmg_path")
  info "==> Verifying SHA-256 digest"
  [ "$(lower "$actual_digest")" = "$ASSET_DIGEST" ] || die "SHA-256 mismatch for $ASSET_NAME (expected $ASSET_DIGEST, got $actual_digest). Refusing to install."
  info "    Digest OK"

  info "==> Mounting disk image (read-only)"
  mkdir -p "$MOUNT_POINT"
  hdiutil attach -readonly -nobrowse -mountpoint "$MOUNT_POINT" "$dmg_path" >/dev/null 2>&1 || die "Could not mount $ASSET_NAME. Nothing was installed."
  MOUNTED=1

  local src_app=""
  if [ -d "$MOUNT_POINT/$APP_NAME" ]; then
    src_app="$MOUNT_POINT/$APP_NAME"
  else
    local found_apps
    found_apps=$(find "$MOUNT_POINT" -maxdepth 2 -name '*.app' -type d 2>/dev/null | sort)
    [ -n "$found_apps" ] || die "No app was found inside the disk image."
    local count
    count=$(printf '%s\n' "$found_apps" | wc -l | tr -d ' ')
    [ "$count" = 1 ] || die "Expected exactly one app in the disk image, found $count. Refusing to guess."
    src_app="$found_apps"
  fi

  info "==> Verifying app signature and Gatekeeper assessment"
  verify_app "$src_app" "Control.app from the disk image"
  info "    Signature and Gatekeeper OK"

  if [ "$DRY_RUN" = 1 ]; then
    info ""
    info "Dry run complete. The downloaded build verified successfully."
    info "Control $RELEASE_TAG would be installed to:"
    printf '%s\n' "$targets" | while IFS= read -r line; do info "  $line"; done
    info "Nothing was installed and the running app was left alone."
    return 0
  fi

  quit_running_control

  local primary_target="" target_line
  primary_target=$(printf '%s\n' "$targets" | head -n 1)
  while IFS= read -r target_line; do
    [ -n "$target_line" ] || continue
    install_one "$src_app" "$target_line"
  done <<EOF
$targets
EOF

  info ""
  info "Control $RELEASE_TAG installed successfully."
  info "Your existing Control data was not modified."

  local launch=0
  case "$LAUNCH_MODE" in
    yes) launch=1 ;;
    no) launch=0 ;;
    prompt)
      if prompt_yes_no "Launch Control now?"; then launch=1; fi ;;
  esac
  if [ "$launch" = 1 ]; then
    info "==> Launching Control"
    open "$primary_target" || warn "Could not launch $primary_target automatically. Open it from Applications."
  fi
  return 0
}

# Run only when executed directly, so tests can source the functions.
if [ "${BASH_SOURCE[0]:-$0}" = "$0" ]; then
  main "$@"
fi
