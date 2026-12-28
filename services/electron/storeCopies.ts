import * as fs from 'fs';
import * as path from 'path';
import type { ControlAppData } from '../../src/desktop/types';
import type { StoreCopy } from '../../src/desktop/types/storeHealth';
import { repairStore, type Repaired } from './decodeStore';
import { isEmptyWorkspace } from './googleLocalData';
import { readText } from './safeFiles';
import { isRecord } from './validation';

/** Copies of the workspace: made automatically, before risky steps, or set aside when damaged. */
export const STORE_LIMIT = 64 * 1024 * 1024;
export const PREVIOUS_FILE = 'data.previous.json';
const LEGACY_SET_ASIDE = /^data\.json\.recovery-[0-9a-f-]{36}$/;
const COPY = /^(auto|before-update|before-restore|set-aside)-[\w.-]+(?<!\.google)\.json$/;
const KINDS: Record<string, StoreCopy['kind']> = {
  auto: 'automatic', 'before-update': 'before-update', 'before-restore': 'before-restore', 'set-aside': 'set-aside',
};

export const backupDir = (dir: string) => path.join(dir, 'backups');
export const googleCopyOf = (file: string) => file.replace(/\.json$/, '.google.json');
export const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

function names(dir: string): string[] {
  try { return fs.readdirSync(dir); } catch { return []; }
}

interface Found { id: string; file: string; kind: StoreCopy['kind'] }

export function findCopies(dir: string): Found[] {
  const found: Found[] = names(backupDir(dir)).flatMap(name => {
    const kind = COPY.exec(name)?.[1];
    return kind ? [{ id: name, file: path.join(backupDir(dir), name), kind: KINDS[kind] }] : [];
  });
  for (const name of names(dir)) {
    if (name === PREVIOUS_FILE) found.push({ id: name, file: path.join(dir, name), kind: 'previous' });
    else if (name === 'data.json') found.push({ id: name, file: path.join(dir, name), kind: 'current' });
    else if (LEGACY_SET_ASIDE.test(name)) found.push({ id: name, file: path.join(dir, name), kind: 'set-aside' });
  }
  return found;
}

export interface OpenedCopy extends Repaired { id: string; kind: StoreCopy['kind']; savedAt: string; file: string }

function openCopy(found: Found): OpenedCopy | null {
  try {
    const raw: unknown = JSON.parse(readText(found.file, STORE_LIMIT));
    if (!isRecord(raw)) return null;
    const { googleDataSlot: _slot, formatVersion: _format, ...workspace } = raw;
    void _slot; void _format;
    const repaired = repairStore(workspace);
    return repaired && { ...repaired, ...found, savedAt: fs.statSync(found.file).mtime.toISOString() };
  } catch { return null; }
}

/** Only an id from the list opens a file, so a request can never name another path. */
export function readCopy(dir: string, id: string): OpenedCopy | null {
  const found = findCopies(dir).find(copy => copy.id === id);
  return found ? openCopy(found) : null;
}

export function listCopies(dir: string, includeCurrent: boolean): StoreCopy[] {
  return findCopies(dir)
    .filter(found => includeCurrent || found.kind !== 'current')
    .flatMap(found => openCopy(found) ?? [])
    .filter(copy => !isEmptyWorkspace(copy.data))
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
    .map(({ id, kind, savedAt, data, rejected }) => ({
      id, kind, savedAt, damaged: rejected.length, ...countItems(data),
    }));
}

function countItems(data: ControlAppData) {
  return {
    tasks: data.tasks.length, sessions: data.sessions.length, notes: data.notes?.length ?? 0, modes: data.modes.length,
    plannerItems: Object.values(data.plans).reduce((sum, plan) => sum + plan.blocks.length, 0),
  };
}

/** Remove the oldest copies with this prefix, together with their encrypted Google part. */
export function pruneCopies(dir: string, prefix: string, keep: number): void {
  const folder = backupDir(dir);
  const copies = names(folder).filter(name => name.startsWith(prefix) && COPY.test(name))
    .map(name => ({ name, at: fs.statSync(path.join(folder, name)).mtimeMs }))
    // Every other name carries its date, which a sync tool or restored disk can't change.
    .sort((a, b) => (prefix === 'before-update-' ? a.at - b.at : 0) || a.name.localeCompare(b.name));
  for (const { name } of copies.slice(0, -keep)) {
    fs.rmSync(path.join(folder, name), { force: true });
    fs.rmSync(path.join(folder, googleCopyOf(name)), { force: true });
  }
}
