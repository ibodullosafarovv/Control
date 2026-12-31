# How Control blocks websites and applications

This document describes the blocking implementation that exists in this
repository. It is intentionally an implementation document, not a product
promise: a “block” means a particular operating-system mechanism is active,
with the scope and bypasses described below.

## At a glance

Control has two separate enforcement layers, coordinated by Electron's main
process:

| What is restricted | Primary mechanism | Platforms | Persistence while Control is open |
| --- | --- | --- | --- |
| Configured websites | Managed entries in the system `hosts` file | macOS, Windows | The mapping remains in effect independently of the renderer; it is removed at the appropriate session transition. |
| Configured websites, optional | The third-party SelfControl CLI | macOS only | SelfControl owns a time-limited block and Control cannot end it early. |
| Selected applications (blocklist) | Find the real installed application, terminate it, then poll and terminate it again if relaunched | macOS, Windows | 2 seconds on macOS; 4 seconds on Windows. |
| Applications other than an allowlist | Build a list of eligible installed apps not explicitly permitted, then use the same terminate/poll loop | macOS, Windows | Same as above. |
| Browsing while Safari/Chrome is explicitly allowed in an app allowlist | macOS AppleScript inspects tabs/windows and closes the browser/window or browser when it leaves the permitted-domain list | macOS only | Per app-poll cycle. |

The renderer never directly edits a hosts file or kills a process. It sends a
typed IPC request through `services/electron/preload.ts`; the Electron main process
validates it and owns the authoritative session reconciliation.

Relevant implementation files:

- `services/electron/sessionBlocking.ts` — session policy, reconciliation, batching.
- `services/electron/blocker.ts` — hosts/SelfControl implementation and `AppBlocker`.
- `services/electron/windowsHosts.ts` — constrained elevated hosts writer.
- `services/electron/windowsApps.ts` — Windows app discovery and process termination.
- `services/electron/appMain.ts` — IPC wiring, startup recovery, helper offer.
- `src/desktop/features/session/useSessionBlocking.ts` — renderer requests declarative reconciliation.

## 1. Session policy: when is the shield armed?

A session carries its copied blocking configuration: `blocklist`, `blockedApps`,
`allowlist`, `allowedApps`, restriction modes, strategy, phase, and the
session-specific blocking override. The renderer creates a
`SessionBlockingRequest`, but `resolveSessionBlocking()` in
`services/electron/sessionBlocking.ts` makes the final decision.

Blocking is inactive, and both layers are asked to tear down, if any of these
are true:

- There is no active request, or `active` is false.
- Global Settings has `blockingEnabled === false`.
- The session is a chill-mode session.
- The session-specific `blockingOverride` is explicitly false.
- Its strategy is `none`.
- It is a break (`short_break` or `long_break`) and `allowBreakWebsites` is not
  explicitly false.
- There are no website blocklist entries, no app blocklist entries, app
  restriction mode is not `allowlist`, and there is no website allowlist that
  this platform can enforce (macOS, with at least one website).

On `work` and `chill` phases the shield may arm. On breaks it remains armed
only when the session locks websites during breaks (`allowBreakWebsites ===
false`). Despite the property name, that decision governs both website and app
layers because it is made before either layer is applied.

An app allowlist with no user-specified allowed apps is still meaningful: the
main process automatically permits Control itself, so it aims to deny every
other discovered eligible app while leaving Control available to stop the
session.

### Reconciliation, not one-shot commands

The renderer hook calls `syncSessionBlocking()` whenever the policy-relevant
session key changes (session ID, phase, strategy, lists, modes, global setting,
and relevant flags). It does not treat a component mount as proof that blocking
is active. The main-process `SessionBlockingCoordinator` compares the desired
web and app states with actual statuses and applies only the necessary changes.

This matters because:

1. UI remounts and repeated timer renders do not repeatedly request privilege.
2. The coordinator coalesces a burst of state changes with a latest-wins queue.
3. A failed request is held for 10 seconds for the same desired key, preventing
   an immediate second password/UAC prompt after a user cancels one. When the
   rules cannot be removed after a session, Control says so and offers
   **Try again**.
