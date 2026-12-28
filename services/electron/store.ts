import * as fs from 'fs';
import * as path from 'path';
import { atomicText, readText } from './safeFiles';
import { bounded, isRecord } from './validation';
import { controlAppData, recoveryNotice } from './ipcModels';
import { ControlAppData } from '../../src/desktop/types';
import type { SpazioDataChange } from '../../src/desktop/types/spazio';
import { INITIAL_APP_DATA } from '../../src/desktop/services/defaultData';
import type { AffectedRecord, LoadFailure, LoadOutcome, RecoveryNotice, SaveProblem, StoreCopy, StoreHealth } from '../../src/desktop/types/storeHealth';
import { decodeStore, repairStore, repairWorkspace, type Rejected } from './decodeStore';
import { PREVIOUS_FILE, STORE_LIMIT, backupDir, findCopies, googleCopyOf, listCopies, pruneCopies, readCopy, stamp } from './storeCopies';
import { DATA_DIR, legacyDataDir } from './platform';
import type { Cipher } from './google/credentials';
import { hasSyncedGoogleData, isEmptyWorkspace, isSidecar, mergeGoogleData, minimizeStoredEvents, sidecarIsEmpty, splitGoogleData, type GoogleSidecar } from './googleLocalData';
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
const DAILY_COPIES_KEPT = 7;
const UPDATE_COPIES_KEPT = 3;
/**
 * Written only once a format older versions cannot read is introduced. A file
 * without it is format 1, which keeps downgrades to 1.1.0 possible.
 */
const STORE_FORMAT = 1;
const RECOVERY_FILE = 'recovery-pending.json';
const UNSAVED_FILE = 'unsaved.json';
const GOOGLE_FILES = ['google-data.json', 'google-data-next.json'] as const;
type GoogleSlot = 0 | 1 | null;
/** `linksKept`: Google no longer sees the missing items as deleted by the user. */
type PendingRecovery = RecoveryNotice & { linksKept: boolean };

class StoreSizeError extends Error {}
class EncryptionUnavailableError extends Error {}

function describe(rejected: Rejected[]): AffectedRecord[] {
  return rejected.slice(0, 20).map(({ kind, label }) => label ? { kind, label } : { kind });
}

