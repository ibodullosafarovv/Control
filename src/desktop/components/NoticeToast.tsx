import { tr } from '../language';
import { useEffect } from 'react';
import { X } from 'lucide-react';
import type { ThemeColors } from '../styles/themes';

export interface Notice {
  id: number;
  message: string;
  onUndo?: () => void;
  /** Something the person needs to do. Stays until it is used or dismissed. */
  action?: { label: string; run: () => void };
}

const VISIBLE_MS = 10_000;

/** One short message at a time, with Undo when the action can be taken back. */
export function NoticeToast({ notice, theme, onClose }: { notice: Notice; theme: ThemeColors; onClose: () => void }) {
  useEffect(() => {
    if (notice.action) return;
    const timer = window.setTimeout(onClose, VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [notice.id, notice.action, onClose]);

  return (
    <div role="status" className="fixed bottom-[calc(24px+var(--timer-bar-room,0px))] left-1/2 z-[70] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 ui-radius-panel border px-4 py-3 text-sm font-semibold shadow-xl"
      style={{ backgroundColor: theme.bgSecondary, borderColor: theme.border, color: theme.textPrimary }}>
      <span className={notice.action ? 'min-w-0' : 'min-w-0 truncate'}>{notice.message}</span>
      {notice.action && (
        <button type="button" className="control-quiet-button shrink-0" onClick={() => { onClose(); notice.action?.run(); }}>{notice.action.label}</button>
      )}
      {notice.onUndo && (
        <button type="button" className="control-quiet-button shrink-0" onClick={() => { notice.onUndo?.(); onClose(); }}>{tr("Undo")}</button>
      )}
      <button type="button" className="shrink-0 cursor-pointer p-1 ui-radius-control" aria-label={tr("Dismiss")} onClick={onClose}><X size={14} aria-hidden="true" /></button>
    </div>
  );
}
