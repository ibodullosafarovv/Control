#!/bin/sh
# Installs the narrow Control hosts helper. Must run as root.
set -eu

HELPER_SOURCE="${1:-}"
TARGET_USER="${2:-}"

if [ "$(id -u)" -ne 0 ]; then
  echo "install-helper.sh must run as root" >&2
  exit 1
fi

if [ -z "$HELPER_SOURCE" ] || [ ! -x "$HELPER_SOURCE" ]; then
  echo "A compiled ControlHostsHelper binary is required" >&2
  exit 1
fi

case "$TARGET_USER" in
  ""|*[!a-zA-Z0-9._-]*)
    echo "Invalid user name" >&2
    exit 1
    ;;
esac

HELPER_DIR="/Library/PrivilegedHelperTools"
HELPER_TARGET="$HELPER_DIR/com.control.swift.hosts"
STATE_DIR="/var/db/control-swift"
SUDOERS="/etc/sudoers.d/control-swift"
PLIST="/Library/LaunchDaemons/com.control.swift.hosts-expiry.plist"

mkdir -p "$HELPER_DIR"
chown root:wheel "$HELPER_DIR"
chmod 755 "$HELPER_DIR"
install -o root -g wheel -m 755 "$HELPER_SOURCE" "$HELPER_TARGET"

# The helper refuses to run unless this directory is root-owned and not
# group/world writable.
mkdir -p "$STATE_DIR"
chown root:wheel "$STATE_DIR"
chmod 755 "$STATE_DIR"

cat > "$SUDOERS" <<EOF
$TARGET_USER ALL=(root) NOPASSWD: $HELPER_TARGET apply, $HELPER_TARGET clear, $HELPER_TARGET status, $HELPER_TARGET expire
EOF
chown root:wheel "$SUDOERS"
chmod 440 "$SUDOERS"
if ! visudo -cf "$SUDOERS" >/dev/null 2>&1; then
  rm -f "$SUDOERS"
  echo "Refusing to install an invalid sudoers rule" >&2
  exit 1
fi

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.control.swift.hosts-expiry</string>
  <key>ProgramArguments</key>
  <array>
    <string>$HELPER_TARGET</string>
    <string>expire</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
EOF
chown root:wheel "$PLIST"
chmod 644 "$PLIST"

launchctl bootout system/com.control.swift.hosts-expiry >/dev/null 2>&1 || true
launchctl bootstrap system "$PLIST" >/dev/null 2>&1 || true
launchctl enable system/com.control.swift.hosts-expiry >/dev/null 2>&1 || true

echo "Control hosts helper installed."
