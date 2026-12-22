import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import {
  HOSTS_HELPER_FLAG,
  buildElevationScript,
  encodePowerShellCommand,
  isAllowedHostsHelperSource,
  psSingleQuote,
} from '../services/electron/windowsHosts';
import { windowsImageName } from '../services/electron/windowsApps';

describe('Windows hosts helper', () => {
  it('escapes single quotes for PowerShell literals', () => {
    expect(psSingleQuote("C:\\Users\\O'Brien\\hosts")).toBe("'C:\\Users\\O''Brien\\hosts'");
  });

  it('uses one UAC launcher and calls the native helper instead of a .ps1 file', () => {
    const script = buildElevationScript(
      'C:\\Users\\Test User\\AppData\\Local\\Temp\\control-hosts-abc\\hosts.txt',
      'C:\\Windows\\System32\\drivers\\etc\\hosts',
      'C:\\Program Files\\Control\\Control.exe'
    );
    expect(script).toContain('Start-Process');
    expect(script).toContain('-Verb RunAs');
    expect(script).toContain(HOSTS_HELPER_FLAG);
    expect(script).toContain('exit $p.ExitCode');
    // File work is done by Node inside Control.exe, not by PowerShell.
    expect(script).not.toContain('Copy-Item');
    expect(script).not.toContain('Move-Item');
    expect(script).not.toContain('.ps1');
  });

  it('encodes a UTF-16LE base64 command for -EncodedCommand', () => {
    const script = "Write-Output 'hello'";
    const encoded = encodePowerShellCommand(script);
    expect(Buffer.from(encoded, 'base64').toString('utf16le')).toBe(script);
  });

  it('accepts only staged hosts.txt files from its own temp directory', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'control-hosts-'));
    const staged = path.join(dir, 'hosts.txt');
    fs.writeFileSync(staged, '127.0.0.1 localhost\n', 'utf-8');
    try {
      expect(isAllowedHostsHelperSource(staged)).toBe(true);
      expect(isAllowedHostsHelperSource(path.join(os.tmpdir(), 'hosts.txt'))).toBe(false);
      expect(isAllowedHostsHelperSource('C:\\Windows\\System32\\drivers\\etc\\hosts')).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Windows executable matching', () => {
  it('normalizes display names, exe names, and paths', () => {
    expect(windowsImageName('Discord')).toBe('Discord.exe');
    expect(windowsImageName('Discord.exe')).toBe('Discord.exe');
    expect(windowsImageName('"C:\\Program Files\\Discord\\Discord.exe"')).toBe('Discord.exe');
    expect(windowsImageName('')).toBe('');
  });
});
