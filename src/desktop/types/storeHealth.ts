/** How reading the saved workspace went. Only `fresh` may create an empty one. */
export type LoadOutcome = 'fresh' | 'ok' | 'repaired' | 'restored' | 'failed';
export type LoadFailure = 'damaged' | 'unreadable' | 'newer' | 'missing';

/** A record named in a message. `label` is left out for items that came from Google. */
export interface AffectedRecord {
  kind: string;
  label?: string;
}

/** Why the latest changes are not all on disk. */
export interface SaveProblem {
  reason: 'invalid' | 'full' | 'denied' | 'disk' | 'size' | 'blocked';
  records?: AffectedRecord[];
}

/** Written when data was recovered; sync waits until the person confirms. */
export interface RecoveryNotice {
  at: string;
  reason: 'repaired' | 'restored' | 'empty';
  /** Damaged items left out of the workspace. */
  count: number;
  records: AffectedRecord[];
  /** When the restored copy was saved. */
  from?: string;
}

export interface StoreHealth {
  outcome: LoadOutcome;
  failure?: LoadFailure;
  recovery?: RecoveryNotice;
  /** The workspace is empty, but a file set aside by an older version has data. */
  earlierFile: boolean;
  problem?: SaveProblem;
}

export interface StoreCopy {
  id: string;
  kind: 'automatic' | 'previous' | 'before-update' | 'before-restore' | 'set-aside' | 'current';
  savedAt: string;
  tasks: number;
  sessions: number;
  plannerItems: number;
  notes: number;
  modes: number;
  /** Damaged items this copy would leave out. */
  damaged: number;
}

export interface SaveReply {
  status: 'written' | 'queued' | 'failed';
  problem?: SaveProblem;
}
