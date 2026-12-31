import { tr } from '../language';
import { useEffect, useId, useRef, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import type { ModeFolder, StudyMode, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { isValidDomain, normalizeBlockDomain } from '../services/domains';
import { modeProblem } from '../services/limits';
import { appendBlockRules } from '../services/appSearch';
import { IS_WINDOWS } from '../services/platform';
import { AppSearchInput } from './AppSearchInput';
import { BrandIcon } from './BrandIcon';

interface ModeEditorProps {
  mode: StudyMode;
  folders?: ModeFolder[];
  theme: ThemeId;
  onClose: () => void;
  onSave: (mode: StudyMode) => void;
}

export function ModeEditor({ mode, folders, theme, onClose, onSave }: ModeEditorProps) {
  const currentTheme = THEMES[theme];
  const isDark = currentTheme.isDark;
  const [editingMode, setEditingMode] = useState<StudyMode>(() =>
    IS_WINDOWS && mode.websiteRestrictionMode === 'allowlist'
      ? { ...mode, websiteRestrictionMode: 'blocklist' }
      : mode
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const usesBlocklists = editingMode.websiteRestrictionMode !== 'allowlist' &&
    editingMode.appRestrictionMode !== 'allowlist';

  const problem = modeProblem(editingMode);

  const handleAddAllowedDomain = (domain: string) => {
    const d = normalizeBlockDomain(domain);
    if (d && !(editingMode.allowlist || []).includes(d)) {
      setEditingMode({ ...editingMode, allowlist: [...(editingMode.allowlist || []), d] });
    }
  };

  const handleAddAllowedApp = (app: string, appPath?: string) => {
    const a = appPath?.startsWith('/') ? appPath : app.trim().replace(/\.(app|exe)$/i, '');
    if (a && !(editingMode.allowedApps || []).includes(a)) {
      setEditingMode({ ...editingMode, allowedApps: [...(editingMode.allowedApps || []), a] });
    }
  };

  return (
    <dialog ref={dialog} className="mode-editor-dialog" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div
        className="mode-editor-panel p-7 space-y-6"
        style={{
          backgroundColor: currentTheme.bgCard,
          borderColor: currentTheme.border,
        }}
      >
        <div
          className="flex items-center justify-between pb-4 border-b"
          style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
        >
          <h2
            id={titleId}
            className="text-xl font-bold tracking-tight"
            style={{ color: currentTheme.textPrimary }}
          >
            {`Configure Mode: ${mode.name}`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr("Close editor")}
            className="p-1.5 cursor-pointer ui-radius-control"
            style={{ color: currentTheme.textSecondary }}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-4">
          <div>
            <label
              className="block text-xs font-mono mb-1.5"
              style={{ color: currentTheme.textSecondary }}
            >
              {tr("Mode Name")}
            </label>
            <input
              type="text"
              aria-label={tr("Mode name")}
              value={editingMode.name}
              onChange={(e) => setEditingMode({ ...editingMode, name: e.target.value })}
              className="w-full px-4 py-2.5 ui-radius-control liquid-glass-input text-sm outline-none"
              style={{ color: currentTheme.textPrimary }}
            />
          </div>

          <div>
            <label htmlFor="mode-color" className="block text-xs font-mono mb-1.5" style={{ color: currentTheme.textSecondary }}>
              {tr("Mode Color")}
            </label>
            <input
              id="mode-color"
              type="color"
              value={/^#[0-9a-f]{6}$/i.test(editingMode.color || '') ? editingMode.color : '#38bdf8'}
              onChange={(e) => setEditingMode({ ...editingMode, color: e.target.value })}
              className="h-10 w-16 cursor-pointer ui-radius-control overflow-hidden border"
              style={{ borderColor: currentTheme.border, backgroundColor: currentTheme.bgCard }}
            />
          </div>

          {folders && <div>
            <label
              className="block text-xs font-mono mb-1.5"
              style={{ color: currentTheme.textSecondary }}
            >
              {tr("Folder")}
            </label>
            <select
              aria-label={tr("Folder")}
              value={editingMode.folderId || ''}
              onChange={(e) =>
                setEditingMode({ ...editingMode, folderId: e.target.value || undefined })
              }
              className="w-full px-4 py-2.5 ui-radius-control liquid-glass-input text-sm outline-none cursor-pointer"
              style={{ color: currentTheme.textPrimary }}
            >
              <option value="">{tr("Ungrouped")}</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>}

          {/* Unified Blocklist & Blocked Apps Editor */}
          <div
            className="space-y-2 pt-2 border-t"
            style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <label className="block text-xs font-mono" style={{ color: currentTheme.textSecondary }}>
                  {editingMode.websiteRestrictionMode === 'allowlist' || editingMode.appRestrictionMode === 'allowlist'
                    ? tr("Allowlist rules")
                    : tr("Blocklist rules")}
                </label>
                <p className="text-[11px] mt-1" style={{ color: currentTheme.textMuted }}>
                  {IS_WINDOWS
                    ? tr("Windows can block specific websites. For apps, choose which to block or which to allow.")
                    : tr("Choose separately for websites and apps. An allowlist blocks everything in that category except the items below.")}
                </p>
              </div>
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" style={{ color: currentTheme.accent }} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {([
                ['websiteRestrictionMode', tr("Websites")],
                ['appRestrictionMode', tr("Apps")],
              ] as const).map(([field, label]) => (
                <label key={field} className="flex items-center justify-between gap-2 ui-radius-control liquid-glass border px-3 py-2 text-xs" style={{ color: currentTheme.textPrimary }}>
                  <span>{label}</span>
                  <select
                    disabled={IS_WINDOWS && field === 'websiteRestrictionMode'}
                    value={editingMode[field] || 'blocklist'}
                    onChange={(e) => setEditingMode({ ...editingMode, [field]: e.target.value as 'blocklist' | 'allowlist' })}
                    className="bg-transparent outline-none text-xs font-semibold cursor-pointer"
                    style={{ color: currentTheme.textPrimary }}
                  >
                    <option value="blocklist">{tr("Block selected")}</option>
                    {(!IS_WINDOWS || field === 'appRestrictionMode') && <option value="allowlist">{tr("Allow only selected")}</option>}
                  </select>
                </label>
              ))}
            </div>

            <AppSearchInput
              theme={theme}
              placeholder={tr("Search apps & websites — e.g. Discord")}
              existingRules={usesBlocklists ? editingMode : undefined}
              onSelectRules={usesBlocklists
                ? (rules) => setEditingMode(current => ({ ...current, ...appendBlockRules(current, rules) }))
                : undefined}
              onSelectApp={editingMode.appRestrictionMode === 'allowlist' ? handleAddAllowedApp : (name, path) => {
                setEditingMode(current => ({
                  ...current,
                  ...appendBlockRules(current, { apps: [{ name, path: path || name }], domains: [] }),
                }));
              }}
              onSelectDomain={editingMode.websiteRestrictionMode === 'allowlist' ? handleAddAllowedDomain : (domain) => {
                setEditingMode(current => ({
                  ...current,
                  ...appendBlockRules(current, { apps: [], domains: [domain] }),
                }));
              }}
            />
            {/* B-15: a mistyped domain looks blocked but matches nothing
            (e.g. chatgpt.com.com vs chatgpt.com). Flag rather than guess. */}
            {((editingMode.websiteRestrictionMode === 'allowlist' ? editingMode.allowlist : editingMode.blocklist) || []).filter((d) => !isValidDomain(d)).length > 0 && (
              <p className="text-[11px] font-medium text-amber-500">
                {tr("These don't look like domains and will never match anything:")}{' '}
                {((editingMode.websiteRestrictionMode === 'allowlist' ? editingMode.allowlist : editingMode.blocklist) || []).filter((d) => !isValidDomain(d)).join(', ')}. Remove or correct them.
              </p>
            )}
            <p className="text-[11px]" style={{ color: currentTheme.textMuted }}>
              {IS_WINDOWS
                ? tr("Allow only selected closes other detected desktop apps. Save your work first. Control and Windows system processes stay available.")
                : tr("Apps are app bundles (e.g. Control, Yandex Music). In allow-only mode, Control stays available automatically so you can always end a session.")}
            </p>
            {!IS_WINDOWS && editingMode.websiteRestrictionMode === 'allowlist' && (
              <p className="text-[11px] font-medium text-amber-500">
                {(editingMode.allowlist || []).length === 0
                  ? tr("Add at least one website. Until then, this rule blocks nothing.")
                  : tr("Selected websites open in Safari only. Control closes Safari when a tab shows another website, and closes other browsers. Save your work first.")}
              </p>
            )}
            {!IS_WINDOWS && editingMode.websiteRestrictionMode === 'allowlist' && editingMode.appRestrictionMode === 'allowlist' &&
              !(editingMode.allowedApps || []).some((app) => app.toLowerCase() === 'safari' || app.endsWith('/Safari.app')) && (
                <p className="text-[11px] font-medium text-amber-500">
                  {tr("Safari is not allowed. The website allowlist only checks Safari, so add Safari if you want to use the selected websites.")}
                </p>
              )}

            {(editingMode.websiteRestrictionMode === 'allowlist' ? (editingMode.allowlist || []).length : editingMode.blocklist.length) > 0 || (editingMode.appRestrictionMode === 'allowlist' ? (editingMode.allowedApps || []).length : (editingMode.blockedApps || []).length) > 0 ? (
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pt-1">
                {(editingMode.appRestrictionMode === 'allowlist' ? (editingMode.allowedApps || []) : (editingMode.blockedApps || [])).map((app) => (
                  <span
                    key={`app-${app}`}
                    className="px-2.5 py-1 ui-radius-control text-xs font-mono liquid-glass border flex items-center space-x-1.5"
                    style={{ color: currentTheme.textPrimary }}
                  >
                    <BrandIcon name={app.split('/').pop() || app} size={13} fallback="globe" />
                    <span title={app}>{app.split('/').pop()?.replace(/\.app$/i, '') || app}</span>
                    <button
                      type="button"
                      onClick={() => setEditingMode(editingMode.appRestrictionMode === 'allowlist'
                        ? { ...editingMode, allowedApps: (editingMode.allowedApps || []).filter((a) => a !== app) }
                        : { ...editingMode, blockedApps: (editingMode.blockedApps || []).filter((a) => a !== app) })}
                      className="hover:text-rose-500 cursor-pointer control-bare-button"
                      style={{ color: currentTheme.textMuted }}
                    >
                      ×
                    </button>
                  </span>
                ))}
                {(editingMode.websiteRestrictionMode === 'allowlist' ? (editingMode.allowlist || []) : editingMode.blocklist).map((d) => (
                  <span
                    key={`site-${d}`}
                    className="px-2.5 py-1 ui-radius-control text-xs font-mono liquid-glass border flex items-center space-x-1.5"
                    style={{ color: currentTheme.textPrimary }}
                  >
                    <BrandIcon name={d} size={13} fallback="globe" fallbackColor="#10b981" />
                    <span>{d}</span>
                    <button
                      type="button"
                      onClick={() => setEditingMode(editingMode.websiteRestrictionMode === 'allowlist'
                        ? { ...editingMode, allowlist: (editingMode.allowlist || []).filter((item) => item !== d) }
                        : { ...editingMode, blocklist: editingMode.blocklist.filter((item) => item !== d) })}
                      className="hover:text-rose-500 cursor-pointer control-bare-button"
                      style={{ color: currentTheme.textMuted }}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p
                className="text-xs font-mono pt-0.5"
                style={{ color: currentTheme.textMuted }}
              >
                {tr("No rules yet. Add the only apps/sites you want available, or the apps/sites you want blocked.")}
              </p>
            )}
          </div>
        </div>

        {problem && <p role="alert" className="text-xs font-semibold text-amber-500">{problem}</p>}

        {/* Save Actions */}
        <div
          className="flex items-center justify-end space-x-2 pt-4 border-t"
          style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 ui-radius-control text-xs font-semibold cursor-pointer"
            style={{ color: currentTheme.textSecondary }}
          >
            {tr("Cancel")}
          </button>
          <button
            type="button"
            onClick={() => onSave({ ...editingMode, name: editingMode.name.trim() })}
            disabled={!editingMode.name.trim() || !!problem}
            className="task-primary-button"
            style={{
              backgroundColor: currentTheme.accent,
              color: currentTheme.accentText,
            }}
          >
            {tr("Save Changes")}
          </button>
        </div>
      </div>
    </dialog>
  );
}
