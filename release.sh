#!/bin/bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: bash release.sh APP_PATH DEVELOPER_ID_SHA1 NOTARY_PROFILE [WIDGET_PROFILE]

Run on the signer's Mac with Xcode and a Developer ID Application certificate
and its private key in Keychain. Use the SHA-1 shown by:
  security find-identity -v -p codesigning

Set up notarization once on that Mac using the signing team's credentials:
  xcrun notarytool store-credentials control-release

APP_PATH can be Control.app or Control Swift.app. NOTARY_PROFILE is the
Keychain profile name (for example, control-release). If supplying a widget
provisioning profile, use a Developer ID profile for the embedded widget.
The script writes <app name>-Signed.dmg beside the input app.
EOF
}

die() {
  printf 'release.sh: %s\n' "$*" >&2
  exit 1
}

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
output="${input%/*}/${name%.app}-Signed.dmg"
[[ ! -e $output && ! -L $output ]] || die "Output already exists: $output"
work=$(mktemp -d "${input%/*}/.control-release.XXXXXX")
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
      for version in "$framework"/Versions/*; do
        [[ -d $version && ! -L $version ]] || continue
        # The framework's main library is signed with its version bundle.
        find "$version" -mindepth 2 -type f -print0 >"$work/framework-files"
        while IFS= read -r -d '' file_path; do
          case $(file -b "$file_path") in
            *Mach-O*executable*) sign "$file_path" --options runtime ;;
            *Mach-O*) sign "$file_path" ;;
          esac
        done <"$work/framework-files"
        sign "$version"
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
  com.control.swift)
    [[ -z $widget_profile ]] || die "Control Swift has no embedded widget."
    sign "$app/Contents/MacOS/ControlHostsHelper" --options runtime
    ;;
  *) die "Unsupported bundle identifier: $bundle_id" ;;
esac
sign_with_entitlements "$app"
codesign --verify --deep --strict --verbose=2 "$app"

ln -s /Applications "$volume/Applications"
dmg="$work/${output##*/}"
hdiutil create -volname "${name%.app}" -srcfolder "$volume" -format UDZO "$dmg"
sign "$dmg" --identifier "$bundle_id.dmg"
codesign --verify --strict --verbose=2 "$dmg"

printf 'Submitting the DMG to Apple for notarization. This can take several minutes.\n'
xcrun notarytool submit "$dmg" --keychain-profile "$notary_profile" \
  --wait --output-format json >"$work/notary.json"
cat "$work/notary.json"
if [[ $(plutil -extract status raw "$work/notary.json") != Accepted ]]; then
  submission_id=$(plutil -extract id raw "$work/notary.json")
  xcrun notarytool log "$submission_id" --keychain-profile "$notary_profile"
  die "Apple did not accept the notarization submission."
fi

xcrun stapler staple "$dmg"
xcrun stapler validate "$dmg"
spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
ln "$dmg" "$output"
printf 'Signed and notarized: %s\n' "$output"
