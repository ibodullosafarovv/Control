#!/bin/sh
set -eu
[ "$(id -u)" = 0 ] || exit 1
/Library/PrivilegedHelperTools/com.control.swift.hosts clear
/bin/launchctl bootout system/com.control.swift.hosts-expiry 2>/dev/null || true
/bin/rm -f /Library/LaunchDaemons/com.control.swift.hosts-expiry.plist /private/etc/sudoers.d/control-swift /Library/PrivilegedHelperTools/com.control.swift.hosts
# Keep /var/db/control-swift and its original hosts backup for recovery.
