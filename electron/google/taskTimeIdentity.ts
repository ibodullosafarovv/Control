import { createHash } from 'node:crypto';

// The proof can be removed on a later REST sync if Control loses its
// connection or exits before cleaning up. It is scoped to the REST identity.
export function taskTimeMarker(accountId: string, remoteId: string): string {
  const hash = createHash('sha256').update(JSON.stringify([accountId, remoteId])).digest('hex');
  return `\n\n[Control time sync: ${hash}]`;
}

export function stripTaskTimeMarker(notes: string, marker: string): string {
  return notes.replace(marker, '');
}