4. Web and app operations are run independently with `Promise.allSettled`.
   A hosts failure does not prevent the app layer from attempting enforcement,
   but the combined result is unsuccessful if either layer fails.
5. `webStateSatisfied()` and `appStateSatisfied()` compare configured and
   installed state before reapplying work.

On app startup, `appMain.ts` calls `reconcileAtStartup()` before the renderer
loads. It resumes a non-expired persisted session or clears stale Control hosts
rules. Thus a renderer reload/crash does not by itself remove an already
installed website block, and a session can restore its declared blocking state
when the app starts again. This is recovery, not tamper resistance: the user
can still edit system configuration or stop Control.

## 2. Website blocklists: dynamic hosts-file blocking

### Domain intake and canonicalization

`normalizeBlockDomain()` accepts a hostname or URL-like string and converts it
to a bare, lowercase ASCII hostname. It:

- trims whitespace and removes a URI scheme or leading `//`;
- discards path, query, fragment, and a numeric port;
- removes surrounding dots;
- applies `domainToASCII`, so internationalized domains become punycode;
- rejects malformed labels, single-label names such as `localhost`, and values
  longer than DNS limits.

`normalizeDomainList()` deduplicates and limits the accepted input to 500
domains. The same normalization is applied at the privileged boundary rather
than trusting renderer strings.

The hosts format has no wildcard syntax. For an apex two-label domain such as
`youtube.com`, Control writes four names:

```text
youtube.com
www.youtube.com
m.youtube.com
mobile.youtube.com
```

If a configured name is one of `www.`, `m.`, or `mobile.` subdomains, Control
also writes its apex rather than forming a doubled prefix. It does not discover
or block arbitrary subdomains such as `api.youtube.com` or
`news.example.com`; those must be entered separately. Status collapses those
four common variants back to the configured base domain for display and state
comparison.

### The managed hosts section

The website blocker reads the complete platform hosts file, removes any prior
Control (or legacy Focus) managed section, and appends exactly one section:

```text
# --- BEGIN CONTROL MANAGED BLOCKLIST ---
# Managed automatically by Control. Do not edit manually.
127.0.0.1 example.com
::1 example.com
...
# --- END CONTROL MANAGED BLOCKLIST ---
```

Every selected hostname receives both an IPv4 loopback mapping and an IPv6
loopback mapping. This prevents a normal DNS lookup for that exact hostname
from reaching its real address. Entries outside the markers are preserved.
Stopping hosts blocking removes only the marked section; it does not rewrite
unrelated hosts rules. Legacy `FOCUS MANAGED BLOCKLIST` markers are also
recognized and cleaned up so an older version cannot leave orphaned rules.

Before a write, `hostsAlreadyBlocked()` compares the existing marked section
to the exact deterministic section that would be generated. An identical
section is a no-op. After a write, Control rereads the file and verifies that
the expected section survived. It also flushes DNS caches best-effort and
probes up to three blocked domains for loopback resolution. A failed DNS probe
does **not** undo the successful hosts write; status reports that the rules are
installed but not yet verified and suggests restarting/flushing the browser.

### What hosts blocking does and does not cover

Hosts blocking is operating-system DNS-name resolution, not a firewall,
browser extension, proxy, packet filter, or URL filter. Consequently:

- It affects applications that use the system hosts resolution for one of the
  exact written hostnames.
- It does not understand paths: blocking `example.com` cannot permit
  `example.com/study` while denying `example.com/feed`.
- It cannot cover every alternate hostname, CDN hostname, IP address, VPN
  resolver, encrypted DNS/DoH configuration, or application that bypasses the
  system resolver.
- An existing browser connection/cache may persist briefly; cache flushing is
  best-effort and browser-specific DNS caches can need a restart.
- A user with sufficient permission can edit the hosts file, use an alternate
  resolver/network path, or run an application outside the intended model.

These limitations are intrinsic to the chosen mechanism and should not be
described as a complete internet firewall.

### macOS privilege paths

The macOS hosts file is `/etc/hosts`. Control chooses one of two write paths:

1. If the current process already has write access, it writes directly and
   flushes `dscacheutil`/`mDNSResponder` caches.
