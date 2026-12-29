import { execFile } from 'child_process';
import { promisify } from 'util';
import { win32 } from 'node:path';
import type { InstalledAppInfo } from '../../src/desktop/types';
import { IS_WINDOWS, WINDOWS_POWERSHELL, WINDOWS_ROOT, WINDOWS_SYSTEM32 } from './platform';
import { apps as validAppNames } from './validation';

const execFileAsync = promisify(execFile);

/** `Discord`, `Discord.exe`, or a full path → `Discord.exe`. */
export function windowsImageName(value: string): string {
  let name = String(value || '').trim().replace(/^"+|"+$/g, '');
  name = name.replace(/\\/g, '/').split('/').pop() || name;
  name = name.replace(/\.exe$/i, '').trim();
  return name ? `${name}.exe` : '';
}

/** Image name without the `.exe` suffix, used for matching lookup tables. */
export function windowsBaseName(value: string): string {
  return windowsImageName(value).replace(/\.exe$/i, '');
}

// Discovery includes Start Menu system tools, the desktop shell and shared
// shortcut launchers. None of these should become targets in allow-only mode.
const protectedImages = new Set([
  'control', 'explorer', 'shellexperiencehost', 'startmenuexperiencehost', 'searchhost',
  'applicationframehost', 'runtimebroker', 'securityhealthsystray', 'taskmgr', 'dwm',
  'cmd', 'powershell', 'pwsh', 'conhost', 'windowsterminal', 'msiexec', 'rundll32',
  'setup', 'update', 'updater', 'uninstall', 'unins000', 'msedgewebview2',
]);

export function isWindowsAppEligible(file: string, windowsRoot = WINDOWS_ROOT): boolean {
  if (!/^[a-z]:[\\/].+\.exe$/i.test(file)) return false;
  const normalized = win32.normalize(file).toLowerCase();
  const image = windowsBaseName(normalized);
  return !normalized.startsWith(win32.join(windowsRoot, '\\').toLowerCase()) &&
    !protectedImages.has(image) && /^[a-z0-9][a-z0-9 _+.\-]{0,119}$/.test(image);
}

/**
 * One PowerShell pass over Start Menu shortcuts, App Paths registry entries,
 * currently-running windowed apps and Microsoft Store apps. Returns name and
 * executable path.
 */
export function buildInstalledAppsScript(): string {
  return [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    "$ErrorActionPreference = 'SilentlyContinue'",
    '$found = [ordered]@{}',
    'function Add-AppEntry([string]$Name, [string]$Target) {',
    '  if (-not $Name -or -not $Target) { return }',
    "  $Target = $Target.Trim().Trim('\"')",
    "  if ($Target -notmatch '(?i)\\.exe$') { return }",
    '  if (-not (Test-Path -LiteralPath $Target -PathType Leaf)) { return }',
    '  $key = $Target.ToLowerInvariant()',
    '  if ($found.Contains($key)) { return }',
    '  $found[$key] = [pscustomobject]@{',
    '    name = $Name.Trim()',
    '    path = $Target',
    '  }',
    '}',
    // Discord, Slack and similar apps start through a shared Update.exe. The
    // app itself sits next to it, in the newest app-<version> folder.
    'function Get-ShortcutApp($Shortcut) {',
    '  $target = [string]$Shortcut.TargetPath',
    "  if ($target -match '(?i)\\\\Update\\.exe$' -and [string]$Shortcut.Arguments -match '(?i)--processStart(?:=|\\s+)\"?([^\"]+?\\.exe)') {",
    '    $image = [IO.Path]::GetFileName($Matches[1])',
    "    $versions = Get-ChildItem -LiteralPath (Split-Path -Parent $target) -Directory -Filter 'app-*' | Sort-Object LastWriteTime -Descending",
    '    foreach ($version in $versions) {',
    '      $candidate = Join-Path $version.FullName $image',
    '      if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }',
    '    }',
    '  }',
    '  return $target',
    '}',
    '$shell = New-Object -ComObject WScript.Shell',
    "$startDirs = @((Join-Path $env:ProgramData 'Microsoft\\Windows\\Start Menu\\Programs'), (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'))",
    'foreach ($dir in $startDirs) {',
    '  if (-not (Test-Path -LiteralPath $dir)) { continue }',
    '  Get-ChildItem -LiteralPath $dir -Filter *.lnk -Recurse -File | ForEach-Object {',
    '    $shortcut = $shell.CreateShortcut($_.FullName)',
    '    Add-AppEntry ([IO.Path]::GetFileNameWithoutExtension($_.Name)) (Get-ShortcutApp $shortcut)',
    '  }',
    '}',
    "$appPathRoots = @('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*', 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*')",
    'foreach ($root in $appPathRoots) {',
    '  Get-ItemProperty -Path $root | ForEach-Object {',
    "    $target = $_.'(default)'",
    '    Add-AppEntry ([IO.Path]::GetFileNameWithoutExtension([string]$target)) $target',
    '  }',
    '}',
    'Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object {',
    '  $process = $_',
    '  if (-not $process.Path) { return }',
    '  if ($process.Description) { $label = $process.Description } else { $label = $process.ProcessName }',
    '  Add-AppEntry $label $process.Path',
    '}',
    // Microsoft Store apps have neither a .lnk file nor an App Paths entry.
    "Get-AppxPackage | Where-Object { -not $_.IsFramework -and $_.SignatureKind -eq 'Store' -and $_.InstallLocation } | ForEach-Object {",
    '  $package = $_',
    '  foreach ($application in @((Get-AppxPackageManifest -Package $package).Package.Applications.Application)) {',
    "    if (-not $application.Executable -or $application.VisualElements.AppListEntry -eq 'none') { continue }",
    '    $label = [string]$application.VisualElements.DisplayName',
    "    if (-not $label -or $label -like 'ms-resource:*') { $label = [IO.Path]::GetFileNameWithoutExtension([string]$application.Executable) }",
    '    Add-AppEntry $label (Join-Path $package.InstallLocation ([string]$application.Executable))',
    '  }',
    '}',
    '$rows = @($found.Values) | Sort-Object name',
    'if ($rows.Count -eq 0) {',
    "  '[]'",
    '} else {',
    '  $json = $rows | ConvertTo-Json -Compress -Depth 3',
    "  if ($json.TrimStart().StartsWith('[')) { $json } else { \"[$json]\" }",
    '}',
  ].join('\n');
}

