import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { atomicText, readText } from './safeFiles';
import { bounded } from './validation';
import { controlAppData } from './ipcModels';
import { ControlAppData } from '../src/types';
import type { SpazioDataChange } from '../src/types/spazio';
import { INITIAL_APP_DATA } from '../src/services/defaultData';
import { decodeStore } from './decodeStore';
import { DATA_DIR, legacyDataDir } from './platform';

const STORE_DIR = DATA_DIR;
const STORE_FILE = path.join(STORE_DIR, 'data.json');
/** Pre-rename data dir — copied over once for migration, never written again. */
const LEGACY_STORE_DIR = legacyDataDir();

/**
 * Disk writes are coalesced. The live state is always updated in memory, so
 * the UI never waits for the disk; bursts (timer ticks, activity samples,
 * drag-reorders, StrictMode double-invokes) collapse into one atomic rename.
 */
const SAVE_DEBOUNCE_MS = 1_500;
const SAVE_MAX_WAIT_MS = 30_000;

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

export class LocalStore {
  private cache: ControlAppData = INITIAL_APP_DATA;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;
  private writeBlocked = false;

  constructor() {
    this.ensureDir();
    this.load();
  }

  private ensureDir() {
    if (!fs.existsSync(STORE_DIR)) {
      try {
        fs.mkdirSync(STORE_DIR, { recursive: true });
      } catch (err) {
        console.error('Failed to create store directory:', err);
      }
      // One-time migration from the pre-rename data dir (data.json,
      // google-sync state, oauth, …). The legacy dir is left in place as a
      // backup and never read again once the new dir exists.
      try {
        if (fs.existsSync(LEGACY_STORE_DIR)) {
          copyDirRecursive(LEGACY_STORE_DIR, STORE_DIR);
          console.info('Migrated data directory from', LEGACY_STORE_DIR);
        }
      } catch (err) {
        console.warn('Failed to migrate legacy store directory:', err);
      }
    }
  }

  load(): ControlAppData {
    try {
      if (fs.existsSync(STORE_FILE)) {
        const parsed = decodeStore(JSON.parse(readText(STORE_FILE, 64 * 1024 * 1024)));
        if (!parsed) throw new Error('Invalid saved data.');
        this.cache = parsed;
        return this.cache;
      }
    } catch (err) {
      console.warn('Failed to load store file, preserving original:', err);
      // Never replace a malformed or newer-format snapshot with defaults.
      try { fs.renameSync(STORE_FILE, STORE_FILE + '.recovery-' + randomUUID()); }
      catch { this.writeBlocked = true; }

    }
    this.cache = structuredClone(INITIAL_APP_DATA);
    this.save(this.cache);
    this.flush();
    return this.cache;
  }

  /**
   * Update the in-memory snapshot immediately and schedule one atomic disk
   * write. Returns true because the change is accepted; write failures are
   * logged and retried by the debounce timer.
   */
  save(data: ControlAppData): boolean {
    if (this.writeBlocked || !bounded(data) || !controlAppData(data)) return false;
    this.cache = structuredClone(data);
    this.dirty = true;
    this.scheduleFlush();
    return true;
  }

  /** Commit before replacing the live snapshot so a failed bridge write changes neither. */
  saveDurably(change: SpazioDataChange): boolean {
    return this.commit({ ...this.cache, ...change });
  }

  commit(data: ControlAppData): boolean {
    if (this.writeBlocked || !bounded(data) || !controlAppData(data)) return false;
    try {
      const next = structuredClone(data);
      atomicText(STORE_FILE, JSON.stringify(next));
      this.cache = next;
      this.dirty = false;
      this.clearPendingFlush();
      return true;
    } catch (error) {
      console.error('Failed to commit app data:', error);
      return false;
    }
  }

  private scheduleFlush(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, SAVE_DEBOUNCE_MS);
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
      atomicText(STORE_FILE, JSON.stringify(this.cache));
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
