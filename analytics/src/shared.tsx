import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, LoaderCircle, X } from 'lucide-react';

export function useQuery<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [result, setResult] = useState<{ data: T } | { error: string }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ error: errorMessage(error) });
    });
    return () => controller.abort();
  }, [load, attempt]);
  return {
    data: result && 'data' in result ? result.data : undefined,
    error: result && 'error' in result ? result.error : '',
    retry: () => {
      setResult(undefined);
      setAttempt(count => count + 1);
    },
  };
}

export const errorMessage = (error: unknown) =>
  error instanceof TypeError ? 'Could not reach the analytics backend. Check that it is running.'
    : error instanceof Error ? error.message : 'Something went wrong.';

export function QueryStatus({ error, retry }: { error: string; retry: () => void }) {
  return <div className="glass panel query-status" role={error ? 'alert' : 'status'}>
    {error ? <><AlertTriangle size={19} /> <span>{error}</span><button className="button" onClick={retry}>Retry</button></>
      : <><LoaderCircle className="spinner" size={19} /> Loading analytics…</>}
  </div>;
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="modal" aria-label={title} onCancel={event => {
    event.preventDefault();
    onClose();
  }}>
    <div className="panel-head"><h2>{title}</h2>
      <button className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={19} /></button>
    </div>
    {children}
  </dialog>;
}
