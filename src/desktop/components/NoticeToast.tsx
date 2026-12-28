import { useEffect } from 'react';
import { X } from 'lucide-react';
import type { ThemeColors } from '../styles/themes';

export interface Notice {
  id: number;
  message: string;
  onUndo?: () => void;
}

const VISIBLE_MS = 10_000;

/** One short message at a time, with Undo when the action can be taken back. */
export function NoticeToast({ notice, theme, onClose }: { notice: Notice; theme: ThemeColors; onClose: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onClose, VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [notice.id, onClose]);

  return (
    <div role="status" className="fixed bottom-6 left-1/2 z-[70] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 ui-radius-panel border px-4 py-3 text-sm font-semibold shadow-xl"
      style={{ backgroundColor: theme.bgSecondary, borderColor: theme.border, color: theme.textPrimary }}>
      <span className="min-w-0 truncate">{notice.message}</span>
      {notice.onUndo && (
        <button type="button" className="control-quiet-button shrink-0" onClick={() => { notice.onUndo?.(); onClose(); }}>Undo</button>
      )}
      <button type="button" className="shrink-0 cursor-pointer p-1" aria-label="Dismiss" onClick={onClose}><X size={14} aria-hidden="true" /></button>
    </div>
  );
}
