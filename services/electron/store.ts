import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { atomicText, readText } from './safeFiles';
import { bounded, isRecord } from './validation';
import { controlAppData } from './ipcModels';
import { ControlAppData } from '../../src/desktop/types';
import type { SpazioDataChange } from '../../src/desktop/types/spazio';
import { INITIAL_APP_DATA } from '../../src/desktop/services/defaultData';
import { decodeStore } from './decodeStore';
import { DATA_DIR, legacyDataDir } from './platform';
import type { Cipher } from './google/credentials';
import { hasSyncedGoogleData, isSidecar, mergeGoogleData, minimizeStoredEvents, sidecarIsEmpty, splitGoogleData, type GoogleSidecar } from './googleLocalData';
import { open, seal, type Opened } from './secureJson';

const STORE_DIR = DATA_DIR;
/** Pre-rename data dir — copied over once for migration, never written again. */
const LEGACY_STORE_DIR = legacyDataDir();

/**
 * Disk writes are coalesced. The live state is always updated in memory, so
 * the UI never waits for the disk; bursts (timer ticks, activity samples,
 * drag-reorders, StrictMode double-invokes) collapse into one atomic rename.
 */
const SAVE_DEBOUNCE_MS = 1_500;
const SAVE_MAX_WAIT_MS = 30_000;
const SAFETY_COPY = 'before-restore-';
const SAFETY_COPIES_KEPT = 10;
const STORE_LIMIT = 64 * 1024 * 1024;
const GOOGLE_FILES = ['google-data.json', 'google-data-next.json'] as const;
type GoogleSlot = 0 | 1 | null;

function copyDirRecursive(src: string, dest: string) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(from, to);
    } else if (entry.isFile() && !fs.existsSync(to)) {
      fs.copyFileSync(from, to);
    }
  }
}

/**
 * Google data protection state.
 * - pending: before `unlock` (the OS key store is usable only after app ready)
 * - none: no Google-derived data on this device
 * - ok: Google-derived data is stored encrypted in google-data.json
 * - locked: the OS cannot encrypt or decrypt right now
 * - unreadable: google-data.json cannot be decrypted with this device's key
 */
export type GoogleDataState = 'pending' | 'none' | 'ok' | 'locked' | 'unreadable';

/**
 * Workspace store. Google-derived events and tasks are kept out of data.json:
 * they are written, encrypted with the OS credential service, to
 * google-data.json and merged back in memory. Without encryption they are not
 * written at all. Pre-existing plaintext copies are migrated on unlock; until
 * then (or while encryption is unavailable) they are written back unchanged,
 * never extended with new Google data.
 */
export class LocalStore {
  private cache: ControlAppData = INITIAL_APP_DATA;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private taskFlushPending = false;
  private dirty = false;
  private writeBlocked = false;
  private cipher: Cipher | null = null;
  private googleState: GoogleDataState = 'pending';
  /** Google records found in plaintext data.json at load, kept verbatim until migrated. */
  private legacyGoogle: GoogleSidecar | null = null;
  private readonly storeFile: string;
  private googleSlot: GoogleSlot = null;

  constructor(private readonly dir: string = STORE_DIR) {
    this.storeFile = path.join(dir, 'data.json');
    this.ensureDir();
    this.load();
  }

  get googleDataState(): GoogleDataState {
    return this.googleState;
  }

  private ensureDir() {
    if (!fs.existsSync(this.dir)) {
      try {
        fs.mkdirSync(this.dir, { recursive: true });
      } catch (err) {
        console.error('Failed to create store directory:', err);
      }
      if (this.dir !== STORE_DIR) return;
      // One-time migration from the pre-rename data dir (data.json,
      // google-sync state, oauth, …). The legacy dir is left in place as a
      // backup and never read again once the new dir exists.
      try {
        if (fs.existsSync(LEGACY_STORE_DIR)) {
          copyDirRecursive(LEGACY_STORE_DIR, this.dir);
          console.info('Migrated data directory from', LEGACY_STORE_DIR);
        }
      } catch (err) {
        console.warn('Failed to migrate legacy store directory:', err);
      }
    }
  }

  load(): ControlAppData {
    try {
      if (fs.existsSync(this.storeFile)) {
        const raw: unknown = JSON.parse(readText(this.storeFile, STORE_LIMIT));
        if (!isRecord(raw)) throw new Error('Invalid saved data.');
        const { googleDataSlot = fs.existsSync(this.googlePath(0)) ? 0 : null, ...workspace } = raw;
        if (googleDataSlot !== 0 && googleDataSlot !== 1 && googleDataSlot !== null) {
          throw new Error('Invalid Google data slot.');
        }
        this.googleSlot = googleDataSlot;
        const parsed = decodeStore(workspace);
        if (!parsed) throw new Error('Invalid saved data.');
        this.cache = minimizeStoredEvents(parsed);
        const { sidecar } = splitGoogleData(this.cache);
        this.legacyGoogle = sidecarIsEmpty(sidecar) ? null : sidecar;
        return this.cache;
      }
    } catch (err) {
      console.warn('Failed to load store file, preserving original:', err);
      // Never replace a malformed or newer-format snapshot with defaults.
      try { fs.renameSync(this.storeFile, this.storeFile + '.recovery-' + randomUUID()); }
      catch { this.writeBlocked = true; }

    }
    this.cache = structuredClone(INITIAL_APP_DATA);
    if (GOOGLE_FILES.some(file => fs.existsSync(path.join(this.dir, file)))) {
      this.writeBlocked = true;
      return this.cache;
    }
    this.save(this.cache);
    this.flush();
    return this.cache;
  }

