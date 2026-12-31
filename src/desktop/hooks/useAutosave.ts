import { useEffect, useEffectEvent, useRef, useState } from 'react';

/** Typing is saved once it rests this long, and always when the field is left. */
const REST_MS = 450;
/** Somebody who never stops typing is saved this often. */
const LONGEST_MS = 2000;

/** Text that saves itself. Shows what is saved unless something is being typed. */
export function useAutosave(saved: string, save: (text: string) => void) {
  const [draft, setDraft] = useState<string | null>(null);
  const since = useRef(0);
  const flush = useEffectEvent(() => {
    since.current = 0;
    if (draft === null) return;
    if (draft !== saved) save(draft);
    setDraft(null);
  });
  useEffect(() => {
    if (draft === null) return;
    since.current ||= performance.now();
    const rest = Math.min(REST_MS, Math.max(0, since.current + LONGEST_MS - performance.now()));
    const timer = window.setTimeout(() => flush(), rest);
    return () => window.clearTimeout(timer);
  }, [draft]);
  useEffect(() => {
    const onLeave = () => flush();
    window.addEventListener('beforeunload', onLeave);
    return () => {
      window.removeEventListener('beforeunload', onLeave);
      flush();
    };
  }, []);
  return { value: draft ?? saved, onChange: setDraft, onBlur: () => flush(), drop: () => setDraft(null) };
}
