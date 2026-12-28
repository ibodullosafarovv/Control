#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/release/targets.sh
repo=$source_repo
mode=${1:-}
case "$mode" in prepare|publish) shift;; *) echo 'Expected prepare or publish.' >&2; exit 2;; esac
if [[ $mode == publish ]]; then
  echo 'Unsigned release publication is retired. Prepare a local signing handoff instead.' >&2
  exit 2
fi
skip=0; dry=0; app=
die() { printf '\nError: %s\n' "$*" >&2; exit 1; }
usage() { cat <<'HELP'
Usage: npm run release:unsigned:prepare -- [--skip-build] [--dry-run] [--app PATH]

Prepare writes a local unsigned release to CONTROL_WORKSPACE_DIR/unsigned
(default workspace: ../Control-Workspace). Unsigned publication is retired.
--dry-run verifies the archive and discards the temporary package. --skip-build reuses only a build recorded by this script for the
current clean commit; --app selects its Control.app explicitly.
HELP
}
while (($#)); do
  case "$1" in
    --skip-build) skip=1;; --dry-run) dry=1;; --app) shift; (($#)) || die '--app needs a path'; app=$1;;
    --help) usage; exit 0;; *) die "Unknown argument: $1";;
  esac; shift
done
[[ $(uname -s) == Darwin ]] || die 'macOS is required.'
for cmd in git node npm ditto codesign plutil lipo shasum; do command -v "$cmd" >/dev/null || die "Missing command: $cmd"; done
[[ -z $(git status --porcelain --untracked-files=normal) ]] || die 'Commit, stash, or remove untracked and modified files before building; the manifest must identify the exact source commit.'
commit=$(git rev-parse HEAD)
[[ -z $app || $skip == 1 ]] || die '--app requires --skip-build.'
app=${app:-release/mac-arm64/Control.app}
app=$(node -p "require('path').resolve(process.argv[1])" "$app")
stamp="$app.unsigned-provenance.json"
work=$(mktemp -d "${TMPDIR:-/tmp}/control-unsigned.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
if (( ! skip )); then
  printf '\n[1/5] Testing and building Control…\n'
  npm run lint
  npm run typecheck
  npm test
  if command -v xcodegen >/dev/null && xcrun --find xcodebuild >/dev/null 2>&1 && xcrun --find actool >/dev/null 2>&1; then
    npm run package:mac -- --arm64 --publish never --config.mac.identity=-
  else
    [[ -f src/assets/packaging/Assets.car && -d src/assets/packaging/widgets/ControlWidgetsExtension.appex && -f src/assets/packaging/AppIcon.icns ]] || die 'Generated icon or widget assets are missing; install build tools and build them first.'
    printf 'Icon or widget tools unavailable; using existing generated assets.\n'
    npm run build
    npx electron-builder --mac --dir --arm64 --publish never --config.mac.identity=-
  fi
else
  printf '\n[1/5] Checking recorded build provenance…\n'
fi
[[ -d $app/Contents && $(basename "$app") == Control.app ]] || die "Control.app not found: $app"
printf '\n[2/5] Validating and inspecting the app…\n'
plist="$app/Contents/Info.plist"
version=$(plutil -extract CFBundleShortVersionString raw "$plist")
build=$(plutil -extract CFBundleVersion raw "$plist")
bundle=$(plutil -extract CFBundleIdentifier raw "$plist")
arch=$(lipo -archs "$app/Contents/MacOS/Control")
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $bundle == com.control.studyapp && $arch == arm64 ]] || die 'App metadata does not match the signer workflow (stable version, bundle ID, arm64).'
[[ -d $app/Contents/PlugIns/ControlWidgetsExtension.appex ]] || die 'Embedded widget is missing.'
codesign --verify --deep --strict "$app" || die 'App signature validation failed.'
codesign -dv "$app" 2>"$work/signature"
grep -q '^Signature=adhoc$' "$work/signature" || die 'Expected an ad-hoc signed app; refusing to upload a developer-signed app.'
node scripts/inspect-unsigned.cjs "$app" "$work" > "$work/fingerprint"
fingerprint=$(cat "$work/fingerprint")
if (( skip )); then
  [[ -f $stamp ]] || die 'No build provenance record. Run without --skip-build first.'
  node - "$stamp" "$commit" "$fingerprint" <<'NODE'
const fs=require('fs'); const [p,commit,hash]=process.argv.slice(2); const x=JSON.parse(fs.readFileSync(p)); if(x.commit!==commit || x.fingerprint!==hash) { console.error('App or commit differs from recorded build.'); process.exit(1); }
NODE
else
  node - "$stamp" "$commit" "$fingerprint" <<'NODE'