  /**
   * Attach the OS cipher (after app ready) and bring in encrypted Google data.
   * The cipher is only touched when Google data exists, so devices without
   * Google sync never see a Keychain prompt.
   */
  unlock(cipher: Cipher): GoogleDataState {
    this.cipher = cipher;
    const googleFile = this.googleSlot === null ? undefined : this.googlePath(this.googleSlot);
    if (googleFile && fs.existsSync(googleFile)) {
      let opened: Opened = { status: 'unreadable' };
      try {
        opened = open(cipher, readText(googleFile, STORE_LIMIT));
        if (opened.status === 'ok' && isSidecar(opened.value)) {
          const { base, sidecar: legacy } = splitGoogleData(this.cache);
          const merged = mergeGoogleData(base, {
            ...opened.value,
            calendarEmail: opened.value.calendarEmail ?? legacy.calendarEmail,
          });
          if (bounded(merged) && controlAppData(merged)) {
            const migrated = this.legacyGoogle !== null;
            this.cache = minimizeStoredEvents(merged);
            this.googleState = 'ok';
            if (migrated) {
              this.dirty = true;
              this.flush();
            }
            return this.googleState;
          }
        }
      } catch {
        // Keep the encrypted snapshot in place if it cannot be read or merged.
      }
      return this.blockGoogleData(opened.status === 'locked' ? 'locked' : 'unreadable');
    }
    if (googleFile) return this.blockGoogleData('unreadable');
    if (!this.legacyGoogle) {
      this.googleState = 'none';
      return this.googleState;
    }
    if (!cipher.secure) {
      this.googleState = 'locked';
      return this.googleState;
    }
    // Migrate plaintext Google records from data.json into the encrypted file.
    this.googleState = 'ok';
    this.dirty = true;
    if (!this.flush()) console.warn('Could not migrate Google data to encrypted storage yet; will retry.');
    return this.googleState;
  }

  private blockGoogleData(state: 'locked' | 'unreadable'): GoogleDataState {
    this.googleState = state;
    console.warn(`Google data on this device is ${state}; it will not be changed.`);
    return state;
  }

  private googlePath(slot: 0 | 1): string {
    return path.join(this.dir, GOOGLE_FILES[slot]);
  }

  private pruneGoogleFiles(): boolean {
    try {
      for (const slot of [0, 1] as const) {
        if (slot !== this.googleSlot) fs.rmSync(this.googlePath(slot), { force: true });
      }
      return true;
    } catch (error) {
      console.warn('Could not remove superseded Google data:', error);
      return false;
    }
  }

  discardGoogleData(): boolean {
    if (hasSyncedGoogleData(this.cache)) return false;
    const data = structuredClone(this.cache);
    delete data.settings.googleCalendar.userEmail;
    const previousState = this.googleState;
    this.googleState = this.cipher ? 'none' : 'pending';
    if (!this.commitGoogleChanges(data)) {
      this.googleState = previousState;
      return false;
    }
    return this.pruneGoogleFiles();
  }

  private write(data: ControlAppData, requireGoogleEncryption = false): void {
    const { base, sidecar } = splitGoogleData(data);
    const hasGoogle = !sidecarIsEmpty(sidecar);
    const canWriteGoogle = this.googleState === 'ok' || this.googleState === 'none';
    const sealed = hasGoogle && canWriteGoogle && this.cipher ? seal(this.cipher, sidecar) : null;
    if (hasGoogle && !sealed) {
      if (canWriteGoogle) this.blockGoogleData('locked');
      if (requireGoogleEncryption) throw new Error('Google data encryption is unavailable.');
    }

    // The base file selects the committed sidecar. A failed base rename leaves
    // the previous slot authoritative, including on restart.
    if (sealed || (!hasGoogle && canWriteGoogle)) {
      const slot = sealed ? (this.googleSlot === 0 ? 1 : 0) : null;
      const contents = this.serializeWorkspace(base, slot);
      if (sealed && slot !== null) {
        if (Buffer.byteLength(sealed) > STORE_LIMIT) throw new Error('Google data exceeds the supported file size.');
        atomicText(this.googlePath(slot), sealed);
      }
      atomicText(this.storeFile, contents);
      this.googleSlot = slot;
      this.googleState = sealed ? 'ok' : 'none';
      this.legacyGoogle = null;
      this.pruneGoogleFiles();
      return;
    }

    // Preserve legacy plaintext on a locked device until migration succeeds.
    const out = this.legacyGoogle ? mergeGoogleData(base, this.legacyGoogle) : base;
    atomicText(this.storeFile, this.serializeWorkspace(out, this.googleSlot));
  }

