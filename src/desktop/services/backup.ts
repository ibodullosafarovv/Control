import { language, tr } from '../language';
import type { ControlAppData } from '../types';
import { formatDayTime } from './formatDate';
import { normalizeData } from './storage';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const recordsWithId = (value: unknown) => Array.isArray(value) && value.every(item => isRecord(item) && typeof item.id === 'string');

/**
 * Turn a backup file into a complete workspace, or null if it is not one.
 * The desktop app checks every field again before anything is replaced.
 */
export function prepareBackup(raw: unknown, current: ControlAppData): ControlAppData | null {
  if (!isRecord(raw) || !isRecord(raw.settings) || !recordsWithId(raw.modes) || !(raw.modes as unknown[]).length) return null;
  for (const key of ['tasks', 'sessions', 'notes'] as const) if (raw[key] !== undefined && !recordsWithId(raw[key])) return null;
  if (raw.plans !== undefined && !(isRecord(raw.plans) &&
      Object.values(raw.plans).every(plan => isRecord(plan) && recordsWithId(plan.blocks)))) return null;
  try {
    const copy = structuredClone(raw);
    delete copy.googleDataSlot; // Safety copies come from the app's own store.
    const next = normalizeData(copy as unknown as ControlAppData);
    const taskIds = new Set(next.tasks.map(task => task.id));
    const remoteIds = new Set(next.tasks.flatMap(task => task.googleTask?.remoteId ?? []));
    const blockIds = new Set(Object.values(next.plans).flatMap(plan => plan.blocks.map(block => block.id)));
    return {
      ...next,
      modes: next.modes.map(mode => ({ ...mode, blockedApps: mode.blockedApps ?? [], allowlist: mode.allowlist ?? [], allowedApps: mode.allowedApps ?? [] })),
      activeSession: null,
      // The Google connection belongs to this device. Old queued deletions must
      // not run again, and current ones must not remove what is being restored.
      settings: { ...next.settings, googleCalendar: current.settings.googleCalendar },
      googleTaskDeletions: current.googleTaskDeletions?.filter(entry =>
        !taskIds.has(entry.localId) && !(entry.link.remoteId && remoteIds.has(entry.link.remoteId))),
      googleTaskCalendarDeletions: current.googleTaskCalendarDeletions?.filter(entry => !blockIds.has(entry.blockId)),
      obsidianNoteArchive: current.obsidianNoteArchive?.filter(id => !taskIds.has(id)),
    };
  } catch {
    return null;
  }
}

function contents(data: ControlAppData): [string, number][] {
  return [
    ['tasks', data.tasks.length],
    [tr("sessions in Stats"), data.sessions.length],
    [tr("Planner items"), Object.values(data.plans).reduce((sum, plan) => sum + plan.blocks.length, 0)],
    ['notes', data.notes?.length ?? 0],
    ['modes', data.modes.length],
  ];
}

export function restoreQuestion(current: ControlAppData, next: ControlAppData, file: { name: string; lastModified: number }): string {
  const after = contents(next);
  if (language === 'ru') {
    const labels = ['Задачи', 'Сеансы', 'Записи плана', 'Заметки', 'Режимы'];
    return [
      `Заменить все данные Control копией «${file.name}» от ${formatDayTime(file.lastModified)}?`,
      ...contents(current).map(([, count], i) => `${labels[i]}: ${count} сейчас → ${after[i][1]} в копии`),
      tr("Your settings are replaced too. Control saves a safety copy of your current data first."),
    ].join('\n');
  }
  return [
    `Replace everything in Control with “${file.name}”?`,
    `Saved ${formatDayTime(file.lastModified)}`,
    '',
    ...contents(current).map(([label, count], i) => `${label}: ${count} now → ${after[i][1]} in the backup`),
    '',
    tr("Your settings are replaced too. Control saves a safety copy of your current data first."),
  ].join('\n');
}