2. If the optional helper is installed and usable, it streams the host names
   to block, one per line, to
   `sudo -n /Library/PrivilegedHelperTools/control-hosts-helper apply`
   without prompting. `clear` takes no input.

If neither path is available, Control reports that website blocking needs setup.

The one-time helper is a root-owned script at
`/Library/PrivilegedHelperTools/control-hosts-helper` plus a narrowly scoped
sudoers file at `/etc/sudoers.d/control-hosts`. Its sudo rule permits the installing user
only these two argument forms: `control-hosts-helper apply` and
`control-hosts-helper clear`. Any program running as that user can call it, so
it never accepts hosts-file text. It refuses anything but up to 2,000 plain
host names, reads the current `/private/etc/hosts` itself, rebuilds only
Control's section with loopback mappings, and atomically replaces the file.
Such a program can still block or unblock sites, but cannot send a site to
another address. The helper also flushes caches. Installation validates its
sudoers temp file with `visudo -cf`; removal deletes both helper and sudoers files through a separate
privileged prompt.

**Settings → General → Website blocking** shows the helper status and offers
optional setup with one administrator prompt. Control reuses an authorized
helper if one is already installed.

Control compares the installed helper with its own copy and asks for approval
again when they differ. Earlier versions installed a helper at
`/usr/local/libexec/control-hosts-helper` that accepted a complete hosts file.
Until the update is approved, Control uses it only to clear an existing block.
Approving the update removes it.

### Windows privilege path

The Windows hosts file is `%SystemRoot%\\System32\\drivers\\etc\\hosts`.
`writeWindowsHosts()` serializes writes so overlapping session changes cannot
race. Control first attempts an atomic write with its current permissions.
On access denial it uses Windows PowerShell to launch an
elevated copy of Control.exe with `Start-Process -Verb RunAs`, producing one
UAC prompt per actual hosts change.

The elevated process receives the private `--control-hosts-helper` flag and
can only:

- read a `hosts.txt` staged inside a freshly created `control-hosts-*`
  directory directly beneath the OS temporary directory;
- reject a symlinked staging directory or source, non-file source, and
  anything other than a JSON list of up to 500 normalized domains;
- reread the canonical system hosts file after approval, refusing symlinks,
  and rebuild only the Control section with loopback mappings;
- clear the section for an empty list, including when all remaining lines
  are comments as in the default Windows file;
- atomically replace that hosts file; and
- best-effort run `ipconfig /flushdns`.

The staging directory is deleted after completion. The helper is deliberately
not a generic elevated “write any file” primitive. A cancelled UAC prompt is
reported as `Administrator approval was canceled.`

## 3. Website strategy: SelfControl on macOS

The optional `selfcontrol` strategy is available only when the executable
exists at `/Applications/SelfControl.app/Contents/MacOS/selfcontrol-cli`.
Otherwise `startBlocking(..., 'selfcontrol')` transparently falls back to the
dynamic hosts strategy.

For a real SelfControl start, Control first clears its own hosts section, writes
an exclusive mode-`0600` temporary blocklist containing the same expanded
hostname variants, and invokes:

```text
selfcontrol-cli start --blocklist <temp-file> --enddate <ISO timestamp>
```

It polls `selfcontrol-cli is-running` up to six times (350 ms apart) before
reporting success. The duration is the remaining phase plus remaining planned
cycles/breaks, clamped to 1–1440 minutes, because SelfControl cannot be ended
early. When a SelfControl block exists, Control refuses to start or reconfigure
another SelfControl block and refuses to switch to hosts blocking. A later
session stop can clear Control hosts rules but returns an error stating that the
SelfControl block must run to its scheduled end.

## 4. App blocklists: terminate and re-terminate

App blocking is not a launch-denial policy provided by the OS. It is a
best-effort enforcement loop:

1. Resolve saved user-facing names against applications actually installed on
   the machine.
2. Convert resolved apps to safe, specific targets.
3. Immediately close targets that are running.
4. Repeat while the session is active: every 2,000 ms on macOS and every
   4,000 ms on Windows.
5. Stop the interval and discard targets when the session disarms.

