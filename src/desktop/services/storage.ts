import { newestFirst } from './sessionRecord';
import { blockMirrorsTask } from './scheduleBlockKind';
import type { SpazioDataChange } from '../types/spazio';
import type { SaveProblem, StoreHealth } from '../types/storeHealth';
import { reportSave } from './storeHealth';
import { ControlAppData, StudyMode, ActiveSessionState } from '../types';
import { DEFAULT_MODE_ID, INITIAL_APP_DATA } from './defaultData';
import { dropOrphanFolderIds, sanitizeModeFolders } from './modeFolders';
import { repairBlocklist } from './domains';
import { isBreakTitle } from './scheduleTemplates';
import type { ActivitySample, DistractionEvent, ControlSession, Note, NoteFolder } from '../types';
import { migrateLegacyFieldNames } from './legacyFields';
import { normalizeThemeId } from './themeId';
import { timingFromBlock } from './taskTiming';
import { MAX_NOTE_LENGTH } from './limits';

const ACTIVITY_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_ACTIVITY_SAMPLES = 3000;
const MAX_DISTRACTIONS = 1000;

/** Runtime blocking expands common subdomains from an apex domain, so keeping
 * both entries only makes mode configuration noisy. Preserve a subdomain when
 * its apex was not selected explicitly. */
function collapseRedundantDomainVariants(domains: string[]): string[] {
  const configured = new Set(domains);
  return domains.filter((domain) => {
    const match = /^(?:www|m|mobile)\.(.+)$/i.exec(domain);
    return !match || !configured.has(match[1]);
  });
}

/** Keep well-formed recent samples. */
function sanitizeActivitySamples(raw: unknown): ActivitySample[] {
  if (!Array.isArray(raw)) return [];
  const cutoff = Date.now() - ACTIVITY_RETENTION_MS;
  const out: ActivitySample[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { t, app } = item as Record<string, unknown>;
    if (typeof t !== 'number' || !Number.isFinite(t) || t < cutoff) continue;
    // An empty name marks the time nobody was at the computer.
    if (typeof app !== 'string') continue;
    // Older versions saved AppleScript's null as if it were an app name.
    if (app.trim() === 'missing value') continue;
    out.push({ t, app: app.trim().slice(0, 120) });
  }
  return out.slice(-MAX_ACTIVITY_SAMPLES);
}

function sanitizeDistractions(raw: unknown): DistractionEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: DistractionEvent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.t !== 'number' || !Number.isFinite(rec.t)) continue;
    if (rec.kind !== 'app' && rec.kind !== 'site') continue;
    if (typeof rec.name !== 'string' || !rec.name.trim()) continue;
    const event: DistractionEvent = { t: rec.t, kind: rec.kind, name: rec.name.trim().slice(0, 160) };
    if (typeof rec.modeId === 'string') event.modeId = rec.modeId;
    if (typeof rec.modeName === 'string') event.modeName = rec.modeName;
    out.push(event);
  }
  return out.slice(-MAX_DISTRACTIONS);
}

function sanitizeNoteFolders(raw: unknown): NoteFolder[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: NoteFolder[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== 'string' || !rec.id || seen.has(rec.id)) continue;
    if (typeof rec.name !== 'string' || !rec.name.trim()) continue;
    seen.add(rec.id);
    out.push({
      id: rec.id,
      name: rec.name.trim().slice(0, 80),
      ...(typeof rec.modeId === 'string' && rec.modeId ? { modeId: rec.modeId } : {}),
      ...(typeof rec.color === 'string' && rec.color ? { color: rec.color } : {}),
      ...(typeof rec.icon === 'string' && rec.icon ? { icon: rec.icon } : {}),
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : new Date().toISOString(),
    });
  }
  return out;
}

function sanitizeNotes(raw: unknown): Note[] {
  if (!Array.isArray(raw)) return [];
  const out: Note[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== 'string' || !rec.id) continue;
    if (typeof rec.content !== 'string') continue;
    const note: Note = {
      id: rec.id,
      content: rec.content.slice(0, MAX_NOTE_LENGTH),
      createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : new Date().toISOString(),
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date().toISOString(),
    };
    if (typeof rec.taskId === 'string') note.taskId = rec.taskId;
    if (typeof rec.taskTitle === 'string') note.taskTitle = rec.taskTitle.slice(0, 200);
    if (typeof rec.modeId === 'string') note.modeId = rec.modeId;
    if (typeof rec.modeName === 'string') note.modeName = rec.modeName.slice(0, 120);
    if (typeof rec.folderId === 'string') note.folderId = rec.folderId;
    if (rec.pinned === true) note.pinned = true;
    out.push(note);
  }
  return out;
}

