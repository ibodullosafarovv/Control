#!/bin/sh
# Removes the Control hosts helper and its leases. Must run as root.
set -eu

if [ "$(id -u)" -ne 0 ]; then
  echo "remove-helper.sh must run as root" >&2
  exit 1
fi

HELPER="/Library/PrivilegedHelperTools/com.control.swift.hosts"
STATE_DIR="/var/db/control-swift"
SUDOERS="/etc/sudoers.d/control-swift"
PLIST="/Library/LaunchDaemons/com.control.swift.hosts-expiry.plist"

launchctl bootout system/com.control.swift.hosts-expiry >/dev/null 2>&1 || true

if [ -x "$HELPER" ]; then
  "$HELPER" clear >/dev/null 2>&1 || true
fi

rm -f "$PLIST"
rm -f "$SUDOERS"
rm -f "$HELPER"
rm -rf "$STATE_DIR"

echo "Control hosts helper removed."
