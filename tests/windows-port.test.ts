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
  updateWindowsHosts,
} from '../services/electron/windowsHosts';
import { isWindowsAppEligible, windowsImageName } from '../services/electron/windowsApps';
import { hostsAlreadyBlocked, hasManagedSection } from '../services/electron/blocker';

describe('Windows hosts helper', () => {
  const stock = '# localhost name resolution is handled within DNS itself.\r\n# 127.0.0.1 localhost\r\n# ::1 localhost\r\n';

  it.each([stock, '', '# Café\r\n10.1.2.3 internal.example\r\n', '127.0.0.1 localhost\n'])(
    'can apply, replace and clear blocks without an active localhost entry (%#)', current => {
      const blocked = updateWindowsHosts(current, ['example.com']);
      expect(hostsAlreadyBlocked(blocked, ['example.com'])).toBe(true);
      expect(updateWindowsHosts(blocked, ['example.com'])).toBe(blocked);
      const changed = updateWindowsHosts(blocked, ['test.example']);
      expect(changed).not.toContain('example.com');
      expect(hostsAlreadyBlocked(changed, ['test.example'])).toBe(true);
      expect(updateWindowsHosts(changed, [])).toBe(current);
    }
  );

  it('preserves edits made outside the block while waiting for approval', () => {
    const blocked = updateWindowsHosts(stock, ['example.com']);
    expect(blocked).not.toMatch(/(?<!\r)\n/);
    const extra = '10.0.0.3 example.local\r\n';
    const cleared = updateWindowsHosts(blocked + extra, []);
    expect(cleared).toBe(stock + extra);
    expect(hasManagedSection(cleared)).toBe(false);
  });

  it('rejects full replacement files and invalid staged domains', () => {
    for (const input of [stock, {}, [null], [''], ['a.example\n10.1.2.3 localhost'], ['https://example.com'], Array(501).fill('example.com')]) {
      expect(() => updateWindowsHosts(stock, input)).toThrow();
    }
  });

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
  it('excludes the desktop shell, system directories, shared launchers and Control itself', () => {
    for (const file of ['C:\\Windows\\System32\\notepad.exe', 'c:/WINDOWS/explorer.exe',
      'C:\\Tools\\Explorer.EXE', 'C:\\Apps\\Update.exe', 'C:\\Program Files\\Control\\Control.exe',
      'C:\\Apps\\..\\Windows\\regedit.exe', '\\\\server\\share\\app.exe', 'not-a-path.exe']) {
      expect(isWindowsAppEligible(file, 'C:\\Windows')).toBe(false);
    }
    expect(isWindowsAppEligible('C:\\Program Files\\Example\\Example.exe', 'C:\\Windows')).toBe(true);
  });

  it('normalizes display names, exe names, and paths', () => {
    expect(windowsImageName('Discord')).toBe('Discord.exe');
    expect(windowsImageName('Discord.exe')).toBe('Discord.exe');
    expect(windowsImageName('"C:\\Program Files\\Discord\\Discord.exe"')).toBe('Discord.exe');
    expect(windowsImageName('')).toBe('');
  });
});
