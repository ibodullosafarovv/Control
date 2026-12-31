import { tr } from '../language';
import React, { useEffect, useRef, useState } from 'react';
import { THEMES } from '../styles/themes';
import { shortcutLabel } from '../services/platform';
import { normalizeThemeId } from '../services/themeId';
import type { Note } from '../types';

type QuickCaptureProps = {
  theme?: string;
  onSave?: (content: string) => Promise<{ success: boolean; note?: Note; error?: string } | undefined>;
  onDismiss?: () => void;
};

const saveQuickNote = async (content: string) => window.controlAPI?.saveQuickNote(content);
const closeCapture = () => window.close();

/**
 * Standalone quick-capture window (opened with ?capture=1 from the global
 * shortcut or the menu-bar item). Deliberately tiny and dependency-free:
 * type, save, done. Attribution to the active task/mode happens in the
 * main process at save time. Themed via ?theme=<id> from the main window.
 */
export const QuickCapture: React.FC<QuickCaptureProps> = ({
  theme, onSave = saveQuickNote, onDismiss = closeCapture,
}) => {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const themeId = normalizeThemeId(theme ?? new URLSearchParams(window.location.search).get('theme'));
  const t = THEMES[themeId];

  useEffect(() => {
    areaRef.current?.focus();
  }, []);

  const save = async () => {
    const content = text.trim();
    if (!content || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await onSave(content);
      if (res?.success) {
        onDismiss();
        return;
      }
      setError(res?.error || tr("Could not save the note."));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="flex flex-col h-screen p-3 gap-2"
      style={{
        backgroundColor: t.bgPrimary,
        color: t.textPrimary,
        colorScheme: t.isDark ? 'dark' : 'light',
        WebkitAppRegion: 'drag',
      } as React.CSSProperties}
    >
      <div className="flex items-center justify-between">
        <span
          className="font-mono text-[10px] font-bold tracking-[0.18em] uppercase"
          style={{ color: t.textMuted }}
        >
          {tr("Quick Note")}
        </span>
        <span className="font-mono text-[10px]" style={{ color: t.textMuted }}>
          {tr("Esc to dismiss")}
        </span>
      </div>
      <textarea
        ref={areaRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onDismiss();
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') void save();
        }}
        placeholder={tr("Capture it before it evaporates…")}
        className="flex-1 resize-none ui-radius-control p-3 text-sm outline-none"
        style={{
          backgroundColor: t.bgSecondary,
          border: `1px solid ${t.border}`,
          color: t.textPrimary,
          WebkitAppRegion: 'no-drag',
        } as React.CSSProperties}
      />
      {error && (
        <span className="text-[11px] font-semibold" style={{ color: t.danger }}>
          {error}
        </span>
      )}
      <div className="flex items-center gap-2" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        <span className="font-mono text-[10px] flex-1" style={{ color: t.textMuted }}>
          {tr("Saves to your current task & mode")}
        </span>
        <button
          onClick={() => void save()}
          disabled={!text.trim() || saving}
          className="px-4 py-1.5 ui-radius-control text-xs font-bold cursor-pointer disabled:opacity-40 control-filled-button"
          style={{ backgroundColor: t.accent, color: t.accentText }}
        >
          {saving ? tr("Saving…") : `Save ${shortcutLabel('↵')}`}
        </button>
      </div>
    </div>
  );
};
