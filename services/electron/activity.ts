import { execFile, spawn } from 'child_process';
import type { ChildProcess } from 'child_process';
import { ACTIVITY_REPEAT_MS } from '../../src/desktop/services/activity';
import { IS_WINDOWS, WINDOWS_POWERSHELL } from './platform';

/**
 * Frontmost-app tracker behind "App activity" in Stats. It runs unless the
 * person turned it off in Settings, and pauses while nobody is at the computer.
 *
 * A point says which app is in front from that moment on. While the app stays
 * the same, the point is repeated, so a gap means the tracker was not running.
 * An empty name means nobody was there. The renderer owns persistence (caps
 * and retention live in storage.ts).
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
  /** Frontmost application name, e.g. "Xcode". Empty while nobody is at the computer. */
  app: string;
}

const CHECK_INTERVAL_MS = 30_000;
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
  private checkTimer: ReturnType<typeof setInterval> | null = null;
  private windowsChild: ChildProcess | null = null;
  private windowsRestartTimer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  /** The app in front, and the last one reported. */
  private current: string | null = null;
  private lastApp: string | null = null;
  private lastEmit = 0;
  private away = false;
  private isAway: () => boolean = () => false;
  private listener: ((point: ActivityPoint) => void) | null = null;

  get running(): boolean {
    return this.started;
  }

  setListener(listener: ((point: ActivityPoint) => void) | null): void {
    this.listener = listener;
  }

  setAwayCheck(isAway: () => boolean): void {
    this.isAway = isAway;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.away = false;
    this.checkTimer = setInterval(() => this.check(), CHECK_INTERVAL_MS);
    (this.checkTimer as unknown as { unref?: () => void }).unref?.();
    if (IS_WINDOWS) {
      this.startWindowsStream();
      return;
    }

    void this.sampleMac();
  }

  /** The computer was locked, went to sleep or was left alone. The next check resumes. */
  pause(): void {
    if (!this.started || this.away) return;
    this.away = true;
    this.endRun();
  }

  private endRun(): void {
    if (this.lastApp) this.emit('');
    this.lastApp = null;
  }

  private check(): void {
    if (this.isAway()) return this.pause();
    this.away = false;
    if (this.current && (this.current !== this.lastApp || Date.now() - this.lastEmit >= ACTIVITY_REPEAT_MS)) {
      this.lastApp = this.current;
      this.emit(this.current);
    }
    if (!IS_WINDOWS) void this.sampleMac();
  }

  stop(): void {
    if (this.started) this.endRun();
    this.started = false;
    if (this.checkTimer) {
      clearInterval(this.checkTimer);
      this.checkTimer = null;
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
    this.current = null;
  }

  private async sampleMac(): Promise<void> {
    const app = await readFrontmostAppMac().catch(() => null);
    this.observe(app);
  }

  /** A reading that arrives after a stop or while away must not start a new run. */
  observe(app: string | null | undefined): void {
    if (!app || !this.started) return;
    this.current = app;
    if (this.away || app === this.lastApp) return;
    this.lastApp = app;
    this.emit(app);
  }

  private emit(app: string): void {
    this.lastEmit = Date.now();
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
        this.observe(line.trim());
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
