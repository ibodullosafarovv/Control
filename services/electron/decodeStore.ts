import { bounded, fieldsOf, id as recordId, isRecord, type Guard } from './validation';
import * as m from './ipcModels';
import { ControlAppData } from '../../src/desktop/types';
import { INITIAL_APP_DATA } from '../../src/desktop/services/defaultData';
import { migrateLegacyFieldNames } from '../../src/desktop/services/legacyFields';
import { normalizeThemeId } from '../../src/desktop/services/themeId';

/** Bring an older file up to the current field names and defaults, without checking it. */
function upgrade(raw: Record<string, unknown>): Record<string, unknown> {
  migrateLegacyFieldNames(raw);
  delete raw.exams;
  const settings = isRecord(raw.settings) ? raw.settings : {};
  const defaults = INITIAL_APP_DATA.settings;
  function migrateRestrictions(value: unknown): unknown {
    if (!isRecord(value)) return value;
    return { blockedApps: [], allowlist: [], allowedApps: [], ...value };
  }
  const data = {
    ...INITIAL_APP_DATA, ...raw,
    settings: { ...defaults, ...settings,
      theme: normalizeThemeId(settings.theme),
      googleCalendar: isRecord(settings.googleCalendar)
        ? { ...defaults.googleCalendar, ...settings.googleCalendar } : settings.googleCalendar ?? defaults.googleCalendar,
      obsidian: isRecord(settings.obsidian)
        ? { ...defaults.obsidian, ...settings.obsidian } : settings.obsidian ?? defaults.obsidian,
    },
    modes: Array.isArray(raw.modes) ? raw.modes.map(migrateRestrictions) : raw.modes ?? INITIAL_APP_DATA.modes,
    activeSession: migrateRestrictions(raw.activeSession ?? null),
  };
  // Legacy builds stored OAuth secrets in renderer settings. Credentials are
  // owned by the main-process credential store now.
  if (isRecord(data.settings.googleCalendar)) delete (data.settings.googleCalendar as Record<string, unknown>).clientSecret;
  return data;
}

export function decodeStore(raw: unknown): ControlAppData | null {
  if (!isRecord(raw) || !bounded(raw) || (raw.settings !== undefined && raw.settings !== null && !isRecord(raw.settings))) return null;
  const data: unknown = upgrade(raw);
  return m.controlAppData(data) ? data : null;
}

/** A record, or one field of the settings, that failed its check. */
export interface Rejected {
  kind: string;
  id?: string;
  label?: string;
  value: unknown;
  /** May hold data that came from Google, which is never written unencrypted. */
  google: boolean;
}

export interface Repaired {
  data: ControlAppData;
  rejected: Rejected[];
  /** A whole collection could not be read, so opening this would hide its contents. */
  lost: boolean;
}

const LISTS: Array<[keyof ControlAppData, Guard<unknown>, string]> = [
  ['modes', m.studyMode, 'mode'],
  ['modeFolders', m.modeFolder, 'mode folder'],
  ['tasks', m.taskItem, 'task'],
  ['sessions', m.controlSession, 'session'],
  ['notes', m.note, 'note'],
  ['noteFolders', m.noteFolder, 'note folder'],
  ['activitySamples', m.activitySample, 'app activity entry'],
  ['distractions', m.distractionEvent, 'distraction entry'],
  ['googleTaskDeletions', m.googleTaskDeletion, 'Google change'],
  ['googleTaskCalendarDeletions', m.googleTaskCalendarDeletion, 'Google change'],
  ['obsidianNoteArchive', recordId, 'Obsidian change'],
];
const CORE = ['modes', 'tasks', 'sessions', 'plans', 'settings', 'notes'];

function idOf(value: unknown): string | undefined {
  return isRecord(value) && typeof value.id === 'string' ? value.id : undefined;
}

function reject(rejected: Rejected[], kind: string, value: unknown): void {
  const entry: Rejected = { kind, value, google: /google|gtask-|gcal|"source":"calendar"/i.test(kind + (JSON.stringify(value) ?? '')) };
  const id = idOf(value);
  if (id) entry.id = id;
  if (isRecord(value) && !entry.google) {
    const label = [value.title, value.name, value.modeName, value.content].find(text => typeof text === 'string' && text.trim());
    if (label) entry.label = (label as string).trim().slice(0, 60);
  }
  rejected.push(entry);
}

/** The record without fields this version does not know, if that makes it valid. */
function withoutUnknownFields(guard: Guard<unknown>, value: unknown): unknown {
  const fields = fieldsOf(guard);
  if (!fields || !isRecord(value)) return undefined;
  const kept = Object.fromEntries(Object.entries(value).filter(([key]) => Object.hasOwn(fields, key)));
  return guard(kept) ? kept : undefined;
}

function repairList(guard: Guard<unknown>, kind: string, values: unknown[], previous: unknown, rejected: Rejected[]): unknown[] {
  const saved = new Map((Array.isArray(previous) ? previous : []).map(item => [idOf(item), item]));
  const ids = new Set(values.filter(guard).map(idOf));
  return Array.from(values).flatMap(value => {
    if (guard(value)) return [value];
    reject(rejected, kind, value);
    const kept = withoutUnknownFields(guard, value);
    if (kept) return [kept];
    // While saving, the last good version of the record stays on disk.
    const id = idOf(value);
    return id && !ids.has(id) && saved.has(id) ? [saved.get(id)] : [];
  });
}

