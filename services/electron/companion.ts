import { id, isRecord, stringOf } from './validation';
import { dataPath } from './platform';

/**
 * External Companion commands.
 *
 * Relay (or another trusted companion) sends these through the `control://`
 * URL scheme. The main process queues the command in a small request file and
 * the renderer applies it to the authoritative in-memory store. Control never
 * accepts direct writes to data.json.
 */
export type CompanionCommandAction = 'note.upsert' | 'note.delete';

export interface CompanionCommand {
  version: 1;
  id: string;
  createdAt: string;
  action: CompanionCommandAction;
  note?: {
    id?: string;
    content?: string;
    folderId?: string;
  };
}

export const COMPANION_REQUEST_FILE = dataPath('companion-request.json');

const MAX_NOTE_LENGTH = 20_000;
const MAX_ID_LENGTH = 160;
const MAX_FOLDER_ID_LENGTH = 160;
const VALID_ACTIONS = new Set<CompanionCommandAction>(['note.upsert', 'note.delete']);

/**
 * Parse `control://companion?action=note.upsert&id=...&content=...`.
 * Returns null for malformed or unsupported commands.
 */
export function parseCompanionUrl(raw: string): CompanionCommand | null {
  const url = parseControlLink(raw);
  if (!url || url.hostname !== 'companion') return null;
  const commandAction = (url.searchParams.get('action') || '').trim() as CompanionCommandAction;
  if (!VALID_ACTIONS.has(commandAction)) return null;

  const rawId = (url.searchParams.get('id') || '').trim();
  if (rawId && (!id(rawId) || rawId.length > MAX_ID_LENGTH)) return null;
  const noteId = rawId || undefined;
  if (commandAction === 'note.delete' && !noteId) return null;

  const rawContent = url.searchParams.get('content');
  if (commandAction === 'note.upsert') {
    if (rawContent === null) return null;
    if (rawContent.length > MAX_NOTE_LENGTH) return null;
    if (!rawContent.trim()) return null;
  }

  const hasFolder = url.searchParams.has('folder');
  const rawFolder = (url.searchParams.get('folder') || '').trim();
  if (rawFolder && (!id(rawFolder) || rawFolder.length > MAX_FOLDER_ID_LENGTH)) return null;
  const folderId = hasFolder ? rawFolder : undefined;

  const command: CompanionCommand = {
    version: 1,
    id: `relay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    action: commandAction,
    note: {
      ...(noteId ? { id: noteId } : {}),
      ...(rawContent !== null ? { content: rawContent } : {}),
      ...(hasFolder && folderId !== undefined ? { folderId } : {}),
    },
  };
  return isValidCompanionCommand(command) ? command : null;
}

export function isValidCompanionCommand(value: unknown): value is CompanionCommand {
  if (!isRecord(value) || value.version !== 1 || !id(value.id) || value.id.length > 160 ||
      typeof value.createdAt !== 'string' || value.createdAt.length > 40 || !Number.isFinite(Date.parse(value.createdAt)) ||
      !isRecord(value.note)) return false;
  const note = value.note;
  if (Object.keys(value).some(k => !['id','createdAt','action','version','note'].includes(k)) ||
      Object.keys(note).some(k => !['id','content','folderId'].includes(k))) return false;
  if (note.id !== undefined && (!id(note.id) || note.id.length > MAX_ID_LENGTH)) return false;
  if (note.folderId !== undefined && note.folderId !== '' && (!id(note.folderId) || note.folderId.length > MAX_FOLDER_ID_LENGTH)) return false;
  if (note.content !== undefined && !stringOf(MAX_NOTE_LENGTH)(note.content)) return false;
  if (value.action === 'note.delete') return id(note.id) && note.content === undefined;
  return value.action === 'note.upsert' && typeof note.content === 'string' && !!note.content.trim();
}

export function parseControlLink(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > 250_000 || !/^control:\/\//i.test(raw) || /[\x00-\x20\x7f\\]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.port || url.hash || (url.pathname && url.pathname !== '/')) return null;
    const allowed = url.hostname === 'companion' ? ['action', 'id', 'folder', 'content'] :
      ['focus', 'control'].includes(url.hostname) ? ['mode', 'task'] : [];
    const seen = new Set<string>();
    for (const [key, value] of url.searchParams) {
      // URLSearchParams decodes percent escapes. Protocol fields that become
      // identifiers/titles must stay single-line even when the raw URL did
      // not contain a literal control character. Companion note bodies are
      // the sole multiline field; their dedicated validator still rejects
      // NUL and enforces the 20 kB cap.
      const hasForbiddenControl = key === 'content'
        ? value.includes('\0')
        : /[\x00-\x1f\x7f]/.test(value);
      if (!allowed.includes(key) || seen.has(key) || hasForbiddenControl) return null;
      seen.add(key);
    }
    return allowed.length ? url : null;
  } catch { return null; }
}