  private serializeWorkspace(data: ControlAppData, slot: GoogleSlot): string {
    const hasSidecar = slot !== null || GOOGLE_FILES.some(file => fs.existsSync(path.join(this.dir, file)));
    const contents = JSON.stringify(hasSidecar ? { ...data, googleDataSlot: slot } : data);
    if (Buffer.byteLength(contents) > STORE_LIMIT) throw new Error('Workspace exceeds the supported file size.');
    return contents;
  }

  /**
   * Update the in-memory snapshot immediately and schedule one atomic disk
   * write. Returns true because the change is accepted; write failures are
   * logged and retried by the debounce timer.
   */
  save(data: ControlAppData): boolean {
    if (this.writeBlocked || !bounded(data) || !controlAppData(data)) return false;
    const taskCountChanged = data.tasks.length !== this.cache.tasks.length;
    this.cache = structuredClone(data);
    this.dirty = true;
    this.scheduleFlush(taskCountChanged);
    return true;
  }

  /** Commit before replacing the live snapshot so a failed bridge write changes neither. */
  saveDurably(change: SpazioDataChange): boolean {
    return this.commit({ ...this.cache, ...change });
  }

  commitGoogleChanges(data: ControlAppData): boolean {
    return this.commit(data, { requireGoogleEncryption: true });
  }

  commit(data: ControlAppData, { requireGoogleEncryption = false } = {}): boolean {
    if (this.writeBlocked || !bounded(data) || !controlAppData(data)) return false;
    try {
      const next = structuredClone(data);
      this.write(next, requireGoogleEncryption);
      this.cache = next;
      this.dirty = false;
      this.clearPendingFlush();
      return true;
    } catch (error) {
      console.error('Failed to commit app data:', error);
      return false;
    }
  }

  ensureBackupDir(): string {
    const dir = path.join(this.dir, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  /**
   * Replace the workspace with a backup. The current one is copied first; if
   * either write fails, the live data stays as it was. Google-derived records
   * are never written unencrypted, so the copy leaves them to the next sync.
   */
  restore(data: ControlAppData): boolean {
    if (this.writeBlocked || !bounded(data) || !controlAppData(data)) return false;
    try {
      const dir = this.ensureBackupDir();
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      atomicText(path.join(dir, `${SAFETY_COPY}${stamp}.json`), JSON.stringify(splitGoogleData(this.cache).base));
      if (!this.commit(data, { requireGoogleEncryption: true })) return false;
      this.pruneSafetyCopies(dir);
      return true;
    } catch (error) {
      console.error('Failed to restore a backup:', error);
      return false;
    }
  }

  private pruneSafetyCopies(dir: string): void {
    try {
      const copies = fs.readdirSync(dir).filter(name => name.startsWith(SAFETY_COPY)).sort();
      for (const name of copies.slice(0, -SAFETY_COPIES_KEPT)) fs.rmSync(path.join(dir, name), { force: true });
    } catch (error) {
      console.warn('Could not remove old safety copies:', error);
    }
  }

  private scheduleFlush(taskCountChanged = false): void {
    // Publish task additions/removals on the next timer turn. A subsequent
    // background save can update the pending snapshot but must not delay it.
    if (this.taskFlushPending) return;
    this.taskFlushPending = taskCountChanged;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, taskCountChanged ? 0 : SAVE_DEBOUNCE_MS);
    this.saveTimer.unref?.();

    // A constant stream of saves must still reach disk eventually.
    if (!this.maxWaitTimer) {
      this.maxWaitTimer = setTimeout(() => {
        this.maxWaitTimer = null;
        this.flush();
      }, SAVE_MAX_WAIT_MS);
      this.maxWaitTimer.unref?.();
    }
  }

  clearPendingFlush(): void {
    this.taskFlushPending = false;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.maxWaitTimer) {
      clearTimeout(this.maxWaitTimer);
      this.maxWaitTimer = null;
    }
  }

  /** Write the latest in-memory snapshot now. Safe to call repeatedly. */
  flush(): boolean {
    this.clearPendingFlush();
    if (!this.dirty) return true;
    try {
      this.ensureDir();
      this.write(this.cache);
      this.dirty = false;
      return true;
    } catch (err) {
      console.error('Failed to save store file:', err);
      // Keep the data dirty and try again later instead of losing the change.
      this.scheduleFlush();
      return false;
    }
  }

  /** Quit-path alias: writes synchronously before the process exits. */
  flushSync(): boolean {
    return this.flush();
  }

  get(): ControlAppData {
    return structuredClone(this.cache);
  }
}

export const localStore = new LocalStore();
