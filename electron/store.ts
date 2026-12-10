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
import type { Cipher } from './google/credentials';
import { hasSyncedGoogleData, isSidecar, mergeGoogleData, minimizeStoredEvents, sidecarIsEmpty, splitGoogleData, type GoogleSidecar } from './googleLocalData';
import { open, seal } from './secureJson';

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
  private dirty = false;
  private writeBlocked = false;
  private cipher: Cipher | null = null;
  private googleState: GoogleDataState = 'pending';
  /** Google records found in plaintext data.json at load, kept verbatim until migrated. */
  private legacyGoogle: GoogleSidecar | null = null;
  private readonly storeFile: string;
  readonly googleFile: string;

  constructor(private readonly dir: string = STORE_DIR) {
    this.storeFile = path.join(dir, 'data.json');
    this.googleFile = path.join(dir, 'google-data.json');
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
        const parsed = decodeStore(JSON.parse(readText(this.storeFile, 64 * 1024 * 1024)));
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
    if (fs.existsSync(this.googleFile)) {
      let opened;
      try { opened = open(cipher, readText(this.googleFile, 64 * 1024 * 1024)); } catch { opened = { status: 'unreadable' as const }; }
      if (opened.status === 'ok' && isSidecar(opened.value)) {
        // google-data.json is written before data.json, so it is authoritative.
        const merged = mergeGoogleData(splitGoogleData(this.cache).base, opened.value);
        if (bounded(merged) && controlAppData(merged)) {
          const migrated = this.legacyGoogle !== null;
          this.cache = minimizeStoredEvents(merged);
          this.legacyGoogle = null;
          this.googleState = 'ok';
          if (migrated) { this.dirty = true; this.flush(); }
          return this.googleState;
        }
      }
      this.googleState = opened.status === 'locked' ? 'locked' : 'unreadable';
      console.warn(`Google data on this device is ${this.googleState}; it will not be changed.`);
      return this.googleState;
    }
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

  /**
   * Delete the encrypted Google data file, for "remove Google data from this
   * device". Call after the synced Google records were removed. Task titles
   * copied into session history or notes are re-saved encrypted.
   */
  discardGoogleData(): boolean {
    if (hasSyncedGoogleData(this.cache)) return false;
    try { fs.rmSync(this.googleFile, { force: true }); } catch { return false; }
    this.legacyGoogle = null;
    this.googleState = this.cipher ? 'none' : 'pending';
    this.dirty = true;
    return this.flush();
  }

  /** Write the workspace, keeping Google-derived records out of plaintext. */
  private write(data: ControlAppData, requireGoogleEncryption = false): void {
    const { base, sidecar } = splitGoogleData(data);
    const protectedState = this.googleState === 'ok' || this.googleState === 'none';
    if (protectedState && this.cipher) {
      if (!sidecarIsEmpty(sidecar)) {
        const sealed = seal(this.cipher, sidecar);
        if (sealed) {
          atomicText(this.googleFile, sealed);
          this.googleState = 'ok';
        } else {
          // Encryption stopped working: keep the last encrypted copy, write nothing new.
          this.googleState = 'locked';
          const error = 'Google data was not saved because the operating system could not encrypt it.';
          if (requireGoogleEncryption) throw new Error(error);
          console.warn(error);
        }
      } else if (fs.existsSync(this.googleFile)) {
        fs.rmSync(this.googleFile, { force: true });
        this.googleState = 'none';
      }
      atomicText(this.storeFile, JSON.stringify(base));
      return;
    }
    if (requireGoogleEncryption && !sidecarIsEmpty(sidecar)) {
      throw new Error('Google data encryption is unavailable.');
    }
    // pending / locked / unreadable: never add Google data to plaintext.
    // Pre-existing plaintext records are written back unchanged so nothing is lost.
    const out = this.legacyGoogle ? mergeGoogleData(base, this.legacyGoogle) : base;
    atomicText(this.storeFile, JSON.stringify(out));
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
