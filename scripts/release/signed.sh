#!/bin/bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: npm run release:signed:prepare -- APP_PATH DEVELOPER_ID_SHA1 NOTARY_PROFILE [WIDGET_PROFILE]
       bash scripts/release/signed.sh APP_PATH DEVELOPER_ID_SHA1 NOTARY_PROFILE [WIDGET_PROFILE]

Run on the signer's Mac with Xcode and a Developer ID Application certificate
and its private key in Keychain. Use the SHA-1 shown by:
  security find-identity -v -p codesigning

Set up notarization once on that Mac using the signing team's credentials:
  xcrun notarytool store-credentials control-release

APP_PATH is the Electron Control.app bundle. NOTARY_PROFILE is the
Keychain profile name (for example, control-release). If supplying a widget
provisioning profile, use a Developer ID profile for the embedded widget.
The npm command writes a versioned DMG, update ZIP, and latest-mac.yml
under CONTROL_WORKSPACE_DIR/packages (default: ../Control-Workspace).
The standalone script writes them beside the input app.
EOF
}

die() {
  printf 'release.sh: %s\n' "$*" >&2
  exit 1
}

workspace_output=0
if [[ ${1:-} == --workspace-output ]]; then
  workspace_output=1
  shift
fi
if [[ ${1:-} == --help ]]; then
  usage
  exit 0
