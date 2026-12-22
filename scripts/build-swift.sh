#!/usr/bin/env bash
# Build the native app independently of the Electron release.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ACTION="${1:-app}"
case "$ACTION" in
  test|app|dmg) ;;
  *) echo "Usage: $0 [test|app|dmg]" >&2; exit 2 ;;
esac
cd "$ROOT"

SCRATCH="$ROOT/.build/swift"
export CLANG_MODULE_CACHE_PATH="$ROOT/.build/clang-module-cache"
mkdir -p "$CLANG_MODULE_CACHE_PATH"
SWIFT_ARGS=(--package-path "$ROOT/ControlSwift" --scratch-path "$SCRATCH" --disable-sandbox)
if [ "$ACTION" = test ]; then
  swift test "${SWIFT_ARGS[@]}"
  exit 0
fi

swift build "${SWIFT_ARGS[@]}" -c release
BIN_DIR="$(swift build "${SWIFT_ARGS[@]}" -c release --show-bin-path)"
APP="$ROOT/release/swift/Control Swift.app"
STAGING="$(mktemp -d "$ROOT/.build/swift-package.XXXXXX")"
trap 'rm -rf "$STAGING"' EXIT
BUNDLE="$STAGING/Control Swift.app"
mkdir -p "$BUNDLE/Contents/MacOS" "$BUNDLE/Contents/Resources"
install -m 755 "$BIN_DIR/ControlSwift" "$BUNDLE/Contents/MacOS/ControlSwift"
install -m 755 "$BIN_DIR/ControlHostsHelper" "$BUNDLE/Contents/MacOS/ControlHostsHelper"
ditto "$BIN_DIR/ControlSwift_ControlSwift.bundle" "$BUNDLE/Contents/Resources/ControlSwift_ControlSwift.bundle"
ditto "$ROOT/src/assets/AppIcon-Default.icns" "$BUNDLE/Contents/Resources/AppIcon.icns"
ditto "$ROOT/ControlSwift/Info.plist" "$BUNDLE/Contents/Info.plist"
plutil -lint "$BUNDLE/Contents/Info.plist"
printf 'APPL????' > "$BUNDLE/Contents/PkgInfo"

# Sign nested executable first, then seal the app and its resources.
codesign --force --sign - "$BUNDLE/Contents/MacOS/ControlHostsHelper"
codesign --force --sign - "$BUNDLE"
codesign --verify --deep --strict "$BUNDLE"
mkdir -p "$(dirname "$APP")"
rm -rf "$APP"
ditto "$BUNDLE" "$APP"
echo "Built: $APP"

if [ "$ACTION" = dmg ]; then
  VERSION=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$BUNDLE/Contents/Info.plist")
  DMG="$ROOT/release/Control-Swift-$VERSION-$(uname -m).dmg"
  # A portable destination link; users can also copy into ~/Applications.
  ln -s /Applications "$STAGING/Applications"
  hdiutil create -volname "Control Swift" -srcfolder "$STAGING" -ov -format UDZO "$DMG"
  hdiutil verify "$DMG"
  echo "Packaged: $DMG"
fi