interface WindowsAppRow {
  name?: unknown;
  path?: unknown;
}

export async function listWindowsInstalledApps(): Promise<InstalledAppInfo[]> {
  if (!IS_WINDOWS) return [];
  try {
    const { stdout } = await execFileAsync(
      WINDOWS_POWERSHELL,
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        buildInstalledAppsScript(),
      ],
      { timeout: 30_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }
    );
    const text = (stdout || '').trim();
    if (!text) return [];
    const start = text.indexOf('[');
    const parsed = JSON.parse(start >= 0 ? text.slice(start) : text);
    const rows: WindowsAppRow[] = Array.isArray(parsed) ? parsed : [parsed];
    const apps: InstalledAppInfo[] = [];
    for (const row of rows) {
      const name = typeof row?.name === 'string' ? row.name.trim() : '';
      const appPath = typeof row?.path === 'string' ? row.path.trim() : '';
      if (!isWindowsAppEligible(appPath)) continue;
      // Keep localized labels where possible. A shortcut label that cannot
      // be stored as a mode rule must not invalidate the entire workspace.
      const label = validAppNames([name]) ? name : windowsBaseName(appPath);
      apps.push({ name: label, path: appPath, executable: windowsImageName(appPath) });
    }
    return apps;
  } catch (error) {
    console.warn('Windows app discovery failed:', error);
    return [];
  }
}

/** Locale-independent check: tasklist CSV prints a quoted row only when found. */
export async function isWindowsProcessRunning(
  imageName: string,
  options: { force?: boolean } = {}
): Promise<boolean> {
  if (!IS_WINDOWS) return false;
  const image = windowsImageName(imageName);
  if (!image) return false;
  const running = await listRunningWindowsProcesses(options);
  return running.has(image.toLowerCase());
}

const PROCESS_SNAPSHOT_TTL_MS = 1_200;
let processSnapshot: { at: number; names: Set<string> } | null = null;
let processSnapshotInFlight: Promise<Set<string>> | null = null;

/** Drop the cached process table (e.g. immediately after killing something). */
export function invalidateWindowsProcessSnapshot(): void {
  processSnapshot = null;
}

function parseTasklistCsv(text: string): Set<string> {
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    // Rows are `"image.exe","1234",...`; localized "INFO:" lines are ignored.
    if (!line.startsWith('"')) continue;
    const end = line.indexOf('"', 1);
    if (end <= 1) continue;
    const image = line.slice(1, end).trim().toLowerCase();
    if (image) names.add(image);
  }
  return names;
}

/**
 * One `tasklist` call returns every running image name. All callers share the
 * result for a short window, so a blocklist with N apps costs one process per
 * poll instead of N subprocesses.
 */
export async function listRunningWindowsProcesses(
  options: { force?: boolean } = {}
): Promise<Set<string>> {
  if (!IS_WINDOWS) return new Set();
  const now = Date.now();
  if (!options.force && processSnapshot && now - processSnapshot.at < PROCESS_SNAPSHOT_TTL_MS) {
    return processSnapshot.names;
  }
  if (processSnapshotInFlight) return processSnapshotInFlight;

  const request = (async () => {
    try {
      const { stdout } = await execFileAsync(win32.join(WINDOWS_SYSTEM32, 'tasklist.exe'), ['/NH', '/FO', 'CSV'], {
        timeout: 5_000,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
      });
      const names = parseTasklistCsv(stdout || '');
      processSnapshot = { at: Date.now(), names };
      return names;
    } catch {
      // Prefer a slightly stale snapshot over a false "nothing is running"
      // result that would let a blocked app slip through.
      return processSnapshot?.names ?? new Set<string>();
    }
  })();

  processSnapshotInFlight = request;
  try {
    return await request;
  } finally {
    if (processSnapshotInFlight === request) processSnapshotInFlight = null;
  }
}

/** Ask Windows to close (graceful) or terminate (force) every matching process. */
export async function killWindowsProcess(
  imageName: string,
  force: boolean
): Promise<void> {
  if (!IS_WINDOWS) return;
  const image = windowsImageName(imageName);
  if (!image || protectedImages.has(windowsBaseName(image).toLowerCase())) return;
  const args = force ? ['/F', '/T', '/IM', image] : ['/T', '/IM', image];
  try {
    await execFileAsync(win32.join(WINDOWS_SYSTEM32, 'taskkill.exe'), args, {
      timeout: 8000,
      windowsHide: true,
    });
  } catch {
    /* taskkill returns non-zero when the process already exited */
  }
}