function migrateModes(modes: StudyMode[]): StudyMode[] {
  return modes.map((m) => {
    // B-15: repair mistyped domains (`chatgpt.com.com` never matches the
    // real host — a silent blocking bypass). Never drops entries.
    const repaired = repairBlocklist(m.blocklist);
    if (repaired.fixed.length > 0) {
      console.info(
        '[Modes] Repaired blocklist domains:',
        repaired.fixed.map((f) => `${f.before} -> ${f.after}`).join(', ')
      );
    }
    const out: StudyMode = {
      ...m,
      blocklist: collapseRedundantDomainVariants(repaired.list),
      blockedApps: Array.isArray(m.blockedApps) ? m.blockedApps : [],
      allowlist: collapseRedundantDomainVariants(repairBlocklist(m.allowlist).list),
      allowedApps: Array.isArray(m.allowedApps) ? m.allowedApps : [],
      websiteRestrictionMode: m.websiteRestrictionMode === 'allowlist' ? 'allowlist' : 'blocklist',
      appRestrictionMode: m.appRestrictionMode === 'allowlist' ? 'allowlist' : 'blocklist',
    };
    // B-16: a mode NAMED Break/Rest with no blocking configured is rest,
    // not control — it must never accrue control minutes in History/Stats.
    // (Modes with real blocklists are deliberate control variants: untouched.)
    if (
      out.countTowardStats &&
      !out.isChillMode &&
      out.blocklist.length === 0 &&
      out.blockedApps.length === 0 &&
      isBreakTitle(out.name)
    ) {
      out.countTowardStats = false;
    }
    return out;
  });
}

/** Wall minutes between two HH:mm stamps, or null when unparseable. */
function wallMinutesBetween(startTime: string, endTime: string): number | null {
  const m1 = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(startTime || '');
  const m2 = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(endTime || '');
  if (!m1 || !m2) return null;
  const wall = Number(m2[1]) * 60 + Number(m2[2]) - (Number(m1[1]) * 60 + Number(m1[2]));
  return wall > 0 ? wall : null;
}

function migratePlans(
  plans: ControlAppData['plans'],
  modes: StudyMode[]
): ControlAppData['plans'] {
  if (!plans || typeof plans !== 'object') return plans;
  const byId = new Map(modes.map((m) => [m.id, m]));
  let changed = false;
  const out: ControlAppData['plans'] = {};
  for (const [date, plan] of Object.entries(plans)) {
    if (!plan || !Array.isArray(plan.blocks)) {
      out[date] = plan;
      continue;
    }
    const blocks = plan.blocks.map((b) => {
      // B-16: break-mode events stored as control (work = wall, timer on —
      // the old start-anchored regex missed "Long Break") become honest
      // rest: zero work, timer off. Only when the LINKED MODE is also
      // break-like, so "Lunch with team" on a control mode is untouched.
      const mode = byId.get(b.modeId);
      if (
        b.timerEnabled !== false &&
        (b.workDuration || 0) > 0 &&
        (b.breakDuration || 0) === 0 &&
        isBreakTitle(b.modeName || '') &&
        mode &&
        isBreakTitle(mode.name)
      ) {
        const wall = wallMinutesBetween(b.startTime, b.endTime);
        if (wall !== null) {
          changed = true;
          return { ...b, workDuration: 0, breakDuration: wall, timerEnabled: false };
        }
      }
      return b;
    });
    out[date] = blocks === plan.blocks ? plan : { ...plan, blocks };
  }
  if (changed) console.info('[Planner] Converted break-mode control blocks to rest.');
  return out;
}

