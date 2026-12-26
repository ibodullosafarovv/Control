import { readText, atomicText } from './safeFiles';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import { HOSTS_FILE, IS_WINDOWS, WINDOWS_POWERSHELL, WINDOWS_SYSTEM32 } from './platform';
import { ANY_MANAGED_SECTION_RE, buildManagedSection } from './managedHosts';
import { normalizeBlockDomain } from '../../src/desktop/services/domains';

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

// Windows' stock hosts file may contain only comments. An empty domain list
// removes just our section, even when that leaves no active loopback mapping.
export function updateWindowsHosts(current: string, domains: unknown): string {
  if (!Array.isArray(domains) || domains.length > 500 ||
      !domains.every(d => typeof d === 'string' && d.length > 0 && normalizeBlockDomain(d) === d)) {
    throw new Error('Invalid Windows website list.');
  }
  if (current.includes('\0')) throw new Error('Unsupported hosts file encoding.');
  const section = new RegExp('^' + ANY_MANAGED_SECTION_RE.source + '(?:\\r?\\n|$)', 'gm');
  const clean = current.replace(section, '');
  if (!domains.length) return clean;
  const newline = current.includes('\r\n') || !current.includes('\n') ? '\r\n' : '\n';
  const separator = clean && !clean.endsWith('\n') ? newline : '';
  return clean + separator + buildManagedSection(domains).replace(/\n/g, newline) + newline;
}

function applyWindowsHosts(domains: unknown): void {
  const stat = fs.lstatSync(HOSTS_FILE);
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw new Error('Invalid Windows hosts file.');
  // A one-byte encoding preserves existing comments, even in a legacy Windows
  // code page. Our own entries contain only normalized ASCII host names.
  const current = fs.readFileSync(HOSTS_FILE, 'latin1');
  const next = updateWindowsHosts(current, domains);
  if (next === current) return;
  atomicText(HOSTS_FILE, Buffer.from(next, 'latin1'));
  try {
    execFileSync(path.join(WINDOWS_SYSTEM32, 'ipconfig.exe'), ['/flushdns'], { windowsHide: true, timeout: 8_000 });
  } catch {
    /* DNS flush is best-effort. */
  }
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

    applyWindowsHosts(JSON.parse(readText(sourcePath, 256 * 1024)));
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
    '  if ($_.Exception.NativeErrorCode -eq 1223 -or $_.Exception.InnerException.NativeErrorCode -eq 1223) { exit 1223 }',
    '  exit 1',
    '}',
  ].join('\r\n');
}

function isCancellation(error: unknown): boolean {
  const err = error as { code?: number | string; stderr?: string; message?: string };
  if (err?.code === 1223 || err?.code === '1223') return true;
  const text = `${err?.stderr || ''} ${err?.message || ''}`;
  return /canceled|cancelled|1223|操作已被用户取消/i.test(text);
}

let writeQueue: Promise<void> = Promise.resolve();

/**
 * Serialize writes so overlapping session changes cannot drop the latest request.
 * Stage only domains for the elevated helper, never a replacement system file.
 */
export async function writeWindowsHosts(domains: string[]): Promise<void> {
  if (!IS_WINDOWS) throw new Error('Windows hosts writer is only available on Windows.');

  const next = writeQueue.then(() => writeWindowsHostsInternal(domains));
  writeQueue = next.catch(() => undefined);
  return next;
}

async function writeWindowsHostsInternal(domains: string[]): Promise<void> {
  // W_OK does not check Windows directory ACLs. Try the atomic write and
  // elevate only if the OS actually denies access.
  try {
    applyWindowsHosts(domains);
    return;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EACCES' && code !== 'EPERM') throw error;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'control-hosts-'));
  const sourcePath = path.join(dir, 'hosts.txt');

  try {
    fs.writeFileSync(sourcePath, JSON.stringify(domains), { flag: 'wx', mode: 0o600 });

    const script = buildElevationScript(sourcePath);
    await execFileAsync(
      WINDOWS_POWERSHELL,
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
    throw new Error('Unable to update the Windows hosts file. Check administrator access and try again.');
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
    await execFileAsync(path.join(WINDOWS_SYSTEM32, 'ipconfig.exe'), ['/flushdns'], {
      timeout: 8000,
      windowsHide: true,
    });
  } catch {
    /* DNS cache flush is best-effort. */
  }
}
