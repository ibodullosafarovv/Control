import { useCallback, useRef, type RefObject } from 'react';
import type { ControlAppData } from '../types';
import { changed, snapshot, undoChange, type Renames, type Snapshot } from '../services/undo';

interface Step { before: Snapshot; after: Snapshot; key?: string; at: number }

const MAX_STEPS = 100;
/** Typing in one note is one step until it rests this long. */
const TYPING_MS = 3000;

interface UndoOptions {
  dataRef: RefObject<ControlAppData>;
  update: (updater: ControlAppData | ((previous: ControlAppData) => ControlAppData)) => void;
  calendarAccountId?: string;
  onApplied: (step: { before: Snapshot; after: Snapshot }, renames: Renames) => void;
}

/** Keeps what the person did, step by step. Changes from Google, the timer or other apps are not steps. */
export function useUndo({ dataRef, update, calendarAccountId, onApplied }: UndoOptions) {
  const log = useRef<{ past: Step[]; future: Step[]; renames: Renames }>({ past: [], future: [], renames: new Map() });

  /** Save a change made by hand and remember how to take it back. */
  const change = useCallback((updater: ControlAppData | ((previous: ControlAppData) => ControlAppData), key?: string): Step | undefined => {
    const before = snapshot(dataRef.current);
    update(updater);
    const after = snapshot(dataRef.current);
    if (!changed(before, after)) return undefined;
    const { past } = log.current;
    const last = past.at(-1);
    const at = performance.now();
    log.current.future = [];
    // One press can save twice, and typing saves on every key. Each is one step.
    if (last && !changed(last.after, before) && (at - last.at < 30 || (key && key === last.key && at - last.at < TYPING_MS))) {
      last.after = after;
      last.at = at;
      return last;
    }
    const step = { before, after, key, at };
    past.push(step);
    if (past.length > MAX_STEPS) past.shift();
    return step;
  }, [dataRef, update]);

  const run = (from: 'past' | 'future', step: Step): Step | undefined => {
    const before = snapshot(dataRef.current);
    const result = undoChange(dataRef.current, step.before, step.after, { renames: log.current.renames, calendarAccountId });
    log.current[from] = log.current[from].filter(item => item !== step);
    result.renames.forEach((id, old) => log.current.renames.set(old, id));
    if (result.data === dataRef.current) return undefined;
    update(result.data);
    const after = snapshot(dataRef.current);
    const applied = { before, after, at: -Infinity };
    log.current[from === 'past' ? 'future' : 'past'].push(applied);
    onApplied(applied, result.renames);
    return applied;
  };

  /** Steps that no longer change anything are skipped. */
  const latest = (from: 'past' | 'future') => {
    for (let step = log.current[from].at(-1); step; step = log.current[from].at(-1)) {
      const applied = run(from, step);
      if (applied) return applied;
    }
    return undefined;
  };

  return {
    change,
    undo: () => latest('past'),
    redo: () => latest('future'),
    /** Take back one particular step, from its own Undo button. */
    undoStep: (step: Step) => { if (log.current.past.includes(step)) run('past', step); },
    forget: () => { log.current = { past: [], future: [], renames: new Map() }; },
  };
}