Saved names that no longer resolve to an installed app are ignored. They are
not used as arbitrary process selectors. A maximum of 200 requested app names
is accepted for a blocklist. Shared generic executable names (`electron`,
`java`, `python`, `node`, `helper`, etc.) are never used as broad Windows
process kill targets.

### macOS discovery and termination

macOS discovery merges a shallow filesystem scan of standard application
directories (`/Applications`, `/Applications/Utilities`, `/System/Applications`,
their Utilities directory, and the user Applications locations) with a
Spotlight `mdfind` application-bundle search. `Info.plist` provides the display
name, bundle identifier, and executable when available.

The Modes page offers this list when an app is added, on both systems, read again
when it is over a minute old. Control itself and parts of the system are left out.
Icons are read one at a time as they come into view, and only for apps on the
list. If the list cannot be read, a name can still be typed.

For enforcement, Control favors bundle identity. It detects a target with an
exact process-name search and with a process-command match for
`<bundle>/Contents/MacOS/`. It sends `SIGTERM`, waits up to 1.6 seconds,
then sends `SIGKILL` and waits up to 1.2 seconds. Bundle-path matching is
especially important for avoiding name collisions. In the selected-app path,
top-level launchable app bundles are required; System/Library and Library
services and nested `.app` helpers are rejected.

### Windows discovery and termination

Windows discovery runs one PowerShell query over Start Menu `.lnk` targets,
`HKLM`/`HKCU` **App Paths** registry entries, currently running windowed
processes and Microsoft Store packages. A shortcut to a shared `Update.exe`
(Discord, Slack) is resolved to the app in its newest `app-*` folder. When a
saved name is not found, Control searches again if its list is over a minute
old. Entries must resolve to existing local `.exe` files. Control skips
its own executable, the Windows directory, shell processes and common shared
launchers. Matching uses a normalized image filename such as `Discord.exe`.

Each poll obtains one `tasklist /NH /FO CSV` process snapshot, cached for 1.2
seconds so a long list does not generate one process query per app. For a
running target it calls `taskkill /T /IM name.exe`, waits 700 ms, then calls
`taskkill /F /T /IM name.exe` if necessary and verifies from a fresh snapshot.
`/T` includes child processes. Nonzero taskkill exits caused by an app already
having exited are harmless.

### App allowlist mode

In app `allowlist` mode, Control adds `control` to the allowed names, discovers
installed apps, and turns every eligible app not matching an allowed name/path
into a termination target. It resets discovery cache first, so apps installed
since a prior search are included. It refuses to claim verified success when
there are no other target apps to enforce.

On macOS, only top-level user-launchable bundles from `/Applications`,
`/System/Applications`, or the user Applications directory are eligible.
Nested helper apps and core `/System/Library` or `/Library` services are
excluded to avoid killing Finder, Dock, Control Center, XPC services, and other
OS components. On Windows, discovery is limited to the installed-app sources
above and enforcement requires a safe exact executable image name.

This is deliberately less broad than an MDM/kiosk application allowlist. It
does not prevent a new executable from being downloaded and run, account for
every background process, or stop a user with sufficient authority from
stopping Control. It repeatedly closes the discovered disallowed GUI apps.

## 5. “Website allowlist” semantics and browser special cases

`websiteRestrictionMode: 'allowlist'` is **not** a network-wide inverse hosts
rule. A hosts file cannot express “deny all websites except these domains,” and
the normal website enforcement path always sends `blocklist` domains to the
hosts/SelfControl layer.

The allowed-domain list is enforced by the app layer, on macOS only. It works
whether apps use a blocklist or an allowlist, and an empty list blocks nothing:

- **Safari:** every poll asks Safari via AppleScript for every open document
  URL. All URLs must parse and have a hostname equal to, or a subdomain of, an
  allowed domain (with `www.` stripped before comparison). New tabs and start
  pages are ignored. Any disallowed, unparsable or uninspectable result closes
  Safari entirely; if its tabs cannot be read, Control says how to allow it.
- **Chrome web apps:** when a permitted Chrome app (`com.google.Chrome.app.*`)
  shares the main Chrome process, Control avoids killing the main Chrome bundle.
  It inspects each Chrome window and closes any window containing a tab whose
  URL is not exactly HTTPS on an allowed host (or its slash/query continuation).
  If inspection fails, it kills Chrome. This preserves the allowed web app
  where possible while closing ordinary browsing windows.
