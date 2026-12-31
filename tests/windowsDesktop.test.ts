import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_MODES, INITIAL_SETTINGS } from '../src/desktop/services/defaultData';
import { ModePage } from '../src/desktop/components/ModePage';
import { SettingsView } from '../src/desktop/components/SettingsView';
import { shortcutLabel, dataFileLabel } from '../src/desktop/services/platform';
import { resolveTasksFolder } from '../src/desktop/services/obsidian';

vi.hoisted(() => vi.stubGlobal('window', { controlAPI: { platform: 'win32' } }));
afterEach(() => vi.unstubAllGlobals());

function renderSettings(isPortable: boolean) {
  vi.stubGlobal('window', { controlAPI: { platform: 'win32', isPortable } });
  return renderToStaticMarkup(createElement(SettingsView, {
    settings: INITIAL_SETTINGS, modes: INITIAL_MODES, theme: 'light',
    onSaveSettings: vi.fn(), onCopyRestored: vi.fn(), onExportBackup: vi.fn(), onImportBackup: vi.fn(),
    onBackToTasks: vi.fn(), onEnableTelemetry: vi.fn(),
  }));
}

describe('Windows renderer', () => {
  it('uses the desktop bridge for shortcuts and data paths', () => {
    expect(shortcutLabel('K')).toBe('Ctrl+K');
    expect(dataFileLabel('data.json')).toBe('%APPDATA%\\Control\\data.json');
  });

  it('reveals the same native vault path that the main process authorized', () => {
    const config = { ...INITIAL_SETTINGS.obsidian!, vaultPath: 'D:\\Study Vault\\' };
    expect(resolveTasksFolder(config)).toBe('D:\\Study Vault\\Control\\Tasks');
    expect(resolveTasksFolder({ ...config, vaultPath: 'D:\\Notes\\Tasks' })).toBe('D:\\Notes\\Tasks');
    expect(resolveTasksFolder({ ...config, vaultPath: '/Users/example/Vault' })).toBe('/Users/example/Vault/Control/Tasks');
  });

  it('shows startup registration only for installed copies', () => {
    const installed = renderSettings(false);
    expect(installed).toContain('Launch at Windows login');
    expect(installed).toContain('Windows asks for administrator approval');
    const portable = renderSettings(true);
    expect(portable).toContain('Portable edition');
    expect(portable).not.toContain('Launch at Windows login');
  });

  it('keeps app allowlists available without offering Safari enforcement', () => {
    const html = renderToStaticMarkup(createElement(ModePage, {
      mode: { ...INITIAL_MODES[0], websiteRestrictionMode: 'allowlist' },
      folders: [], installed: [], inUse: false, chosen: false,
      onEdit: vi.fn(), onUse: vi.fn(), onCopy: vi.fn(), onMenu: vi.fn(), onBack: vi.fn(),
    }));
    expect(html).not.toContain('Safari');
    expect(html.match(/>Allow only these</g)).toHaveLength(1);
  });
});
