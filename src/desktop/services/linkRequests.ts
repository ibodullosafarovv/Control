import { tr } from '../language';
import type { CompanionCommand, Note } from '../types';

/** A link is an answer to something just clicked. Older ones are never acted on. */
const MAX_AGE_MS = 2 * 60_000;

export function isRecentRequest(createdAt: string, now = Date.now()): boolean {
  const age = now - Date.parse(createdAt);
  return age <= MAX_AGE_MS && age >= -MAX_AGE_MS;
}

const quote = (text: string, limit: number) => {
  const clean = text.replace(/\s+/g, ' ').trim();
  return `“${clean.length > limit ? `${clean.slice(0, limit)}…` : clean}”`;
};

export function sessionLinkQuestion(modeName: string, task: string): string {
  return [
    tr("A link or another app wants to start a focus session."),
    '',
    `Mode: ${modeName}`,
    ...(task.trim() ? [`New task: ${quote(task, 200)}`] : []),
    '',
    tr("Start it?"),
  ].join('\n');
}

/** Undefined when there is nothing to change. */
export function noteLinkQuestion(command: CompanionCommand, notes: readonly Note[]): string | undefined {
  const existing = command.note?.id ? notes.find(note => note.id === command.note!.id) : undefined;
  if (command.action === 'note.delete') {
    return existing && `A link or another app wants to delete this note:\n\n${quote(existing.content, 200)}\n\nDelete it?`;
  }
  const content = quote(command.note?.content ?? '', 200);
  return existing
    ? `A link or another app wants to replace this note:\n\n${quote(existing.content, 200)}\n\nwith:\n\n${content}\n\nReplace it?`
    : `A link or another app wants to add a note:\n\n${content}\n\nAdd it?`;
}
