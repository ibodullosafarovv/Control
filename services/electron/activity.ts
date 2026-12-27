import { execFile, spawn } from 'child_process';
import type { ChildProcess } from 'child_process';
import { IS_WINDOWS, WINDOWS_POWERSHELL } from './platform';

/**
 * Optional frontmost-app tracker (feature 1: automatic time tracking).
 *
 * Off by default. When enabled it reports change-points to a listener. The
 * renderer owns persistence (caps + retention live in storage.ts).
 *
 * macOS reads the frontmost app with one `osascript` call every 30 s. Windows
 * starts a single long-lived PowerShell helper that reads the foreground
 * window every 5 s. Spawning `powershell.exe` on every sample (the previous
 * implementation) cost 0.5–1.5 s of .NET startup and generated a storm of
 * short-lived processes.
 */
export interface ActivityPoint {
  /** Epoch ms of the sample. */
  t: number;
  /** Frontmost application name, e.g. "Xcode". */
  app: string;
}

const MAC_SAMPLE_INTERVAL_MS = 30_000;
const OSASCRIPT_TIMEOUT_MS = 8_000;
const WINDOWS_SAMPLE_INTERVAL_MS = 5_000;
const WINDOWS_RESTART_DELAY_MS = 15_000;

/** Win32 foreground-window lookup; prints the friendly app description. */
const WINDOWS_FOREGROUND_STREAM_SCRIPT = [
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  "$ErrorActionPreference = 'SilentlyContinue'",
  'Add-Type -TypeDefinition @\'',
  'using System;',
  'using System.Runtime.InteropServices;',
  'public static class ControlForeground {',
  '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
  '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);',
  '}',
  "'@",
  '$last = ""',
  '$parentPid = 0',
  'if ($env:CONTROL_PARENT_PID) { [int]::TryParse($env:CONTROL_PARENT_PID, [ref]$parentPid) | Out-Null }',
  'while ($true) {',
  '  if ($parentPid -gt 0 -and -not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)) { break }',
  '  $handle = [ControlForeground]::GetForegroundWindow()',
  '  $name = ""',
  '  if ($handle -ne [IntPtr]::Zero) {',
  '    $targetPid = [uint32]0',
  '    [void][ControlForeground]::GetWindowThreadProcessId($handle, [ref]$targetPid)',
  '    if ($targetPid -ne 0) {',
  '      $process = Get-Process -Id $targetPid -ErrorAction SilentlyContinue',
  '      if ($process) {',
  '        if ($process.Description) { $name = $process.Description } else { $name = $process.ProcessName }',
  '      }',
  '    }',
  '  }',
  '  if ($name -and $name -ne $last) {',
  '    $last = $name',
  '    [Console]::Out.WriteLine($name)',
  '    [Console]::Out.Flush()',
  '  }',
  `  Start-Sleep -Milliseconds ${WINDOWS_SAMPLE_INTERVAL_MS}`,
  '}',
].join('\n');

/** AppleScript prints "missing value" (its null) when a process has no name. */
export function parseMacAppName(stdout: string): string | null {
  const name = stdout.trim();
  return name && name !== 'missing value' ? name : null;
}

function readFrontmostAppMac(): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'osascript',
      ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true'],
      { timeout: OSASCRIPT_TIMEOUT_MS },
      (err, stdout) => {
        if (err) {
          resolve(null);
          return;
        }
        resolve(parseMacAppName(String(stdout || '')));
      }
    );
  });
}

export class ActivityTracker {
  private macTimer: ReturnType<typeof setInterval> | null = null;
  private windowsChild: ChildProcess | null = null;
  private windowsRestartTimer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private lastApp: string | null = null;
  private listener: ((point: ActivityPoint) => void) | null = null;

  get running(): boolean {
    return this.started;
  }

  setListener(listener: ((point: ActivityPoint) => void) | null): void {
    this.listener = listener;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    if (IS_WINDOWS) {
      this.startWindowsStream();
      return;
    }

    void this.sampleMac();
    this.macTimer = setInterval(() => {
      void this.sampleMac();
    }, MAC_SAMPLE_INTERVAL_MS);
    if (typeof this.macTimer === 'object' && this.macTimer !== null) {
      (this.macTimer as unknown as { unref?: () => void }).unref?.();
    }
  }

  stop(): void {
    this.started = false;
    if (this.macTimer) {
      clearInterval(this.macTimer);
      this.macTimer = null;
    }
    if (this.windowsRestartTimer) {
      clearTimeout(this.windowsRestartTimer);
      this.windowsRestartTimer = null;
    }
    if (this.windowsChild) {
      try {
        this.windowsChild.kill();
      } catch {
        /* already gone */
      }
      this.windowsChild = null;
    }
    this.lastApp = null;
  }

  private async sampleMac(): Promise<void> {
    const app = await readFrontmostAppMac().catch(() => null);
    this.emitIfChanged(app);
  }

  private emitIfChanged(app: string | null | undefined): void {
    if (!app) return;
    if (app === this.lastApp) return;
    this.lastApp = app;
    try {
      this.listener?.({ t: Date.now(), app });
    } catch {
      /* listener must never break the poller */
    }
  }

  private startWindowsStream(): void {
    if (!this.started || this.windowsChild) return;

    const child = spawn(
      WINDOWS_POWERSHELL,
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        WINDOWS_FOREGROUND_STREAM_SCRIPT,
      ],
      {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, CONTROL_PARENT_PID: String(process.pid) },
      }
    );

    this.windowsChild = child;
    let buffer = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        this.emitIfChanged(line.trim());
      }
    });

    child.on('error', () => {
      if (this.windowsChild === child) this.windowsChild = null;
      this.scheduleWindowsRestart();
    });
    child.on('close', () => {
      if (this.windowsChild === child) this.windowsChild = null;
      this.scheduleWindowsRestart();
    });
  }

  private scheduleWindowsRestart(): void {
    if (!this.started || this.windowsRestartTimer) return;
    this.windowsRestartTimer = setTimeout(() => {
      this.windowsRestartTimer = null;
      this.startWindowsStream();
    }, WINDOWS_RESTART_DELAY_MS);
    this.windowsRestartTimer.unref?.();
  }
}

export const activityTracker = new ActivityTracker();