function migrateSessions(sessions: ControlSession[]): ControlSession[] {
  if (!Array.isArray(sessions)) return sessions;
  return sessions.map((s) => {
    // B-18: sub-30 s sessions must record 0 actual minutes (B-05 rule).
    // Repairs records written before that rule existed.
    if ((s.actualWorkMinutes || 0) > 0 && s.startTime && s.endTime) {
      const dur = Date.parse(s.endTime) - Date.parse(s.startTime);
      if (Number.isFinite(dur) && dur >= 0 && dur < 30 * 1000) {
        return { ...s, actualWorkMinutes: 0 };
      }
    }
    return s;
  });
}

function migrateActiveSession(session: ActiveSessionState | null | undefined): ActiveSessionState | null {
  if (!session) return null;
  return {
    ...session,
    blockedApps: Array.isArray(session.blockedApps) ? session.blockedApps : [],
  };
}

const LOCAL_STORAGE_KEY = 'control_system_app_data_v1';
const SAFETY_COPY_KEY = 'control_system_before_restore';
/** Pre-rename key — read once for migration, never written again. */
const LEGACY_LOCAL_STORAGE_KEY = 'focus_system_app_data_v1';

/** Normalize + migrate a raw store. Exported for testing. */
export function normalizeData(raw: ControlAppData): ControlAppData {
  // Pre-rename persisted field names (focusMinutes → controlMinutes, …).
  migrateLegacyFieldNames(raw);
  const modeFolders = sanitizeModeFolders((raw as { modeFolders?: unknown }).modeFolders);
  const rawModes = raw.modes && raw.modes.length ? migrateModes(raw.modes) : INITIAL_APP_DATA.modes;
  const normalized: ControlAppData = {
    ...INITIAL_APP_DATA,
    ...raw,
    settings: { ...INITIAL_APP_DATA.settings, ...raw.settings, theme: normalizeThemeId(raw.settings?.theme) },
    modes: dropOrphanFolderIds(rawModes, modeFolders),
    modeFolders,
    activitySamples: sanitizeActivitySamples(
      (raw as { activitySamples?: unknown }).activitySamples
    ),
    distractions: sanitizeDistractions((raw as { distractions?: unknown }).distractions),
    notes: sanitizeNotes((raw as { notes?: unknown }).notes),
    noteFolders: sanitizeNoteFolders((raw as { noteFolders?: unknown }).noteFolders),
    tasks: raw.tasks && Array.isArray(raw.tasks) ? raw.tasks : INITIAL_APP_DATA.tasks,
    activeSession: migrateActiveSession(raw.activeSession),
  };
  // The exams feature was removed — drop any persisted countdowns on load so
  // they don't linger in saved data forever.
  delete (normalized as { exams?: unknown }).exams;
  // Migration: task notes moved from <vault>/Control Tasks/ into
  // <vault>/Control/Tasks/ — the old default folder name is no longer valid.
  if (normalized.settings.obsidian && normalized.settings.obsidian.folderName === 'Control Tasks') {
    normalized.settings.obsidian = { ...normalized.settings.obsidian, folderName: 'Tasks' };
  }
  // B-17: the default mode was deleted (dangling id) — repair to the first
  // surviving mode instead of resolving an arbitrary fallback per call site.
  if (!normalized.modes.some((m) => m.id === normalized.settings.defaultModeId)) {
    normalized.settings = {
      ...normalized.settings,
      defaultModeId: normalized.modes[0]?.id || DEFAULT_MODE_ID,
    };
  }
  // B-15/B-16/B-18 data repairs (idempotent — safe to run on every load).
  normalized.plans = migratePlans(
    (raw.plans || {}) as ControlAppData['plans'],
    normalized.modes
  );
  const taskBlocks = new Map(Object.values(normalized.plans).flatMap(plan =>
    plan.blocks.filter(blockMirrorsTask).map(block => [block.id, block] as const)));
  normalized.tasks = normalized.tasks.map(task => {
    if (task.completed || task.source !== 'calendar' || !task.sourceId || task.scheduledDate) return task;
    const block = taskBlocks.get(task.sourceId);
    return block && block.status !== 'completed'
      ? { ...task, scheduledDate: block.date, scheduledTime: block.allDay ? undefined : block.startTime }
      : task;
  });
  // A task's length used to live in several places. Keep the one the user chose:
  // the Planner block that created the task, then the old estimate.
  normalized.tasks = normalized.tasks.map(task => {
    const { estimateMinutes, ...rest } = task;
    const current = estimateMinutes === undefined ? task : rest;
    if (task.workMinutes !== undefined) return current;
    const block = task.source === 'calendar' && !task.completed && task.sourceId ? taskBlocks.get(task.sourceId) : undefined;
    const timing = block && timingFromBlock(block);
    if (timing) return { ...current, workMinutes: timing.work, breakMinutes: timing.rest, cycles: timing.cycles };
    if (!estimateMinutes || !(estimateMinutes > 0)) return current;
    const cycles = Math.max(1, Math.floor(task.cycles || 1));
    return { ...current, workMinutes: Math.max(1, Math.min(1440, Math.round(estimateMinutes / cycles))) };
  });
  if (Array.isArray(raw.sessions)) {
    normalized.sessions = newestFirst(migrateSessions(raw.sessions as ControlSession[]));
  }
  // Finish migrating legacy profile defaults while preserving preferences
  // for profiles with a name or session history.
  if (normalized.settings.setupCompleted === false) {
    const hasHistory =
      (raw.sessions && raw.sessions.length > 0) ||
      Boolean((raw.settings || {}).userName);
    if (!hasHistory) normalized.settings.quickFocusBlocking ??= false;
    normalized.settings.setupCompleted = true;
  }
  return normalized;
}

