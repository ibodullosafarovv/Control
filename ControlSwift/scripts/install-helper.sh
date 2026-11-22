#!/bin/sh
# Run after: swift build -c release --product ControlHostsHelper
# Usage: sudo sh install-helper.sh /absolute/path/ControlHostsHelper username
set -eu
[ "$(id -u)" = 0 ] || { echo 'Administrator authorization required' >&2; exit 1; }
[ "$#" = 2 ] || exit 1
case "$2" in ''|*[!a-zA-Z0-9_-]*) echo 'Invalid account name' >&2; exit 1;; esac
[ -f "$1" ] && [ ! -L "$1" ] || exit 1
/usr/bin/id "$2" >/dev/null
/usr/bin/install -d -o root -g wheel -m 755 /Library/PrivilegedHelperTools
/usr/bin/install -d -o root -g wheel -m 700 /var/db/control-swift
/usr/bin/install -o root -g wheel -m 755 "$1" /Library/PrivilegedHelperTools/com.control.swift.hosts
sudoers=$(mktemp /private/tmp/control-swift-sudoers.XXXXXX)
trap 'rm -f "$sudoers"' EXIT
printf '%s ALL=(root) NOPASSWD: /Library/PrivilegedHelperTools/com.control.swift.hosts apply, /Library/PrivilegedHelperTools/com.control.swift.hosts clear, /Library/PrivilegedHelperTools/com.control.swift.hosts status\n' "$2" > "$sudoers"
/usr/sbin/visudo -cf "$sudoers"
/usr/bin/install -d -o root -g wheel -m 755 /private/etc/sudoers.d
/usr/bin/install -o root -g wheel -m 440 "$sudoers" /private/etc/sudoers.d/control-swift
cat > /Library/LaunchDaemons/com.control.swift.hosts-expiry.plist <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>com.control.swift.hosts-expiry</string>
<key>ProgramArguments</key><array><string>/Library/PrivilegedHelperTools/com.control.swift.hosts</string><string>expire</string></array>
<key>StartInterval</key><integer>30</integer><key>RunAtLoad</key><true/>
</dict></plist>
PLIST
/usr/sbin/chown root:wheel /Library/LaunchDaemons/com.control.swift.hosts-expiry.plist
/bin/chmod 644 /Library/LaunchDaemons/com.control.swift.hosts-expiry.plist
/bin/launchctl bootout system/com.control.swift.hosts-expiry 2>/dev/null || true
/bin/launchctl bootstrap system /Library/LaunchDaemons/com.control.swift.hosts-expiry.plist