const fs=require('fs'); const [p,commit,fingerprint]=process.argv.slice(2); fs.writeFileSync(p,JSON.stringify({commit,fingerprint,buildTimestamp:new Date().toISOString()})+'\n');
NODE
fi
[[ -z $(git status --porcelain --untracked-files=normal) && $(git rev-parse HEAD) == "$commit" ]] || die 'Working tree or commit changed during the build.'
check_github() {
  gh auth status >/dev/null || die 'GitHub CLI authentication failed.'
  gh repo view "$repo" --json visibility --jq '.visibility' > "$work/visibility" || die 'Cannot access unsigned repository.'
  [[ $(cat "$work/visibility") == PUBLIC ]] || die 'Unsigned repository is not public.'
  # Query tags and releases via the API; errors must never be treated as absence.
  gh api "repos/$repo/git/matching-refs/tags/$version" > "$work/tags.json" || die 'Could not check existing tags.'
  node - "$work/tags.json" "$version" <<'NODE'
  const fs=require('fs'); const [p,v]=process.argv.slice(2); if(JSON.parse(fs.readFileSync(p)).some(x=>x.ref===`refs/tags/${v}`)) { console.error('Tag already exists.'); process.exit(1); }
NODE
  gh api --paginate "repos/$repo/releases?per_page=100" --jq '.[].tag_name' > "$work/releases" || die 'Could not check existing releases.'
  if grep -Fxq "$version" "$work/releases"; then die 'Release already exists.'; fi
}
if [[ $mode == publish ]] && (( ! dry )); then
  printf '\nChecking GitHub for duplicate tags and releases…\n'
  check_github
fi
printf '\n[3/5] Packaging and checking archive…\n'
name="Control-$version-$arch-unsigned.zip"
ditto -c -k --sequesterRsrc --keepParent "$app" "$work/$name"
mkdir "$work/unpacked"
ditto -x -k "$work/$name" "$work/unpacked"
node scripts/inspect-unsigned.cjs "$work/unpacked/Control.app" "$work" > "$work/unpacked-fingerprint"
[[ $(cat "$work/unpacked-fingerprint") == "$fingerprint" ]] || die 'Archive round-trip changed the application.'
checksum=$(shasum -a 256 "$work/$name" | awk '{print $1}')
printf '%s  %s\n' "$checksum" "$name" > "$work/SHA256SUMS"
(cd "$work" && shasum -a 256 -c SHA256SUMS)
build_timestamp=$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1])).buildTimestamp" "$stamp")
node - "$work/manifest.json" "$build_timestamp" "$version" "$build" "$bundle" "$arch" "$name" "$checksum" "$commit" <<'NODE'
const fs=require('fs'); const [out,buildTimestamp,version,buildNumber,bundleIdentifier,architecture,artifact,sha256,gitCommit]=process.argv.slice(2); fs.writeFileSync(out,JSON.stringify({applicationName:'Control',version,buildNumber,bundleIdentifier,architecture,artifact,sha256,gitCommit,buildTimestamp},null,2)+'\n');
NODE
printf '\nVersion: %s (%s)\nArchitecture: %s\nCommit: %s\nArtifact: %s\nSHA-256: %s\n' "$version" "$build" "$arch" "$commit" "$name" "$checksum"
if (( dry )); then printf '\nDry run complete; no release published.\n'; exit 0; fi
if [[ $mode == prepare ]]; then
  base="${CONTROL_WORKSPACE_DIR:-../Control-Workspace}/unsigned"
  mkdir -p "$base"
  output=$(mktemp -d "$base/Control-$version-$arch.XXXXXXXX")
  cp "$work/$name" "$work/SHA256SUMS" "$work/manifest.json" "$output/"
  (cd "$output" && shasum -a 256 -c SHA256SUMS)
  printf 'Prepared: %s\n' "$output"
  exit 0
fi
printf '\n[4/5] Checking GitHub and requesting approval…\n'
# Recheck immediately before asking for approval in case another release appeared.
check_github
[[ -t 0 ]] || die 'Interactive approval is required.'
printf 'Publish these artifacts publicly to %s? Type publish: ' "$repo"
read -r answer
[[ $answer == publish ]] || die 'Publication cancelled.'
printf '\n[5/5] Uploading draft and verifying downloaded assets…\n'
gh release create "$version" "$work/$name" "$work/SHA256SUMS" "$work/manifest.json" --repo "$repo" --draft --prerelease --title "Control $version (unsigned)" --notes 'Unsigned build for the signing workflow. Not intended for end users.' || die 'Draft creation/upload failed. Check GitHub for a draft before retrying.'
mkdir "$work/download"
gh release download "$version" --repo "$repo" --dir "$work/download" || die 'Download failed; release remains a draft.'
for f in "$name" SHA256SUMS manifest.json; do cmp -s "$work/$f" "$work/download/$f" || die "Uploaded $f differs; release remains a draft."; done
[[ -z $(git status --porcelain --untracked-files=normal) && $(git rev-parse HEAD) == "$commit" ]] || die 'Working tree changed; release remains a draft.'
gh release edit "$version" --repo "$repo" --draft=false --prerelease || die 'Could not publish; check the draft on GitHub.'
url="https://github.com/$repo/releases/tag/$version"
printf '\nReady to send:\nControl %s unsigned build for signing:\nDownload: https://github.com/%s/releases/download/%s/%s\nRelease: %s\nSHA-256 (%s): %s\n' "$version" "$repo" "$version" "$name" "$url" "$name" "$checksum"
