import { tr } from '../language';
import React, { useState } from 'react';
import { CloudOff } from 'lucide-react';
import { stripDateSuffix } from '../services/taskTitles';
import type { GoogleTaskSyncStatus } from '../types';

/** Tasks whose upload was cut off and that Google still does not list. */
export function UnsentGoogleTasks({ status }: { status?: GoogleTaskSyncStatus }) {
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!status?.enabled || !status.unconfirmed?.length) return null;

  const send = async (id: string) => {
    setSending(id);
    setError(null);
    const result = await window.controlAPI?.googleCalendar?.resendTask(id)
      .catch(() => ({ success: false, error: tr("Could not send the task. Try again.") }));
    setSending(null);
    if (!result?.success) setError(result?.error ?? tr("Could not send the task. Try again."));
  };

  return (
    <div className="ui-radius-panel liquid-glass border p-3 space-y-2 text-xs" role="status">
      {status.unconfirmed.map(task => (
        <div key={task.id} className="flex items-center gap-2">
          <CloudOff size={15} className="shrink-0 text-amber-500" aria-hidden="true" />
          <span className="min-w-0 flex-1 wrap-anywhere">“{stripDateSuffix(task.title) || tr("Untitled task")}{tr("” didn’t reach Google Tasks.")}</span>
          <button type="button" className="control-quiet-button shrink-0" disabled={sending !== null} onClick={() => void send(task.id)}>
            {sending === task.id ? tr("Sending…") : tr("Send again")}
          </button>
        </div>
      ))}
      {error && <p className="text-amber-500">{error}</p>}
    </div>
  );
}
