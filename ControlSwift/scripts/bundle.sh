#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
CLANG_MODULE_CACHE_PATH=/private/tmp/control-swift-module-cache swift build --disable-sandbox
bin=$(swift build --show-bin-path)
app="$PWD/.build/Control Swift.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/scripts"
cp "$bin/ControlSwift" "$app/Contents/MacOS/ControlSwift"
cp "$bin/ControlHostsHelper" "$app/Contents/Resources/ControlHostsHelper"
cp scripts/install-helper.sh scripts/remove-helper.sh "$app/Contents/Resources/scripts/"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.control.swift</string>
<key>CFBundleName</key><string>Control Swift</string>
<key>CFBundleExecutable</key><string>ControlSwift</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>2</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>NSAppleEventsUsageDescription</key><string>Control checks Safari and Chrome page hostnames to enforce your selected mode's website allowlist.</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
codesign --force --deep --sign - "$app"
printf '%s\n' "$app"
