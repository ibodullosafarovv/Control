import { tr } from '../language';
import { useSyncExternalStore } from 'react';
import type { AffectedRecord, SaveProblem, StoreHealth } from '../types/storeHealth';

/** Whether the latest changes are safely saved, for the message that stays on screen until they are. */
interface Snapshot {
  problem?: SaveProblem;
  health: StoreHealth | null;
}

let snapshot: Snapshot = { health: null };
let connected = false;
const listeners = new Set<() => void>();

function update(next: Partial<Snapshot>): void {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

/** Called with the answer to every save; `undefined` clears the message. */
export function reportSave(problem: SaveProblem | undefined): void {
  if (JSON.stringify(problem) !== JSON.stringify(snapshot.problem)) update({ problem });
}

export async function refreshStoreHealth(): Promise<void> {
  const health = await window.controlAPI?.storeHealth?.().catch(() => null);
  if (health) update({ health, problem: health.problem });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!connected && typeof window !== 'undefined' && window.controlAPI?.onStoreHealth) {
    connected = true;
    window.controlAPI.onStoreHealth(health => update({ health, problem: health.problem }));
    void refreshStoreHealth();
  }
  return () => { listeners.delete(listener); };
}

export const getStoreHealth = (): Snapshot => snapshot;

export function useStoreHealth(): Snapshot {
  return useSyncExternalStore(subscribe, getStoreHealth);
}

/** "the mode “Deep work” and 2 more items" */
export function nameRecords(records: AffectedRecord[] | undefined, count = records?.length ?? 0): string {
  const first = records?.[0];
  if (!first) return count === 1 ? tr("one item") : count ? `${count} items` : tr("some items");
  const name = first.label ? `the ${first.kind} “${first.label}”` : `one ${first.kind}`;
  if (count <= 1) return name;
  return `${name} and ${count - 1} more ${count === 2 ? 'item' : 'items'}`;
}

export function saveProblemText(problem: SaveProblem): { title: string; detail: string } {
  if (problem.reason === 'invalid') {
    return {
      title: tr("Some of your changes aren’t saved."),
      detail: `Control couldn’t save ${nameRecords(problem.records)}. Everything else is saved.`,
    };
  }
  const detail = {
    full: tr("Your disk is full. Free up some space, then try again."),
    denied: tr("Control isn’t allowed to write to its data folder. Check the folder’s permissions, then try again."),
    size: tr("Your data is larger than Control can save. Save a copy, then delete some old items."),
    disk: tr("Control couldn’t write to its data folder. It will keep trying."),
    blocked: tr("Control isn’t saving right now. Save a copy, then reopen Control."),
  }[problem.reason];
  return { title: tr("Your latest changes aren’t saved."), detail };
}
