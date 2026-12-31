import { language, tr } from '../language';
import { useEffect, useState } from 'react';
import type { StoreCopy } from '../types/storeHealth';
import { formatDayTime } from '../services/formatDate';

const KIND: Record<StoreCopy['kind'], string> = {
  get automatic() { return tr("Automatic copy"); },
  get previous() { return tr("When Control last opened"); },
  get 'before-update'() { return tr("Before an update"); },
  get 'before-restore'() { return tr("Before a restore"); },
  get 'set-aside'() { return tr("Set aside by Control"); },
  get current() { return tr("What can be read from the current file"); },
};

function contents(copy: StoreCopy): string {
  if (language === 'ru') return `Задачи: ${copy.tasks}, план: ${copy.plannerItems}, сеансы: ${copy.sessions}, заметки: ${copy.notes}${copy.damaged ? ', пропущено повреждённых записей: ' + copy.damaged : ''}`;
  const parts: Array<[number, string, string]> = [
    [copy.tasks, 'task', 'tasks'], [copy.plannerItems, tr("Planner item"), tr("Planner items")],
    [copy.sessions, 'session', 'sessions'], [copy.notes, 'note', 'notes'],
  ];
  const text = parts.filter(([count]) => count > 0).map(([count, one, many]) => `${count} ${count === 1 ? one : many}`).join(', ');
  return copy.damaged ? `${text}. ${copy.damaged} damaged ${copy.damaged === 1 ? 'item' : 'items'} left out` : text;
}

/** The copies Control can go back to, newest first. */
export function StoreCopies({ onRestored, disabled = false }: { onRestored: () => void; disabled?: boolean }) {
  const [copies, setCopies] = useState<StoreCopy[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    window.controlAPI?.storeCopies?.()
      .then(found => { if (!cancelled) setCopies(found); })
      .catch(() => { if (!cancelled) setCopies([]); });
    return () => { cancelled = true; };
  }, []);

  const restore = async (copy: StoreCopy) => {
    const saved = formatDayTime(new Date(copy.savedAt).getTime());
    if (!confirm(language === 'ru' ? `Восстановить копию от ${saved}?\n\n${contents(copy)}.\n\nТекущие файлы сохранятся отдельно.` : `Go back to the copy from ${saved}?\n\nIt has ${contents(copy)}.\n\nYour current files are kept as another copy.`)) return;
    setBusy(true);
    setError('');
    try {
      const result = await window.controlAPI!.restoreCopy!(copy.id);
      if (result.success) onRestored();
      else setError(result.error);
    } catch {
      setError(tr("Control could not open this copy. Your files were not changed."));
    } finally {
      setBusy(false);
    }
  };

  if (!copies) return <p role="status">{tr("Looking for copies…")}</p>;
  if (!copies.length) return <p>{tr("No copies yet.")}</p>;
  return (
    <>
      {error && <p role="alert" className="store-copies-error">{error}</p>}
      <ul className="store-copies">
        {copies.map(copy => (
          <li key={copy.id}>
            <span>
              <strong>{formatDayTime(new Date(copy.savedAt).getTime())}</strong>
              <small>{KIND[copy.kind]}: {contents(copy)}</small>
            </span>
            <button type="button" className="control-quiet-button" disabled={busy || disabled} onClick={() => void restore(copy)}
              aria-label={`Restore the copy from ${formatDayTime(new Date(copy.savedAt).getTime())}`}>{tr("Restore")}</button>
          </li>
        ))}
      </ul>
    </>
  );
}