/**
 * Rough "amount of real user history" score. Used to reconcile the two storage
 * backends: older builds only wrote localStorage, newer builds only read the
 * file store — if one side is virgin defaults and the other has real data,
 * the richer side wins and is migrated back to the file store.
 */
function richness(d: ControlAppData | null): number {
  if (!d || !d.modes) return -1;
  let r = 0;
  if (d.sessions && d.sessions.length) r += 4;
  if (d.plans && Object.keys(d.plans).length) r += 2;
  if (d.tasks && d.tasks.length) r += 1;
  const notes = (d as { notes?: unknown }).notes;
  if (Array.isArray(notes) && notes.length) r += 2;
  if (d.settings && d.settings.obsidian && d.settings.obsidian.enabled) r += 4;
  if (d.settings && d.settings.googleCalendar && d.settings.googleCalendar.connected) r += 1;
  return r;
}

/** The saved workspace exists but could not be opened. Nothing may be saved over it. */
export class WorkspaceLoadError extends Error {
  constructor(readonly health: StoreHealth) {
    super(`The workspace could not be opened: ${health.failure ?? 'unreadable'}`);
    this.name = 'WorkspaceLoadError';
  }
}

const UNREADABLE: StoreHealth = { outcome: 'failed', failure: 'unreadable', earlierFile: false };

export class StorageService {
  private saveQueue: Promise<boolean> = Promise.resolve(true);
  private waiting = 0;
  private closing = false;

  async loadData(): Promise<ControlAppData> {
    let apiData: ControlAppData | null = null;
    let recovered = false;
    let fresh = false;
    if (window.controlAPI) {
      // "Could not read" must never look like "new user": that would save an
      // empty workspace over the real one.
      try {
        const health = await window.controlAPI.storeHealth?.();
        if (health?.outcome === 'failed') throw new WorkspaceLoadError(health);
        recovered = !!health?.recovery;
        apiData = await window.controlAPI.getData();
        // Only a file without anything in it yet may take over an old browser copy.
        fresh = health?.outcome === 'fresh' || (richness(apiData) === 0 && apiData?.settings?.setupCompleted !== true);
      } catch (err) {
        if (err instanceof WorkspaceLoadError) throw err;
        console.warn('Error loading from controlAPI', err);
      }
      if (!apiData?.modes) throw new WorkspaceLoadError(UNREADABLE);
      if (recovered) this.retireLegacyCopy();
    }

    let lsData: ControlAppData | null = null;
    try {
      // Prefer the new key; fall back to the pre-rename key exactly once for
      // migration (normalize + save below converge everything onto the new key).
      const stored = localStorage.getItem(LOCAL_STORAGE_KEY) || localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        // An incomplete copy from an old version must not stop the app from opening.
        if (parsed && parsed.modes) lsData = normalizeData(parsed);
      }
    } catch (e) {
      console.warn('Failed to load from localStorage', e);
    }

    let chosen = apiData;
    if (lsData && !recovered && (fresh || !window.controlAPI) && richness(lsData) > richness(apiData)) {
      chosen = lsData;
    }

