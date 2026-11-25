import { useCallback, useEffect, useState } from 'react';
import type { AutoExecOccurrence, AutoExecStatus } from '../types';
import { stripDateSuffix } from '../services/taskTitles';

function execStateLabel(o: AutoExecOccurrence): string {
  switch (o.state) {
    case 'pending': return 'Scheduled';
    case 'notified': return 'Reminder sent';
    case 'starting': return 'Starting…';
    case 'running': return 'In session';
    case 'completed': return 'Done';
    case 'failed': return o.error || 'Failed';
    case 'skipped': {
      const reasons: Record<string, string> = {
        missed: 'missed the window',
        'multiple-missed': 'several due at once',
        'session-active': 'another session was running',
        'event-deleted': 'event removed',
        'event-completed': 'already completed',
        'mode-missing': 'mode missing',
        declined: 'declined',
        'session-differs': 'session changed',
      };
      return `Skipped (${reasons[o.skipReason || ''] || o.skipReason || 'no longer due'})`;
    }
  }
}

export function PlannerExecutionStatus() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<AutoExecStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await window.controlAPI?.autoExecGetStatus();
      setStatus(next ?? null);
      setUnavailable(!next);
    } catch {
      setUnavailable(true);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void refresh();
    const timer = window.setInterval(refresh, 15_000);
    return () => window.clearInterval(timer);
  }, [open, refresh]);

  return (
    <details className="shrink-0 px-4 py-2" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-xs font-semibold">Today’s automatic sessions</summary>
      <div className="mt-2 max-h-40 overflow-y-auto space-y-2 liquid-glass-card border ui-radius-panel p-3">
        <button type="button" onClick={refresh} className="control-quiet-button">Refresh status</button>
        {unavailable ? (
          <p className="text-xs">Session status is unavailable.</p>
        ) : !status && (
          <p className="text-xs">Loading session status…</p>
        )}
        {status?.occurrences.length === 0 && (
          <p className="text-[11px]">
            No eligible sessions today. Sessions need a start time, a valid mode, and an
            enabled timer to be picked up.
          </p>
        )}
        {status?.occurrences.map((o) => (
          <div key={o.key} className="flex items-center justify-between gap-2 flex-wrap text-xs">
            <div className="flex items-center space-x-2 min-w-0">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  o.state === 'running' || o.state === 'starting'
                    ? 'animate-pulse bg-emerald-400'
                    : o.state === 'completed'
                      ? 'bg-slate-400'
                      : o.state === 'failed'
                        ? 'bg-rose-400'
                        : o.state === 'skipped'
                          ? 'bg-amber-400'
                          : o.state === 'notified'
                            ? 'bg-violet-400'
                            : 'bg-sky-400'
                }`}
              />
              <span className="font-mono font-bold shrink-0">
                {o.startTime}
              </span>
              <span className="font-semibold truncate">
                {stripDateSuffix(o.title)}
              </span>
            </div>
            <span className="opacity-80">
              {execStateLabel(o)}
              {(o.state === 'running' || o.state === 'starting' || o.state === 'completed') &&
                o.blockingEnforced === false && (
                  <span className="text-amber-500" title={o.blockingError || 'This mode enforces no blocklists'}>
                    {' '}· {o.blockingError ? 'blocking failed' : 'no blocking'}
                  </span>
                )}
            </span>
          </div>
        ))}
      </div>
    </details>
  );
}