- **Other browsers:** under an app allowlist they are disallowed applications.
  With an app blocklist, Control closes the known browsers it cannot check
  (`UNCHECKED_BROWSERS` in `blocker.ts`).

Safari behavior needs Automation permission and depends on Safari exposing
URLs to AppleScript. Chrome behavior depends on AppleScript access as well.
Neither behavior is a general browser-agnostic, network-level URL allowlist.

## 6. State, status, observability, and cleanup

The website status is derived from what is installed, not just memory:
`getStatus()` rereads the hosts file and recognizes managed markers. On startup
it adopts an existing section and reconstructs base-domain display state. It
also checks SelfControl's runtime state. Website status includes the active
strategy, domains/count, hosts manageability, helper state, errors, and last
DNS verification result.

The app status is in-process enforcement state: active target display names,
count, restriction mode, allowed apps, and Safari domains. It is not persisted
as an OS policy. Restart reconciliation derives desired app state from the
persisted active session and starts the loop again.

When Control successfully terminates an app while its app blocker is active,
it invokes a kill listener. `appMain.ts` uses that to record/emit a distraction
event. There is no corresponding reliable “blocked website attempted” event:
hosts mapping operates below the app and does not reveal browser attempts.

Stopping a normal session asks both layers to tear down. Hosts cleanup is
idempotent: no managed section means no hosts write. App cleanup stops polling;
it does not reopen closed applications. SelfControl is the intentional
exception: its block cannot be removed early.

## 7. Practical troubleshooting checklist

1. Inspect Shield status. A hosts rule can be active but `verified: false`
   while DNS/browser caching catches up.
2. On macOS, check that the one-time helper is installed and authorized. On
   Windows, approve UAC for each changed hosts state.
3. Check that the desired domain is the actual hostname used by the service;
   add alternate domains not covered by `www`/`m`/`mobile` expansion.
4. Restart the browser when it has cached DNS or an existing connection.
5. For app blocking, choose an app from the list under **Add an app** on the mode's page;
   stale/manual names that do not resolve to an installed target are skipped.
6. For browser allowlisting, use the macOS Safari/Chrome special case only
   with its Automation permission available; do not expect it to filter all
   browsers or all network traffic.
7. Check the session phase and flags. By default, entering a break disarms the
   shield; turn off break website allowance only when the restriction should
   continue through breaks.

## 8. Security and product boundary

Control is a focused-distraction tool. Its website mode modifies a clearly
marked, reversible system hosts section; its app mode closes known disallowed
apps on a timer. The code takes meaningful precautions—typed IPC, validation,
atomic writes, narrow elevation helpers, input normalization, read-back checks,
safe process targeting, and no-op detection—but it is not designed as a
parental-control, enterprise MDM, anti-tamper, or network-security product.

Any documentation or UI copy should preserve that distinction, especially for
the website “allowlist” label and for claims about apps being “blocked.”

## Which sessions block

- A task or Planner item with **No mode** runs only the timer. Nothing is blocked. If its mode was deleted, the default mode is used instead.
- **Session strictness** on Focus is one saved setting for every session you start, on Focus, in Tasks, in the Planner or from search. **Guarded** is the default.
- Guarded and Locked need working blocking when the mode has something to block. Focus never starts without it at these levels. Tasks and the Planner still start when blocking is off in Settings or the mode has no rules.
- A session the Planner starts by itself can always be ended after the 15-second wait, even when the setting is Locked.
- A mode's choice to allow websites during breaks applies at Open and Guarded. Locked keeps them blocked.

## Links

A `control://` link, or another app using the same hand-off, can ask to start a session or to add, replace or delete a note. Control shows what is asked and does nothing until it is confirmed. Requests older than two minutes are ignored, and one that arrives during a session is dropped.

## Obsidian notes of deleted tasks

Deleting a task in Control moves its note to `Archive` inside the tasks folder at the next sync. Undo brings it back. Control never deletes the note, and leaves notes alone that it was not asked to delete.
