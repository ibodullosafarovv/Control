# Control for Windows 10 and 11

Use the x64 build on a 64-bit Intel or AMD PC. Both editions store your
workspace in `%APPDATA%\Control`. Back up your data before switching versions.

| Edition | What to expect |
| --- | --- |
| `Control-<version>-windows-x64-setup.exe` | Choose the install location and shortcuts. The installed copy supports launch at sign-in, `control://` links and installer updates. |
| `Control-<version>-windows-x64-portable.exe` | Run without installing. Replace the EXE manually to update. Control leaves startup and link registration alone. Your data stays on the PC. |

Check the download source, publisher and SHA-256 digest before running a build.
Local packages are unsigned unless a signing identity is configured.

## Using Control

Press **Ctrl+1** through **Ctrl+5** for Tasks, Planner, Focus, Notes and Stats.
**Ctrl+,** or **Ctrl+6** opens Settings and **Ctrl+K** opens the command palette.
Press **Alt** to show the menu, which lists the other shortcuts. Capture a
quick note with **Ctrl+Shift+N**, or use the tray menu if the shortcut is taken.

Closing an idle window keeps Control in the system tray. Click its icon to
restore the window. Use **Ctrl+Q** or **Quit Control** in the tray menu to exit.
An active session asks for confirmation.

Website blocking uses the Windows hosts file. Windows may ask for administrator
approval when you start or clear a block. If you cancel cleanup, use **Emergency
Unblock Distractions** from the tray and approve the change. Windows supports
blocking selected sites and allowing or blocking detected desktop apps. Save
your work before enabling app restrictions because they can close open apps.
See [blocking behavior](blocking.md) for limits. Safari automation, SelfControl,
WidgetKit and Mac trackpad haptics are macOS features.

## Building from source

Run these commands in PowerShell from the repository root with a current Node.js
22 LTS or newer and npm. Configure the desktop client ID and secret as described
in [Google integration setup](google-calendar-setup.md) before packaging.

```powershell
npm ci
npm run typecheck
npm test -- tests/windows-port.test.ts tests/windowsIntegration.test.ts tests/windowsDesktop.test.ts tests/windowState.test.ts
npm run package:win
Get-FileHash -Algorithm SHA256 .\release\*-windows-x64-*.exe
Get-Content .\release\SHA256SUMS-windows.txt
```

The build checks the x64 PE header of `release\win-unpacked\Control.exe` and
produces both EXEs and their checksums in `release\`. Packaging does not publish
a release. For a faster local build, use `npm run package:win:dir`.

## Verification on Windows

The **Windows desktop** GitHub Actions workflow builds both editions on Windows
Server 2022 and 2025 using test-only OAuth credentials. It runs the installed
app, uninstalls it, and launches the portable EXE. It publishes no artifacts.

With Playwright available to Node (locally or via `NODE_PATH`), run the
packaged desktop checks on a test PC.

```powershell
$env:CONTROL_TEST_EXECUTABLE = (Resolve-Path .\release\win-unpacked\Control.exe).Path
node scripts/performance/desktop.cjs 0 100
Remove-Item Env:CONTROL_TEST_EXECUTABLE
```

The two disposable profiles check task entry, Stats, keyboard navigation, saved
data after relaunch, and restoring the tray window on a simulated second launch.
Both should report `"persisted":true`, `"changed":false` and `"packaged":true`.

On clean Windows 10 and 11 test accounts, also install, upgrade, uninstall and
run the portable edition separately. Check shortcuts, notifications, sign-in
startup and links. Verify the portable copy leaves Windows registrations
unchanged. Follow the [desktop checklist](desktop-smoke-test.md) and test the
UAC approval and cancellation paths only in a disposable test environment.