    const normalized = normalizeData(chosen ?? INITIAL_APP_DATA);
    // Persist the normalized (not raw) form so disk and memory converge.
    if (lsData && chosen === lsData && window.controlAPI) {
      try {
        const reply = await window.controlAPI.saveData(normalized);
        if (reply?.status !== 'failed') this.retireLegacyCopy();
      } catch (err) {
        console.warn('Failed to migrate localStorage data to file store', err);
      }
    } else if (lsData && window.controlAPI) {
      this.retireLegacyCopy();
    }
    return normalized;
  }

  async saveData(data: ControlAppData, durable?: boolean): Promise<boolean> {
    if (this.closing) return this.commitWorkspace(data);
    this.waiting += 1;
    const task = this.saveQueue.then(async () => {
      // Electron owns the file store. Mirroring every save into localStorage
      // as well duplicated the write (and JSON.stringify) on every timer tick
      // and activity sample; localStorage is only the web-app fallback.
      if (window.controlAPI) {
        try {
          const reply = await window.controlAPI.saveData(data, durable);
          reportSave(reply.problem);
          return reply.status !== 'failed';
        } catch (err) {
          console.warn('Error saving through controlAPI', err);
          reportSave({ reason: 'disk' });
          return false;
        }
      }

      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
      } catch (error) {
        console.warn('Failed to save to localStorage', error);
        const problem: SaveProblem = { reason: 'full' };
        reportSave(problem);
        return false;
      }
      reportSave(undefined);
      return true;
    });
    this.saveQueue = task.then(() => true, () => true).finally(() => { this.waiting -= 1; });
    return task;
  }

  /** The window is closing. A save that waits its turn would be lost, so this one and any later ones go at once. */
  saveBeforeClosing(data: ControlAppData): void {
    this.closing = true;
    if (this.waiting) this.commitWorkspace(data);
  }

  /** Send the current workspace again and write it now. */
  async retrySave(data: ControlAppData): Promise<boolean> {
    const accepted = await this.saveData(data);
    if (!accepted || !window.controlAPI?.retrySave) return accepted;
    try { return await window.controlAPI.retrySave(); } catch { return false; }
  }

  commitWorkspace(data: ControlAppData): boolean {
    try {
      if (window.controlAPI) return window.controlAPI.commitWorkspace(data);
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch (error) {
      console.warn('Could not commit the workspace:', error);
      return false;
    }
  }

  /** Check a backup, or replace the workspace with it after keeping a safety copy. */
  restoreBackup(data: ControlAppData, replace: boolean): boolean {
    try {
      if (window.controlAPI) {
        if (!window.controlAPI.restoreBackup(data, replace)) return false;
        if (replace) this.retireLegacyCopy();
        return true;
      }
      if (!replace) return true;
      const current = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (current) localStorage.setItem(SAFETY_COPY_KEY, current);
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch (error) {
      console.warn('Could not restore the backup:', error);
      return false;
    }
  }

  /** loadData prefers a fuller copy left by an old version, which would undo a restore on the next launch. */
  private retireLegacyCopy(): void {
    try {
      const legacy = localStorage.getItem(LOCAL_STORAGE_KEY) ?? localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
      if (!legacy) return;
      localStorage.setItem(SAFETY_COPY_KEY, legacy);
      localStorage.removeItem(LOCAL_STORAGE_KEY);
      localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
    } catch (error) {
      console.warn('Could not retire the old browser copy:', error);
    }
  }

  saveSpazioData(change: SpazioDataChange): boolean {
    try {
      return window.controlAPI?.saveSpazioData(change) ?? false;
    } catch (error) {
      console.warn('Could not commit the Spazio change:', error);
      return false;
    }
  }

  saveGoogleData(data: ControlAppData, requestId: string): boolean {
    return window.controlAPI?.googleCalendar?.saveApplied(data, requestId) ?? false;
  }

  async afterPendingSaves<T>(commit: () => T): Promise<T> {
    // Earlier renderer saves are whole snapshots. Drain them before committing
    // a bridge mutation so none can later replay over the committed state.
    let pending: Promise<boolean>;
    do {
      pending = this.saveQueue;
      await pending;
    } while (pending !== this.saveQueue);
    return commit();
  }
}

export const storage = new StorageService();