function repairFields(guard: Guard<never> | Guard<unknown>, value: unknown, fallback: unknown, kind: string, rejected: Rejected[]): unknown {
  const fields = fieldsOf(guard)!;
  const source = isRecord(value) ? value : {};
  if (!isRecord(value)) reject(rejected, kind, value);
  const base = isRecord(fallback) ? fallback : {};
  const out: Record<string, unknown> = {};
  for (const [key, check] of Object.entries(fields)) {
    const field = isRecord(value) ? source[key] : base[key];
    if (check(field)) { if (field !== undefined) out[key] = field; continue; }
    if (fieldsOf(check) && isRecord(field) && isRecord(base[key])) {
      out[key] = repairFields(check, field, base[key], kind === 'setting' ? `${key} setting` : kind, rejected);
      continue;
    }
    reject(rejected, kind === 'setting' ? `${key} setting` : kind, field);
    if (check(base[key]) && base[key] !== undefined) out[key] = base[key];
  }
  for (const key of Object.keys(source)) if (!Object.hasOwn(fields, key)) reject(rejected, `${key} setting`, source[key]);
  return out;
}

function repairPlans(raw: Record<string, unknown>, previous: ControlAppData | undefined, rejected: Rejected[]): ControlAppData['plans'] {
  const dayFields = fieldsOf(m.dayPlan)!;
  const plans: Record<string, unknown> = {};
  for (const [day, plan] of Object.entries(raw)) {
    const before = previous?.plans[day];
    if (!dayFields.date(day) || !isRecord(plan)) {
      reject(rejected, 'planner day', plan);
      if (before) plans[day] = before;
      continue;
    }
    if (m.dayPlan(plan)) { plans[day] = plan; continue; }
    const items = (key: 'blocks' | 'goals' | 'timeWindows', guard: Guard<unknown>, kind: string) => {
      if (Array.isArray(plan[key])) return repairList(guard, kind, plan[key], before?.[key], rejected);
      reject(rejected, kind, plan[key]);
      return before?.[key] ?? [];
    };
    for (const key of Object.keys(plan)) if (!Object.hasOwn(dayFields, key)) reject(rejected, 'planner day field', plan[key]);
    plans[day] = {
      date: day,
      goals: items('goals', m.planGoal, 'planner goal'),
      timeWindows: items('timeWindows', m.timeWindow, 'planner time window'),
      blocks: items('blocks', m.scheduleBlock, 'planner item'),
      isApproved: typeof plan.isApproved === 'boolean' ? plan.isApproved : before?.isApproved ?? false,
      updatedAt: typeof plan.updatedAt === 'string' ? plan.updatedAt : before?.updatedAt ?? '',
    };
  }
  return plans as ControlAppData['plans'];
}

/**
 * Keep every valid record and report the rest. With `previous`, a refused
 * record falls back to its last saved version. Returns null when the value is
 * not a workspace at all.
 */
export function repairWorkspace(raw: unknown, previous?: ControlAppData): Repaired | null {
  if (!isRecord(raw) || !bounded(raw)) return null;
  const rejected: Rejected[] = [];
  let lost = false;
  const out: Record<string, unknown> = {};
  const base = previous ?? INITIAL_APP_DATA;
  for (const [key, guard, kind] of LISTS) {
    const value = raw[key];
    if (Array.isArray(value)) out[key] = repairList(guard, kind, value, previous?.[key], rejected);
    else if (value !== undefined || ['modes', 'tasks', 'sessions'].includes(key)) {
      reject(rejected, kind, value);
      lost = true;
      out[key] = base[key] ?? [];
    }
  }
  // Without any mode the app has nothing to start a session with.
  if (!(out.modes as unknown[]).length) out.modes = base.modes;
  if (isRecord(raw.plans)) out.plans = repairPlans(raw.plans, previous, rejected);
  else { reject(rejected, 'planner day', raw.plans); lost = true; out.plans = base.plans; }
  out.settings = repairFields(m.userSettings, raw.settings, base.settings, 'setting', rejected);
  if (raw.activeSession === null || m.activeSessionState(raw.activeSession)) out.activeSession = raw.activeSession;
  else { reject(rejected, 'running session', raw.activeSession); out.activeSession = previous?.activeSession ?? null; }
  const known = fieldsOf(m.controlAppData)!;
  for (const key of Object.keys(raw)) if (!Object.hasOwn(known, key)) reject(rejected, `unknown “${key}” data`, raw[key]);
  return m.controlAppData(out) ? { data: out, rejected, lost } : null;
}

/** Read a saved file, keeping what is valid. Null when it is not a Control workspace. */
export function repairStore(raw: unknown): Repaired | null {
  if (!isRecord(raw) || !bounded(raw) || !CORE.some(key => raw[key] !== undefined)) return null;
  const strict = decodeStore(structuredClone(raw));
  if (strict) return { data: strict, rejected: [], lost: false };
  const badSettings = raw.settings !== undefined && raw.settings !== null && !isRecord(raw.settings);
  const settings = raw.settings;
  const repaired = repairWorkspace(upgrade(raw));
  if (repaired && badSettings) reject(repaired.rejected, 'settings', settings);
  return repaired;
}