fi
if [[ $# -lt 3 || $# -gt 4 ]]; then
  usage >&2
  exit 2
fi

input=${1%/}
identity=$2
notary_profile=$3
widget_profile=${4:-}
[[ $(uname -s) == Darwin ]] || die "Run this script on macOS."
[[ $input == /* ]] || input="$PWD/$input"
[[ $input == *.app && -d $input/Contents ]] || die "Expected a macOS .app bundle."
[[ $identity =~ ^[[:xdigit:]]{40}$ ]] || die "Pass the certificate SHA-1 from security find-identity."
identity_line=$(security find-identity -v -p codesigning |
  awk -v id="$identity" 'toupper($2) == toupper(id) { print }')
developer_id=' "Developer ID Application: .+ \(([A-Z0-9]{10})\)"$'
[[ $identity_line =~ $developer_id ]] || die "No matching Developer ID Application identity in Keychain."
team_id=${BASH_REMATCH[1]}
xcrun --find notarytool >/dev/null
xcrun --find stapler >/dev/null

name=${input##*/}
version=$(plutil -extract CFBundleShortVersionString raw "$input/Contents/Info.plist")
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Expected a stable three-part version."
[[ $(lipo -archs "$input/Contents/MacOS/Control") == arm64 ]] || die "Expected an arm64-only app."
output_dir=${input%/*}
if (( workspace_output )); then
  package_dir="${CONTROL_WORKSPACE_DIR:-../Control-Workspace}/packages"
  mkdir -p "$package_dir"
  output_dir=$(mktemp -d "$package_dir/Control-$version-arm64.XXXXXXXX")
fi
dmg_name="Control-${version}-arm64.dmg"
installer_dmg_name="Control-arm64.dmg"
zip_name="Control-${version}-arm64-mac.zip"
for artifact in "$dmg_name" "$installer_dmg_name" "$zip_name" latest-mac.yml; do
  [[ ! -e $output_dir/$artifact && ! -L $output_dir/$artifact ]] || die "Output already exists: $output_dir/$artifact"
done
work=$(mktemp -d "$output_dir/.control-release.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
volume="$work/volume"
app="$volume/$name"
mkdir "$volume"
ditto "$input" "$app"

sign() {
  local target=$1
  shift
  codesign --force --sign "$identity" --timestamp "$@" "$target"
}

sign_with_entitlements() {
  local target=$1
  local entitlements="$work/entitlements.plist"
  codesign -d --entitlements - --xml "$target" >"$entitlements"
  if [[ -s $entitlements ]]; then
    /usr/libexec/PlistBuddy -c 'Delete :com.apple.security.get-task-allow' "$entitlements" 2>/dev/null || true
    sign "$target" --options runtime --entitlements "$entitlements"
  else
    sign "$target" --options runtime
  fi
}

sign_widget() {
  local widget=$1
  local bundle_id entitlements="$work/widget.plist"
  bundle_id=$(plutil -extract CFBundleIdentifier raw "$widget/Contents/Info.plist")
  codesign -d --entitlements - --xml "$widget" >"$entitlements"
  /usr/libexec/PlistBuddy -c "Set :com.apple.application-identifier $team_id.$bundle_id" "$entitlements"
  if [[ -n $widget_profile ]]; then
    security cms -D -i "$widget_profile" >"$work/profile.plist"
    local profile_app_id
    profile_app_id=$(/usr/libexec/PlistBuddy -c 'Print :Entitlements:com.apple.application-identifier' "$work/profile.plist")
    [[ $profile_app_id == "$team_id.$bundle_id" ]] || die "Widget profile must match $team_id.$bundle_id."
    ditto "$widget_profile" "$widget/Contents/embedded.provisionprofile"
  elif [[ -e $widget/Contents/embedded.provisionprofile ]]; then
    die "Pass a widget provisioning profile for the signing team."
  fi
  sign "$widget" --options runtime --entitlements "$entitlements"
}

bundle_id=$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist")
case "$bundle_id" in
  com.control.studyapp)
    shopt -s nullglob
    for framework in "$app"/Contents/Frameworks/*.framework; do
      for framework_version in "$framework"/Versions/*; do
        [[ -d $framework_version && ! -L $framework_version ]] || continue
        # The framework's main library is signed with its version bundle.
        find "$framework_version" -mindepth 2 -type f -print0 >"$work/framework-files"
        while IFS= read -r -d '' file_path; do
          case $(file -b "$file_path") in
            *Mach-O*executable*) sign "$file_path" --options runtime ;;
            *Mach-O*) sign "$file_path" ;;
          esac
        done <"$work/framework-files"
        sign "$framework_version"
      done
    done
    for helper in "$app"/Contents/Frameworks/*.app; do
      sign_with_entitlements "$helper"
    done
    widget="$app/Contents/PlugIns/ControlWidgetsExtension.appex"
    if [[ -d $widget ]]; then
      # The packager embeds this widget in PlugIns from a staging copy.
      rm -rf -- "$app/Contents/Resources/widgets/ControlWidgetsExtension.appex"
      sign_widget "$widget"
    elif [[ -n $widget_profile ]]; then
      die "This app has no embedded Control widget."
    fi
    ;;
  *) die "Unsupported bundle identifier: $bundle_id" ;;
esac
sign_with_entitlements "$app"
codesign --verify --deep --strict --verbose=2 "$app"

# Submit the app first so its ticket can be stapled before creating the ZIP.
app_zip="$work/notary-app.zip"
ditto -c -k --sequesterRsrc --keepParent "$app" "$app_zip"
submit() {
  local file=$1 result=$2 status submission_id
  xcrun notarytool submit "$file" --keychain-profile "$notary_profile" --wait --output-format json >"$result"
  cat "$result"
  submission_id=$(plutil -extract id raw "$result")
  xcrun notarytool log "$submission_id" --keychain-profile "$notary_profile" "$result.log"
  cat "$result.log"
  status=$(plutil -extract status raw "$result")
  [[ $status == Accepted ]] || die "Apple did not accept the notarization submission."
}
submit "$app_zip" "$work/app-notary.json"
xcrun stapler staple "$app"
xcrun stapler validate "$app"
codesign --verify --deep --strict --verbose=2 "$app"
spctl --assess --type execute --verbose=2 "$app"

ditto -c -k --sequesterRsrc --keepParent "$app" "$work/$zip_name"
ln -s /Applications "$volume/Applications"
dmg="$work/$dmg_name"
hdiutil create -volname "${name%.app}" -srcfolder "$volume" -format UDZO "$dmg"
sign "$dmg" --identifier "$bundle_id.dmg"
codesign --verify --strict --verbose=2 "$dmg"
submit "$dmg" "$work/dmg-notary.json"
xcrun stapler staple "$dmg"
xcrun stapler validate "$dmg"
spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
ln "$dmg" "$work/$installer_dmg_name"

# Metadata describes the final stapled ZIP, not the earlier unsigned candidate.
node - "$work/$zip_name" "$version" "$work/latest-mac.yml" <<'NODE'
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const [zip, version, output] = process.argv.slice(2);
const bytes = fs.readFileSync(zip);
const sha512 = crypto.createHash('sha512').update(bytes).digest('base64');
const name = path.basename(zip);
fs.writeFileSync(output, `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sha512}\n    size: ${bytes.length}\npath: ${name}\nsha512: ${sha512}\nreleaseDate: '${new Date().toISOString()}'\n`);
NODE
for artifact in "$dmg_name" "$installer_dmg_name" "$zip_name" latest-mac.yml; do
  ln "$work/$artifact" "$output_dir/$artifact"
  printf 'Created: %s\n' "$output_dir/$artifact"
done