function diskProblem(error: unknown): SaveProblem {
  if (error instanceof StoreSizeError) return { reason: 'size' };
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === 'ENOSPC' || code === 'EDQUOT') return { reason: 'full' };
  return { reason: code === 'EACCES' || code === 'EPERM' || code === 'EROFS' ? 'denied' : 'disk' };
}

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
  /** A copy was restored; the window still holds the old data until it reloads. */
  private awaitingReload = false;
  private outcome: LoadOutcome = 'ok';
  private failure: LoadFailure | undefined;
  private pending: PendingRecovery | null = null;
  private earlierFile = false;
  private diskFailure: SaveProblem | null = null;
  private refused: SaveProblem | null = null;
  /** The last snapshot the window sent, including records that were refused. */
  private lastInput: unknown = null;
  private copyDay: string | null = null;
  private lastHealth = '';
  private keptUnsaved = '';
  onHealthChange: ((health: StoreHealth) => void) | null = null;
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
    this.clearPendingFlush();
    this.dirty = false;
    this.writeBlocked = false;
    this.awaitingReload = false;
    this.failure = undefined;
    this.earlierFile = false;
    this.googleSlot = null;
    this.googleState = 'pending';
    this.legacyGoogle = null;
    this.pending = this.readPending();
    let text: string;
    try {
      if (!fs.lstatSync(this.dir).isDirectory()) throw new Error('Expected a folder.');
      if (!fs.lstatSync(this.storeFile, { throwIfNoEntry: false })) {
        // A missing file is a new user only if nothing else was ever saved here.
        const usedBefore = this.pending || findCopies(this.dir).length > 0 || this.anyGoogleFile();
        return usedBefore ? this.fail('missing') : this.startFresh();
      }
      text = readText(this.storeFile, STORE_LIMIT);
    } catch (error) {
      console.warn('Could not read the workspace; it was left in place:', error);
      return this.fail('unreadable');
    }
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return this.fail('damaged'); }
    if (!isRecord(raw)) return this.fail('damaged');
    const { googleDataSlot, formatVersion, ...workspace } = raw;
    if (typeof formatVersion === 'number' && formatVersion > STORE_FORMAT) return this.fail('newer');
    this.googleSlot = googleDataSlot === null || googleDataSlot === 0 || googleDataSlot === 1
      ? googleDataSlot : this.newestGoogleSlot();

    const strict = decodeStore(structuredClone(workspace));
    if (strict) {
      this.adopt(strict);
      this.outcome = 'ok';
      this.earlierFile = isEmptyWorkspace(strict) && !this.pending &&
        listCopies(this.dir, false).some(copy => copy.id.startsWith('data.json.recovery-'));
      return this.cache;
    }
    const repaired = repairStore(workspace);
    // Opening without a whole collection would look like an empty app.
    if (!repaired || repaired.lost) return this.fail('damaged');
    try {
      this.setAside();
      this.writePending({ reason: 'repaired', rejected: repaired.rejected });
    } catch (error) {
      console.warn('Could not keep the damaged workspace safe, so it was not opened:', error);
      return this.fail('unreadable');
    }
    this.adopt(repaired.data);
    this.outcome = 'repaired';
    this.dirty = true;
    this.scheduleFlush();
    return this.cache;
  }

  private adopt(data: ControlAppData): void {
    this.cache = minimizeStoredEvents(data);
    const { sidecar } = splitGoogleData(this.cache);
    this.legacyGoogle = sidecarIsEmpty(sidecar) ? null : sidecar;
  }

  private startFresh(): ControlAppData {
    this.outcome = 'fresh';
    this.cache = structuredClone(INITIAL_APP_DATA);
    this.save(this.cache);
    this.flush();
    return this.cache;
  }

  /** Nothing is written, and nothing on disk is moved, until the person chooses what to do. */
  private fail(failure: LoadFailure): ControlAppData {
    this.outcome = 'failed';
    this.failure = failure;
    this.writeBlocked = true;
    this.cache = structuredClone(INITIAL_APP_DATA);
    console.warn(`The workspace could not be opened (${failure}); its files were not changed.`);
    return this.cache;
  }

  private anyGoogleFile(): boolean {
    return GOOGLE_FILES.some(file => fs.existsSync(path.join(this.dir, file)));
  }

  private newestGoogleSlot(): GoogleSlot {
    const slots = ([0, 1] as const).filter(slot => fs.existsSync(this.googlePath(slot)))
      .sort((a, b) => fs.statSync(this.googlePath(b)).mtimeMs - fs.statSync(this.googlePath(a)).mtimeMs);
    return slots[0] ?? null;
  }

  // ── Recovery ─────────────────────────────────────────────────────────────

  private readPending(): PendingRecovery | null {
    const file = path.join(this.dir, RECOVERY_FILE);
    try {
      if (!fs.lstatSync(file, { throwIfNoEntry: false })) return null;
      const { linksKept, ...notice } = JSON.parse(readText(file)) as PendingRecovery;
      if (recoveryNotice(notice)) return { ...notice, linksKept: linksKept === true };
    } catch { /* An unreadable note still means a recovery was never confirmed. */ }
    return { at: new Date().toISOString(), reason: 'repaired', count: 0, records: [], linksKept: false };
  }

  private writePending(notice: { reason: RecoveryNotice['reason']; rejected: Rejected[]; from?: string }): void {
    const pending: PendingRecovery = {
      at: new Date().toISOString(), reason: notice.reason,
      count: notice.rejected.length, records: describe(notice.rejected), linksKept: false,
    };
    if (notice.from) pending.from = notice.from;
    atomicText(path.join(this.dir, RECOVERY_FILE), JSON.stringify(pending), true);
    this.pending = pending;
  }

  private rewritePending(): void {
    const file = path.join(this.dir, RECOVERY_FILE);
    try {
      if (this.pending) atomicText(file, JSON.stringify(this.pending), true);
      else fs.rmSync(file, { force: true });
    } catch { /* A leftover note only makes the next launch ask again. */ }
  }

  /** Keep the files on disk exactly as they are before something replaces them. */
  private setAside(): void {
    const slot = this.googleSlot ?? this.newestGoogleSlot();
    const hasStore = fs.existsSync(this.storeFile);
    if (!hasStore && slot === null) return;
    const file = path.join(this.ensureBackupDir(), `set-aside-${stamp()}.json`);
    if (hasStore) {
      fs.copyFileSync(this.storeFile, file, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(file, 0o600);
    }
    if (slot !== null && fs.existsSync(this.googlePath(slot))) fs.copyFileSync(this.googlePath(slot), googleCopyOf(file));
    pruneCopies(this.dir, 'set-aside-', SAFETY_COPIES_KEPT);
  }

  /** Sync and automatic sessions wait while this is true. */
  get paused(): boolean {
    return this.outcome === 'failed' || this.pending !== null || this.awaitingReload;
  }

  get needsLinkCheck(): boolean {
    return this.outcome !== 'failed' && this.pending !== null && !this.pending.linksKept;
  }

  /** Google was told that items missing after a recovery were not deleted by the user. */
  markLinksKept(): boolean {
    if (!this.pending) return true;
    try {
      const next = { ...this.pending, linksKept: true };
      atomicText(path.join(this.dir, RECOVERY_FILE), JSON.stringify(next), true);
      this.pending = next;
      return true;
    } catch (error) {
      console.warn('Could not record the recovery state:', error);
      return false;
    }
  }

  confirmRecovery(): boolean {
    if (this.outcome === 'failed' || this.needsLinkCheck) return false;
    try { fs.rmSync(path.join(this.dir, RECOVERY_FILE), { force: true }); } catch { return false; }
    this.pending = null;
    this.outcome = 'ok';
    this.emitHealth();
    return true;
  }

  get problem(): SaveProblem | undefined {
    if (this.writeBlocked) return { reason: 'blocked' };
    return this.diskFailure ?? this.refused ?? undefined;
  }

  get health(): StoreHealth {
    const health: StoreHealth = { outcome: this.outcome, earlierFile: this.earlierFile };
    if (this.failure) health.failure = this.failure;
    if (this.pending) {
      const { linksKept: _linksKept, ...notice } = this.pending;
      void _linksKept;
      health.recovery = notice;
    }
    const problem = this.problem;
    if (problem) health.problem = problem;
    return health;
  }

  private emitHealth(): void {
    const text = JSON.stringify(this.health);
    if (text === this.lastHealth) return;
    this.lastHealth = text;
    this.onHealthChange?.(this.health);
  }

  copies(): StoreCopy[] {
    return listCopies(this.dir, this.outcome === 'failed');
  }

  /** Read the files again, for example after a disk was reconnected. */
  retry(): StoreHealth {
    if (this.outcome === 'failed') {
      this.load();
      if (this.cipher) this.unlock(this.cipher);
      this.emitHealth();
    }
    return this.health;
  }

  /** Replace the workspace with one of the listed copies, keeping the current files. */
  restoreCopy(id: string): boolean {
    const copy = readCopy(this.dir, id);
    if (!copy) return false;
    let data: ControlAppData = { ...copy.data, activeSession: null };
    const googleFile = googleCopyOf(copy.file);
    if (copy.file !== this.storeFile && this.cipher && fs.existsSync(googleFile)) {
      try {
        const opened = open(this.cipher, readText(googleFile, STORE_LIMIT));
        if (opened.status === 'ok' && isSidecar(opened.value)) {
          const repaired = repairWorkspace(mergeGoogleData(data, opened.value));
          if (repaired) data = repaired.data;
        }
      } catch { /* The next sync brings Google items back. */ }
    }
    // Deletions queued when the copy was made must not run again.
    delete data.googleTaskDeletions;
    delete data.googleTaskCalendarDeletions;
    delete data.obsidianNoteArchive;
    return this.replaceWorkspace(data, { reason: 'restored', rejected: copy.rejected, from: copy.savedAt });
  }

  startEmpty(): boolean {
    return this.replaceWorkspace(structuredClone(INITIAL_APP_DATA), { reason: 'empty', rejected: [] });
  }

  private replaceWorkspace(data: ControlAppData, notice: Parameters<LocalStore['writePending']>[0]): boolean {
    const before = { googleState: this.googleState, googleSlot: this.googleSlot, legacyGoogle: this.legacyGoogle, pending: this.pending };
    try {
      if (!bounded(data) || !controlAppData(data)) return false;
      this.setAside();
      this.writePending(notice);
      if (this.googleState !== 'locked') this.googleState = this.cipher ? 'none' : 'pending';
      this.googleSlot ??= this.newestGoogleSlot();
      this.legacyGoogle = null;
      this.write(data);
    } catch (error) {
      console.error('Could not replace the workspace:', error);
      Object.assign(this, before);
      this.rewritePending();
      this.diskFailure = diskProblem(error);
      this.emitHealth();
      return false;
    }
    this.clearPendingFlush();
    this.cache = data;
    this.dirty = false;
    this.writeBlocked = false;
    this.failure = undefined;
    this.earlierFile = false;
    this.refused = null;
    this.diskFailure = null;
    this.lastInput = null;
    this.outcome = notice.reason === 'restored' ? 'restored' : 'repaired';
    this.awaitingReload = true;
    this.emitHealth();
    return true;
  }

  /** The window has read the current data, so its saves can be trusted again. */
  readByWindow(): ControlAppData | null {
    if (this.outcome === 'failed') return null;
    this.awaitingReload = false;
    return this.get();
  }

  // ── Automatic copies ─────────────────────────────────────────────────────

  /** Called once per launch, before anything new is written. */
  makeLaunchCopies(version: string): void {
    if (this.outcome === 'failed') return;
    try {
      this.copyDay = '';
      if (isEmptyWorkspace(this.cache)) return;
      const update = path.join(this.ensureBackupDir(), `before-update-${version.replace(/[^\w.-]/g, '_')}.json`);
      if (!fs.existsSync(update)) {
        this.writeCopy(update);
        pruneCopies(this.dir, 'before-update-', UPDATE_COPIES_KEPT);
      }
      this.writeCopy(path.join(this.dir, PREVIOUS_FILE));
      this.dailyCopy();
    } catch (error) {
      console.warn('Could not make the launch copies:', error);
    }
  }

  private dailyCopy(): void {
    const now = new Date();
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
    if (this.copyDay === null || this.copyDay === day || isEmptyWorkspace(this.cache)) return;
    const file = path.join(this.ensureBackupDir(), `auto-${day}.json`);
    if (!fs.existsSync(file)) {
      this.writeCopy(file);
      pruneCopies(this.dir, 'auto-', DAILY_COPIES_KEPT);
    }
    this.copyDay = day;
  }

  /** Write a copy and read it back, so an unusable one never counts as a backup. */
  private writeCopy(file: string): void {
    const google = this.googleState === 'ok' && this.googleSlot !== null ? this.googlePath(this.googleSlot) : null;
    if (google && fs.existsSync(google)) atomicText(googleCopyOf(file), readText(google, STORE_LIMIT), true);
    else fs.rmSync(googleCopyOf(file), { force: true });
    atomicText(file, JSON.stringify(splitGoogleData(this.cache).base), true);
    if (!decodeStore(JSON.parse(readText(file, STORE_LIMIT)))) {
      fs.rmSync(file, { force: true });
      throw new Error('The copy could not be read back.');
    }
  }

  /**
   * Attach the OS cipher (after app ready) and bring in encrypted Google data.
   * The cipher is only touched when Google data exists, so devices without
   * Google sync never see a Keychain prompt.
   */
  unlock(cipher: Cipher): GoogleDataState {
    this.cipher = cipher;
    if (this.outcome === 'failed') return this.googleState;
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
          if (this.adoptRepairedGoogle(merged)) return this.googleState;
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

  /** One damaged Google record must not lock all the others. */
  private adoptRepairedGoogle(merged: ControlAppData): boolean {
    const repaired = repairWorkspace(merged);
    if (!repaired || repaired.lost) return false;
    this.setAside();
    this.writePending({ reason: 'repaired', rejected: repaired.rejected });
    this.cache = minimizeStoredEvents(repaired.data);
    this.outcome = 'repaired';
    this.googleState = 'ok';
    this.dirty = true;
    this.flush();
    return true;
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
    return this.pruneGoogleFiles() && this.removeGoogleCopies();
  }

  /** Removing Google data from this device also removes it from the copies. */
  private removeGoogleCopies(): boolean {
    try {
      const folder = backupDir(this.dir);
      const files = fs.existsSync(folder) ? fs.readdirSync(folder).filter(name => name.endsWith('.google.json')).map(name => path.join(folder, name)) : [];
      for (const file of [...files, path.join(this.dir, googleCopyOf(PREVIOUS_FILE))]) fs.rmSync(file, { force: true });
      return true;
    } catch (error) {
      console.warn('Could not remove Google data from the copies:', error);
      return false;
    }
  }

  private write(data: ControlAppData, requireGoogleEncryption = false): void {
    const { base, sidecar } = splitGoogleData(data);
    const hasGoogle = !sidecarIsEmpty(sidecar);
    const canWriteGoogle = this.googleState === 'ok' || this.googleState === 'none';
    const sealed = hasGoogle && canWriteGoogle && this.cipher ? seal(this.cipher, sidecar) : null;
    if (hasGoogle && !sealed) {
      if (canWriteGoogle) this.blockGoogleData('locked');
      if (requireGoogleEncryption) throw new EncryptionUnavailableError('Google data encryption is unavailable.');
    }

    // The base file selects the committed sidecar. A failed base rename leaves
    // the previous slot authoritative, including on restart.
    if (sealed || (!hasGoogle && canWriteGoogle)) {
      const slot = sealed ? (this.googleSlot === 0 ? 1 : 0) : null;
      const contents = this.serializeWorkspace(base, slot);
      if (sealed && slot !== null) {
        if (Buffer.byteLength(sealed) > STORE_LIMIT) throw new StoreSizeError('Google data exceeds the supported file size.');
        atomicText(this.googlePath(slot), sealed, true);
      }
      atomicText(this.storeFile, contents, true);
      this.googleSlot = slot;
      this.googleState = sealed ? 'ok' : 'none';
      this.legacyGoogle = null;
      this.pruneGoogleFiles();
      return;
    }

    // Preserve legacy plaintext on a locked device until migration succeeds.
    const out = this.legacyGoogle ? mergeGoogleData(base, this.legacyGoogle) : base;
    atomicText(this.storeFile, this.serializeWorkspace(out, this.googleSlot), true);
  }

  private serializeWorkspace(data: ControlAppData, slot: GoogleSlot): string {
    const hasSidecar = slot !== null || GOOGLE_FILES.some(file => fs.existsSync(path.join(this.dir, file)));
    const contents = JSON.stringify(hasSidecar ? { ...data, googleDataSlot: slot } : data);
    if (Buffer.byteLength(contents) > STORE_LIMIT) throw new StoreSizeError('Workspace exceeds the supported file size.');
    return contents;
  }

  /**
   * Check a snapshot before it is saved. Records that fail are left at their
   * last saved version and reported; they never stop the rest from being saved.
   */
  private accept(input: unknown): ControlAppData | null {
    if (this.writeBlocked || this.awaitingReload) return null;
    this.lastInput = input;
    if (!isRecord(input) || !bounded(input)) {
      this.refused = { reason: 'size' };
      this.emitHealth();
      return null;
    }
    if (controlAppData(input)) {
      if (this.refused) this.removeUnsaved();
      this.refused = null;
      return input;
    }
    const repaired = repairWorkspace(input, this.cache);
    this.refused = { reason: 'invalid', records: describe(repaired?.rejected ?? []) };
    if (repaired) this.keepUnsaved(repaired.rejected);
    return repaired?.data ?? null;
  }

  /** The refused versions stay on disk too, in case the app closes before they are fixed. */
  private keepUnsaved(rejected: Rejected[]): void {
    const text = JSON.stringify(rejected);
    if (text === this.keptUnsaved) return;
    this.keptUnsaved = text;
    try {
      const file = path.join(this.ensureBackupDir(), UNSAVED_FILE);
      const entries = (google: boolean) => rejected.filter(item => item.google === google).map(({ kind, id, value }) => ({ kind, id, value }));
      atomicText(file, JSON.stringify({ savedAt: new Date().toISOString(), records: entries(false) }));
      const google = entries(true);
      const sealed = google.length && this.cipher ? seal(this.cipher, google) : null;
      if (sealed) atomicText(googleCopyOf(file), sealed);
    } catch (error) {
      console.warn('Could not keep the refused records:', error);
    }
  }

  private removeUnsaved(): void {
    this.keptUnsaved = '';
    try {
      const file = path.join(backupDir(this.dir), UNSAVED_FILE);
      for (const name of [file, googleCopyOf(file)]) fs.rmSync(name, { force: true });
    } catch { /* An old copy of refused records does no harm. */ }
  }

  /** Everything the window last sent, for a manual backup when saving fails. */
  exportSnapshot(): string {
    return JSON.stringify(this.lastInput ?? this.cache, null, 2);
  }

  /**
   * Update the in-memory snapshot immediately and schedule one atomic disk
   * write. Returns true when the change is accepted; `problem` says whether
   * part of it was refused or a write failed. Failed writes are retried.
   */
  save(input: unknown): boolean {
    const data = this.accept(input);
    if (!data) { this.emitHealth(); return false; }
    const taskCountChanged = data.tasks.length !== this.cache.tasks.length;
    this.cache = structuredClone(data);
    this.dirty = true;
    this.scheduleFlush(taskCountChanged);
    this.emitHealth();
    return true;
  }

  get hasUnwrittenChanges(): boolean {
    return this.dirty;
  }

  /** Commit before replacing the live snapshot so a failed bridge write changes neither. */
  saveDurably(change: SpazioDataChange): boolean {
    return this.commit({ ...this.cache, ...change });
  }

  /**
   * Incoming Google changes are saved completely or not at all. Sync would
   * otherwise treat a refused item as saved, and later as deleted by the user.
   */
  commitGoogleChanges(data: unknown): boolean {
    if (isRecord(data) && bounded(data) && !controlAppData(data) &&
      repairWorkspace(data, this.cache)?.rejected.some(item => item.google)) return false;
    return this.commit(data, { requireGoogleEncryption: true });
  }

  commit(input: unknown, { requireGoogleEncryption = false } = {}): boolean {
    const data = this.accept(input);
    if (!data) return false;
    try {
      const next = structuredClone(data);
      this.write(next, requireGoogleEncryption);
      this.cache = next;
      this.dirty = false;
      this.clearPendingFlush();
      this.diskFailure = null;
      return true;
    } catch (error) {
      console.error('Failed to commit app data:', error);
      if (!(error instanceof EncryptionUnavailableError)) this.diskFailure = diskProblem(error);
      return false;
    } finally {
      this.emitHealth();
    }
  }

  ensureBackupDir(): string {
    const dir = backupDir(this.dir);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  /**
   * Replace the workspace with a backup. The current one is copied first; if
   * either write fails, the live data stays as it was. Google-derived records
   * are never written unencrypted, so the copy leaves them to the next sync.
   */
  restore(data: ControlAppData): boolean {
    if (this.writeBlocked || this.awaitingReload || !bounded(data) || !controlAppData(data)) return false;
    try {
      const dir = this.ensureBackupDir();
      atomicText(path.join(dir, `${SAFETY_COPY}${stamp()}.json`), JSON.stringify(splitGoogleData(this.cache).base));
      if (!this.commit(data, { requireGoogleEncryption: true })) return false;
      pruneCopies(this.dir, SAFETY_COPY, SAFETY_COPIES_KEPT);
      return true;
    } catch (error) {
      console.error('Failed to restore a backup:', error);
      return false;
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
      this.diskFailure = null;
      this.emitHealth();
      try { this.dailyCopy(); } catch (error) { console.warn('Could not make the daily copy:', error); }
      return true;
    } catch (err) {
      console.error('Failed to save store file:', err);
      this.diskFailure = diskProblem(err);
      this.emitHealth();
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
