import { readText, atomicText } from './safeFiles';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import { HOSTS_FILE, IS_WINDOWS } from './platform';

const execFileAsync = promisify(execFile);

/** Private argv flag used by the elevated copy of this executable. */
export const HOSTS_HELPER_FLAG = '--control-hosts-helper';

/** Quote a value for a single-quoted PowerShell string literal. */
export function psSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** PowerShell `-EncodedCommand` input (UTF-16LE, base64). */
export function encodePowerShellCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

/**
 * Stage file names must live in a directory we created via mkdtemp. The helper
 * runs elevated, so it must never be usable as a generic "overwrite any file"
 * primitive if invoked directly.
 */
export function isAllowedHostsHelperSource(sourcePath: string): boolean {
  try {
    const resolved = path.resolve(sourcePath);
    const tempRoot = path.resolve(os.tmpdir());
    const dir = path.dirname(resolved);
    return (
      path.basename(resolved).toLowerCase() === 'hosts.txt' &&
      path.dirname(dir) === tempRoot && !fs.lstatSync(dir).isSymbolicLink() &&
      fs.lstatSync(resolved).isFile() &&
      path.basename(dir).startsWith('control-hosts-')
    );
  } catch {
    return false;
  }
}

function validateHostsContent(content: string): void {
  if (!content.trim()) throw new Error('Refusing to write an empty hosts file.');
  // Keep the same guard as the macOS helper: a hosts file without a loopback
  // entry is almost certainly the wrong payload.
  if (!/(^|\r?\n)\s*(127\.0\.0\.1|::1)\s+/i.test(content)) {
    throw new Error('Refusing hosts content without a loopback entry.');
  }
}


function writeFileAtomic(destPath: string, content: string): void {
  if (fs.lstatSync(destPath, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Linked hosts file.');
  atomicText(destPath, content);
}

/**
 * Runs inside the elevated copy of Control.exe. No PowerShell, no C# runtime and
 * no temp script: Node's own fs performs the write, then the process exits.
 */
export function runHostsWriteHelper(
  sourcePath: string,
  destPath: string = HOSTS_FILE
): number {
  const sourceAllowed = isAllowedHostsHelperSource(sourcePath);
  try {
    if (!IS_WINDOWS) {
      throw new Error('The hosts helper is only available on Windows.');
    }
    if (!sourceAllowed) {
      throw new Error('Invalid hosts helper source path.');
    }
    if (path.resolve(destPath) !== path.resolve(HOSTS_FILE)) {
      throw new Error('The hosts helper may only write the system hosts file.');
    }

    const content = readText(sourcePath, 8 * 1024 * 1024);
    validateHostsContent(content);
    writeFileAtomic(HOSTS_FILE, content);

    try {
      execFileSync(path.resolve(path.dirname(HOSTS_FILE), '../../ipconfig.exe'), ['/flushdns'], { windowsHide: true, timeout: 8_000 });
    } catch {
      /* DNS flush is best-effort. */
    }
    return 0;
  } catch (err) {
    // The staging directory belongs to the unelevated caller. Never write back into it.
    console.error(err instanceof Error ? err.message : 'Hosts helper failed.');
    return 1;
  }
}

/**
 * Minimal UAC launcher. The only thing PowerShell does here is `Start-Process
 * -Verb RunAs`; all actual file work happens in the native Node helper above.
 * Passing the script with `-EncodedCommand` removes the old `.ps1` files from
 * %TEMP% that antivirus heuristics flagged.
 */
function commandLineQuote(value: string): string {
  // Windows argv quoting: wrap in double quotes so spaces in user names and
  // install paths survive Start-Process' space-joined -ArgumentList.
  return `"${value.replace(/"/g, '\\"')}"`;
}

export function buildElevationScript(
  sourcePath: string,
  destPath: string = HOSTS_FILE,
  executablePath: string = process.execPath
): string {
  const helperArgs = [HOSTS_HELPER_FLAG, sourcePath, destPath];
  // `electron .` needs the app path as the first argument; a packaged
  // Control.exe does not.
  if (process.defaultApp) {
    const appPath = process.argv[1] ? path.resolve(process.argv[1]) : process.cwd();
    helperArgs.unshift(appPath);
  }

  return [
    "$ErrorActionPreference = 'Stop'",
    `$exe = ${psSingleQuote(executablePath)}`,
    `$arguments = @(${helperArgs.map((arg) => psSingleQuote(commandLineQuote(arg))).join(',')})`,
    'try {',
    '  $p = Start-Process -FilePath $exe -ArgumentList $arguments -Verb RunAs -Wait -PassThru -WindowStyle Hidden',
    '  exit $p.ExitCode',
    '} catch {',
    '  Write-Error $_',
    '  exit 1223',
    '}',
  ].join('\r\n');
}

function isCancellation(error: unknown): boolean {
  const err = error as { code?: number | string; stderr?: string; message?: string };
  if (err?.code === 1223 || err?.code === '1223') return true;
  const text = `${err?.stderr || ''} ${err?.message || ''}`;
  return /canceled|cancelled|1223|操作已被用户取消/i.test(text);
}

function hostsFileWritable(): boolean {
  try {
    fs.accessSync(HOSTS_FILE, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

let writeQueue: Promise<void> = Promise.resolve();

/**
 * Replace the Windows hosts file with `content`.
 *
 * If the process can already write the file (portable/administrator launch),
 * the native helper runs in-process. Otherwise one UAC prompt elevates a copy
 * of Control.exe that performs the same native write and exits. Writes are
 * serialized so overlapping session syncs cannot drop the newest content.
 */
export async function writeWindowsHosts(content: string): Promise<void> {
  if (!IS_WINDOWS) throw new Error('Windows hosts writer is only available on Windows.');

  const next = writeQueue.then(() => writeWindowsHostsInternal(content));
  writeQueue = next.catch(() => undefined);
  return next;
}

async function writeWindowsHostsInternal(content: string): Promise<void> {
  validateHostsContent(content);
  // Skip redundant UAC prompts/writes when the file already matches. The
  // blocker does its own managed-block check, but this also guards direct
  // callers and a stale per-session key.
  try {
    if (fs.readFileSync(HOSTS_FILE, 'utf-8') === content) return;
  } catch {
    /* read may fail; fall through to the write */
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'control-hosts-'));
  const sourcePath = path.join(dir, 'hosts.txt');

  try {
    fs.writeFileSync(sourcePath, content, 'utf-8');

    if (hostsFileWritable()) {
      const code = runHostsWriteHelper(sourcePath);
      if (code !== 0) {
        throw new Error('The hosts helper failed.');
      }
      return;
    }

    const script = buildElevationScript(sourcePath);
    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-EncodedCommand',
        encodePowerShellCommand(script),
      ],
      { timeout: 120_000, windowsHide: true, maxBuffer: 1024 * 1024 }
    );
  } catch (error) {
    if (isCancellation(error)) {
      throw new Error('Administrator approval was canceled.');
    }
    const err = error as { stderr?: string; message?: string };
    throw new Error(
        (err?.stderr || '').trim() ||
        (err?.message || '').trim() ||
        'Unable to update the Windows hosts file.'
    );
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* temp cleanup is best-effort */
    }
  }
}

/** Flush the Windows DNS cache (best-effort). */
export async function flushWindowsDns(): Promise<void> {
  try {
    await execFileAsync('ipconfig.exe', ['/flushdns'], {
      timeout: 8000,
      windowsHide: true,
    });
  } catch {
    /* DNS cache flush is best-effort. */
  }
}
