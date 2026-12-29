import { atomicText as atomicWriteFile, vaultChild, readText, selectVault, openableVaultPath } from './safeFiles';
import { isSameNote, readNoteRecords, saveNoteRecords, type NoteRecords } from './noteRecords';
import { CHECKBOX_RE, newTaskNote, readFrontmatter, splitTaskText, updateTaskNote, type TaskNote } from './taskNote';
import { dialog, BrowserWindow, shell } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import {
  TaskItem,
  StudyMode,
  ObsidianConfig,
  ObsidianSyncResult,
  ObsidianTaskFile,
  TasksMdReadResult,
} from '../../src/desktop/types';
import { formatDateSuffix, hasDateSuffix, stripDateSuffix } from '../../src/desktop/services/taskTitles';
import { buildNoteMarkdown, noteFileName } from '../../src/desktop/services/notes';
import type { Note, NoteFolder } from '../../src/desktop/types';
import { APP_PLATFORM_LABEL } from './platform';

export function sanitizeFilename(name: string): string {
  return name
    .replace(/[/\\?%*:|"<>#^[\]]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatDate(isoString?: string): string {
  if (!isoString) return '';
  try {
    const d = new Date(isoString);
    return d.toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoString;
  }
}

/**
 * Stable task id derived from a note's filename. Used for hand-made notes
 * that have no frontmatter id, so imports match across runs and GC can
 * recognize the file again after a rename.
 * NOTE: identical logic lives in src/services/obsidian.ts — keep in sync.
 */
export function taskIdFromFileName(fileName: string): string {
  const slug = fileName
    .replace(/\.md$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  let h = 5381;
  for (let i = 0; i < fileName.length; i++) {
    h = ((h << 5) + h + fileName.charCodeAt(i)) >>> 0;
  }
  return `task-md-${slug || 'note'}-${h.toString(36)}`;
}

// ── Folder layout ───────────────────────────────────────────────────────────
// Tasks live at <vault>/Control/<folderName>/ (default "Tasks"), as a sibling
// of Control/Templates and Control/Days. Older builds wrote to
// <vault>/<folderName> (default "Control Tasks"); those notes are migrated
// into the Control folder on first use.

export function sanitizeFolderLeaf(name: string): string {
  const clean = sanitizeFilename(name).replace(/\.+/g, '-').trim();
  if (!clean || clean === '.' || clean === '..') return 'Tasks';
  return clean.slice(0, 80);
}


export function resolveTasksFolder(config: ObsidianConfig): string {  const vault = (config.vaultPath || '').trim().replace(/\/+$/, '');
  if (!vault) return '';
  const rawLeaf = (config.folderName || '').trim();
  const leaf = !rawLeaf || rawLeaf === 'Control Tasks' ? 'Tasks' : sanitizeFolderLeaf(rawLeaf);
  if (path.basename(vault) === leaf) return vaultChild(vault);
  const resolved = vaultChild(vault, 'Control', leaf);
  if (!resolved.startsWith(path.resolve(vault) + path.sep)) return path.resolve(vault, 'Control', 'Tasks');
  return resolved;
}

function legacyCandidateFolders(config: ObsidianConfig, targetDir: string): Array<{ dir: string; isAppDefault: boolean }> {
  const vault = (config.vaultPath || '').trim().replace(/\/+$/, '');
  if (!vault) return [];
  const rawLeaf = sanitizeFolderLeaf((config.folderName || '').trim());
  const candidates = new Map<string, boolean>();
  candidates.set(vaultChild(vault, 'Control Tasks'), true); // created by older builds
  const custom = rawLeaf && rawLeaf !== 'Tasks' ? vaultChild(vault, rawLeaf) : '';
  if (custom && custom.startsWith(path.resolve(vault) + path.sep) && custom !== vaultChild(vault, 'Control Tasks')) {
    candidates.set(custom, false);
  }
  return Array.from(candidates, ([dir, isAppDefault]) => ({ dir, isAppDefault })).filter(
    (c) => c.dir !== targetDir && c.dir !== vault
  );
}

/**
 * Move notes from the old flat vault folders into <vault>/Control/<folderName>,
 * then drop the old folder if it is empty. The app-created default folder
 * ("Control Tasks") is moved wholesale; custom folders only yield files that
 * carry Control frontmatter, so unrelated user folders stay untouched.
 */
function migrateLegacyFolders(config: ObsidianConfig, targetDir: string): void {
  for (const { dir: legacy, isAppDefault } of legacyCandidateFolders(config, targetDir)) {
    try {
      if (!fs.existsSync(legacy)) continue;
      let stat: fs.Stats | null = null;
      try { stat = fs.statSync(legacy); } catch { continue; }
      if (!stat.isDirectory()) continue;
      const files = fs.readdirSync(legacy);
      for (const f of files) {
        const src = path.join(legacy, f);
        try {
          let s: fs.Stats | null = null;
          try { s = fs.lstatSync(src); } catch { continue; }
          if (!s.isFile()) continue;
          if (!f.toLowerCase().endsWith('.md')) continue;
          if (!isAppDefault) {
            if (!f.toLowerCase().endsWith('.md')) continue;
            const head = readText(src).slice(0, 2000);
            if (!head.includes('control/task') && !head.includes('control/index')) continue;
          }
          const dest = path.join(targetDir, f);
          if (fs.existsSync(dest)) continue;
          fs.renameSync(src, dest);
        } catch (err) {
          console.warn(`Could not migrate legacy task note ${src}:`, err);
        }
      }
      if (fs.readdirSync(legacy).length === 0) {
        fs.rmdirSync(legacy);
      }
    } catch (err) {
      console.warn(`Could not migrate legacy tasks folder ${legacy}:`, err);
    }
  }
}

function prepareTasksDir(config: ObsidianConfig): string | null {
  const targetDir = resolveTasksFolder(config);
  if (!targetDir) return null;
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  migrateLegacyFolders(config, targetDir);
  return targetDir;
}

// ── Archive for the notes of deleted tasks ──────────────────────────────────
const ARCHIVE_FOLDER = 'Archive';

/** A subfolder, which neither the import nor the folder watcher reads. */
function archiveDir(tasksDir: string): string {
  const dir = path.join(tasksDir, ARCHIVE_FOLDER);
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error('The Archive folder in your vault is not an ordinary folder.');
  return dir;
}

/** Move a note without ever replacing another one. */
function moveNote(file: string, folder: string): string | null {
  try {
    fs.mkdirSync(folder, { recursive: true });
    const name = path.basename(file, path.extname(file));
    let target = path.join(folder, `${name}.md`);
    for (let copy = 2; fs.existsSync(target); copy++) target = path.join(folder, `${name} ${copy}.md`);
    fs.renameSync(file, target);
    return target;
  } catch (err) {
    console.warn('Could not move a task note:', err);
    return null;
  }
}

/** Every task note in the folder. A renamed task can have left more than one behind. */
function taskNotes(dir: string): Array<{ id: string; file: string }> {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(name => name.toLowerCase().endsWith('.md')).flatMap(name => {
    const file = path.join(dir, name);
    try {
      if (!fs.lstatSync(file).isFile()) return [];
      const { data } = readFrontmatter(readText(file).slice(0, 3000));
      return data.type === 'control/index' ? [] : [{ id: data.id || taskIdFromFileName(name), file }];
    } catch { return []; }
  });
}

/** Returns the ids that need no further attempt. */
function archiveTaskNotes(tasksDir: string, ids: string[]): string[] {
  if (!ids.length) return [];
  const wanted = new Set(ids);
  const failed = new Set<string>();
  for (const { id, file } of taskNotes(tasksDir)) {
    if (wanted.has(id) && !moveNote(file, archiveDir(tasksDir))) failed.add(id);
  }
  return ids.filter(id => !failed.has(id));
}

function returnArchivedNotes(tasksDir: string, ids: Set<string>): Map<string, string> {
  const returned = new Map<string, string>();
  if (!ids.size) return returned;
  for (const { id, file } of taskNotes(archiveDir(tasksDir))) {
    if (!ids.has(id) || returned.has(id)) continue;
    const moved = moveNote(file, tasksDir);
    if (moved) returned.set(id, moved);
  }
  return returned;
}

// ── Which file belongs to which task ────────────────────────────────────────
interface NoteFile {
  name: string;
  /** Missing for a note that does not exist yet. */
  raw?: string;
}

const INDEX_NOTE = 'Control Tasks.md';
/** Names that the file system may treat as the same file. */
const nameKey = (name: string) => name.normalize('NFC').toLowerCase();

/** Preferred file names. Tasks with the same title are told apart by creation date, then by id. */
function noteNames(task: Pick<TaskItem, 'id' | 'createdAt'>, title: string): string[] {
  const base = (sanitizeFilename(title).slice(0, 70) || sanitizeFilename(task.id) || 'task').slice(0, 70);
  const suffix = hasDateSuffix(title) ? '' : formatDateSuffix(task.createdAt);
  const dated = suffix && `${base.slice(0, Math.max(0, 69 - suffix.length))} ${suffix}`.trim();
  const id = sanitizeFilename(task.id.slice(-6));
  return [base, ...(dated ? [dated] : []), `${base.slice(0, 58)}-${id}`,
    ...Array.from({ length: 20 }, (_, i) => `${base.slice(0, 54)}-${id}-${i + 2}`)].map(name => `${name}.md`);
}

/**
 * A task keeps the note that carries its id. A new note never takes the name of
 * an existing file, so two tasks with one title cannot end up in each other's.
 */
function assignNotes(dir: string, tasks: TaskItem[]): Map<string, NoteFile> {
  type Found = Required<NoteFile> & { title?: string; made: boolean; modified: number };
  const byId = new Map<string, Found[]>();
  const taken = new Set([nameKey(INDEX_NOTE)]);
  const unreadable = new Set<string>();
  const add = (name: string) => {
    taken.add(nameKey(name));
    if (!name.toLowerCase().endsWith('.md')) return;
    try {
      const file = path.join(dir, name);
      const raw = readText(file);
      const { data, body } = readFrontmatter(raw);
      if (data.type === 'control/index') return;
      const made = raw.slice(0, 1500).includes('control/task');
      const id = data.id || (made || body.split('\n').some(line => CHECKBOX_RE.test(line)) ? taskIdFromFileName(name) : undefined);
      if (!id) return;
      byId.set(id, [...(byId.get(id) ?? []), { name, raw, title: data.title, made, modified: fs.statSync(file).mtimeMs }]);
    } catch {
      unreadable.add(nameKey(name));
    }
  };
  for (const name of fs.readdirSync(dir).sort()) {
    add(name);
    const waiting = /^\.(.+\.md)\.icloud$/i.exec(name)?.[1];
    if (waiting) { taken.add(nameKey(waiting)); unreadable.add(nameKey(waiting)); }
  }
  // A deletion that was undone gets its note back, with whatever was written in it.
  const missing = new Set(tasks.map(task => task.id).filter(id => !byId.has(id)));
  for (const file of returnArchivedNotes(dir, missing).values()) add(path.basename(file));

  const files = new Map<string, NoteFile>();
  for (const task of tasks) {
    const names = noteNames(task, task.title);
    const wanted = new Set(names.map(nameKey));
    const found = byId.get(task.id) ?? [];
    // Older versions left a second note behind after a rename.
    const current = found.find(note => wanted.has(nameKey(note.name))) ?? found.sort((a, b) => b.modified - a.modified)[0];
    // This may be the task's own note. Writing a second one would split it.
    if (!current && names.some(name => unreadable.has(nameKey(name)))) continue;
    // The file follows a new title, unless the person chose the file name.
    const follows = current?.made && !wanted.has(nameKey(current.name)) &&
      noteNames(task, current.title ?? '').some(name => nameKey(name) === nameKey(current.name));
    if (current && !follows) {
      files.set(task.id, current);
      continue;
    }
    const name = names.find(option => !taken.has(nameKey(option)));
    if (!name) {
      if (current) files.set(task.id, current);
      continue;
    }
    if (current) {
      try {
        fs.renameSync(path.join(dir, current.name), path.join(dir, name));
      } catch (err) {
        console.warn('Could not rename a task note:', err);
        files.set(task.id, current);
        continue;
      }
      taken.delete(nameKey(current.name));
    }
    taken.add(nameKey(name));
    files.set(task.id, { name, raw: current?.raw });
  }
  return files;
}

export class ObsidianManager {
  private watcher: fs.FSWatcher | null = null;
  private watchingKey = '';
  private watchTimer: NodeJS.Timeout | null = null;
  private watchNotify: (() => void) | null = null;

  async selectDirectory(window?: BrowserWindow | null): Promise<{ canceled: boolean; filePaths: string[] }> {
    try {
      const options: Electron.OpenDialogOptions = {
        title: 'Select Obsidian Vault or Tasks Folder',
        buttonLabel: 'Choose Folder',
        properties: ['openDirectory', 'createDirectory'],
      };
      const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      return { canceled: result.canceled, filePaths: result.canceled ? [] : result.filePaths.map(selectVault) };
    } catch (err) {
      console.error('Error selecting directory:', err);
      return { canceled: true, filePaths: [] };
    }
  }

  async openPath(targetPath: string): Promise<{ success: boolean; error?: string }> {
    try {
      if (!openableVaultPath(targetPath)) return { success: false, error: 'Choose a markdown file or folder in the selected vault.' };
      if (fs.statSync(targetPath).isDirectory()) {
        // macOS treats some directories (including .app bundles) as launchable packages.
        shell.showItemInFolder(targetPath);
        return { success: true };
      }
      const errorMsg = await shell.openPath(targetPath);
      if (errorMsg) {
        return { success: false, error: errorMsg };
      }
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    }
  }

  // ── Two-way watch: notify renderer when any task note changes on disk ─────
  ensureWatching(config: ObsidianConfig | undefined, notify: () => void): void {
    if (!config || !config.enabled || !config.vaultPath || !config.vaultPath.trim()) {
      this.stopWatching();
      return;
    }
    const dir = resolveTasksFolder(config);
    if (!dir) {
      this.stopWatching();
      return;
    }
    try {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      migrateLegacyFolders(config, dir);
    } catch (err) {
      console.warn('Could not prepare tasks folder for watching:', err);
      return;
    }
    if (dir === this.watchingKey && this.watchNotify) {
      this.watchNotify = notify;
      return;
    }
    this.stopWatching();
    try {
      this.watcher = fs.watch(dir, (_event, filename) => {
        if (!filename || !filename.toString().toLowerCase().endsWith('.md')) return;
        if (this.watchTimer) clearTimeout(this.watchTimer);
        this.watchTimer = setTimeout(() => {
          this.watchTimer = null;
          this.watchNotify?.();
        }, 350);
      });
      this.watchingKey = dir;
      this.watchNotify = notify;
    } catch (err) {
      console.warn('Failed to watch tasks dir:', err);
    }
  }

  stopWatching(): void {
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        /* ignore */
      }
    }
    this.watcher = null;
    this.watchingKey = '';
    this.watchNotify = null;
    if (this.watchTimer) {
      clearTimeout(this.watchTimer);
      this.watchTimer = null;
    }
  }

  // ── Import: parse every task note back into structured entries ────────────
  async readTasks(config: ObsidianConfig): Promise<TasksMdReadResult> {
    try {
      const dir = resolveTasksFolder(config);
      if (!dir) {
        return { success: false, folder: '', tasks: [], error: 'No Obsidian vault or folder path selected.' };
      }
      if (!fs.existsSync(dir)) {
        // The folder is gone, which is not the same as every note being deleted.
        return { success: true, folder: dir, tasks: [], incomplete: true };
      }
      const out: ObsidianTaskFile[] = [];
      const records = readNoteRecords(dir);
      const contents = new Map<string, string>();
      const unread: NoteRecords = {};
      let incomplete = false;
      const lastSync = config.lastSyncedAt ? Date.parse(config.lastSyncedAt) : NaN;
      for (const f of fs.readdirSync(dir).sort()) {
        // iCloud leaves this in place of a note that is not on this computer.
        if (/^\..+\.md\.icloud$/i.test(f)) incomplete = true;
        if (!f.toLowerCase().endsWith('.md')) continue;
        const fp = path.join(dir, f);
        let raw: string;
        let modified: number;
        try {
          raw = readText(fp);
          modified = fs.statSync(fp).mtimeMs;
        } catch {
          incomplete = true;
          if (records[f] !== undefined) unread[f] = records[f];
          continue;
        }
        const { data, body } = readFrontmatter(raw);
        if (data.type === 'control/index') continue;

        let completed: boolean | null = null;
        let checkboxTitle = '';
        for (const line of body.split('\n')) {
          const m = CHECKBOX_RE.exec(line);
          if (m) {
            completed = m[2].toLowerCase() === 'x';
            checkboxTitle = splitTaskText(m[3]).title;
            break;
          }
        }
        const isAppNote = Boolean(data.id) || raw.slice(0, 1500).includes('control/task');
        if (completed === null && !isAppNote) continue; // unrelated note in the folder

        const title = checkboxTitle || splitTaskText(data.title || f.replace(/\.md$/i, '')).title;
        if (!title) continue;

        contents.set(f, raw);
        // Notes from before the records existed: only the last sync time can tell.
        const unchanged = isSameNote(records, f, raw) ?? modified <= lastSync;
        const orderNum = Number(data.order);
        out.push({
          id: data.id || undefined,
          fileName: f,
          unchanged: unchanged || undefined,
          title,
          completed: completed ?? data.status === 'completed',
          order: data.order !== undefined && data.order !== '' && Number.isFinite(orderNum) ? orderNum : undefined,
          modeName: data.mode || undefined,
          createdAt: data.created_at || undefined,
          completedAt: data.completed_at && data.completed_at !== 'null' ? data.completed_at : undefined,
        });
      }
      saveNoteRecords(dir, contents, unread);
      return { success: true, folder: dir, tasks: out, incomplete: incomplete || undefined };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Failed to read tasks from Obsidian:', err);
      return { success: false, folder: '', tasks: [], error: msg };
    }
  }

  // ── Export: write task notes + index, GC orphans, migrate legacy folder ───
  async syncTasks(
    tasks: TaskItem[],
    modes: StudyMode[],
    config: ObsidianConfig,
    deletedIds: string[] = [],
  ): Promise<ObsidianSyncResult> {
    try {
      const targetDir = prepareTasksDir(config);
      if (!targetDir) {
        return {
          success: false,
          syncedCount: 0,
          createdCount: 0,
          updatedCount: 0,
          folder: '',
          error: 'No Obsidian vault or folder path selected.',
        };
      }

      // Before writing: a new task may reuse the file name of a deleted one.
      const existingTasks = new Set(tasks.map(task => task.id));
      const archivedIds = archiveTaskNotes(targetDir, deletedIds.filter(id => !existingTasks.has(id)));

      const modeMap = new Map(modes.map((m) => [m.id, m]));
      const wantsIndividual = config.syncFormat === 'individual' || config.syncFormat === 'both';
      const wantsConsolidated = config.syncFormat === 'consolidated' || config.syncFormat === 'both';
      const tasksToSync = config.includeCompleted ? tasks : tasks.filter((t) => !t.completed);

      let createdCount = 0;
      let updatedCount = 0;

      const written = new Map<string, string>();
      const files = wantsIndividual ? assignNotes(targetDir, tasksToSync) : new Map<string, NoteFile>();
      for (const task of tasksToSync) {
        const file = files.get(task.id);
        if (!file) continue;
        const mode = task.modeId ? modeMap.get(task.modeId) : undefined;
        const modeName = mode?.name ?? 'Control';
        const note: TaskNote = {
          id: task.id,
          title: task.title,
          completed: task.completed,
          modeName: mode?.name,
          modeTag: sanitizeFilename(modeName).toLowerCase(),
          createdAt: task.createdAt,
          completedAt: task.completedAt,
          order: task.order,
          details: [
            `- **Mode**: ${modeName}`,
            `- **Interval**: ${task.workMinutes || mode?.workDuration || 25}m control / ${task.breakMinutes ?? mode?.breakDuration ?? 5}m break`,
            `- **Status**: ${task.completed ? '✅ Completed' : '⏳ In Progress'}`,
            `- **Created**: ${formatDate(task.createdAt)}`,
            ...(task.completedAt ? [`- **Completed At**: ${formatDate(task.completedAt)}`] : []),
            `- **Source**: Control for ${APP_PLATFORM_LABEL}`,
          ],
        };
        const content = file.raw === undefined ? newTaskNote(note) : updateTaskNote(file.raw, note);
        if (content !== file.raw) atomicWriteFile(path.join(targetDir, file.name), content);
        written.set(file.name, content);
        if (file.raw === undefined) createdCount++;
        else updatedCount++;
      }

      if (wantsIndividual) saveNoteRecords(targetDir, written, readNoteRecords(targetDir));

      // 2. Consolidated master note if requested
      if (wantsConsolidated) {
        const consolidatedFilePath = path.join(targetDir, INDEX_NOTE);
        const pendingTasks = tasks.filter((t) => !t.completed);
        const completedTasks = config.includeCompleted ? tasks.filter((t) => t.completed) : [];

        const nowFormatted = formatDate(new Date().toISOString());

        const masterLines = [
          '---',
          'title: "Control Tasks Backlog"',
          'type: control/index',
          `last_synced: ${JSON.stringify(new Date().toISOString())}`,
          'tags:',
          '  - control/index',
          '  - control/backlog',
          '---',
          '',
          '# 🎯 Control Tasks',
          '',
          `> Synchronized from **Control for ${APP_PLATFORM_LABEL}** on ${nowFormatted}.`,
          `> **${pendingTasks.length}** pending · **${completedTasks.length}** completed · **${pendingTasks.length + completedTasks.length}** total`,
          '',
          '## ⏳ Pending Tasks',
        ];

        if (pendingTasks.length === 0) {
          masterLines.push('_All tasks completed! Great work._');
        } else {
          for (const t of pendingTasks) {
            const mode = t.modeId ? modeMap.get(t.modeId) : undefined;
            const modeName = mode ? `(${mode.name})` : '';
            const file = files.get(t.id)?.name.replace(/\.md$/i, '');
            const link = file ? `[[${file}|${stripDateSuffix(t.title)}]]` : stripDateSuffix(t.title);
            masterLines.push(`- [ ] ${link} ${modeName} #task`);
          }
        }

        masterLines.push('', '## ✅ Completed Tasks');
        if (completedTasks.length === 0) {
          masterLines.push('_No completed tasks yet._');
        } else {
          for (const t of completedTasks) {
            const file = files.get(t.id)?.name.replace(/\.md$/i, '');
            const link = file ? `[[${file}|${stripDateSuffix(t.title)}]]` : stripDateSuffix(t.title);
            const compDate = t.completedAt ? `(done: ${formatDate(t.completedAt)})` : '';
            masterLines.push(`- [x] ${link} ${compDate} #task`);
          }
        }

        masterLines.push('');
        atomicWriteFile(consolidatedFilePath, masterLines.join('\n'));
      }

      // 3. Garbage-collect app-owned notes for tasks that no longer exist.
      //    Notes without Control frontmatter are never deleted automatically.
      const allTaskIds = new Set(tasks.map((t) => t.id));
      let fileIds: string[] = [];
      if (wantsIndividual) {
        fileIds = tasksToSync.map((t) => t.id);
      }
      try {
        for (const f of fs.readdirSync(targetDir)) {
          if (!f.toLowerCase().endsWith('.md')) continue;
          const fp = path.join(targetDir, f);
          let content: string;
          try {
            content = readText(fp);
          } catch {
            continue;
          }
          const fm = readFrontmatter(content.slice(0, 3000));
          const isIndex = fm.data.type === 'control/index';
          const isAppTagged = fm.data.type === 'control/task';
          if (isIndex) {
            if (!wantsConsolidated) {
              try {
                fs.unlinkSync(fp);
              } catch (err) {
                console.warn('Could not remove stale task index:', err);
              }
            }
            continue;
          }
          if (!fm.data.id || !isAppTagged) continue; // never delete user/hand-made notes automatically
          const id: string = fm.data.id as string;
          // Delete only when the task no longer exists. A known task whose
          // filename drifted (rename) is kept — export already wrote the new
          // file; stale copies are resolved by explicit user action, not GC.
          if (!allTaskIds.has(id)) moveNote(fp, archiveDir(targetDir));
        }
      } catch (err) {
        console.warn('Task note cleanup failed:', err);
      }

      return {
        success: true,
        syncedCount: tasksToSync.length,
        createdCount,
        updatedCount,
        folder: targetDir,
        fileIds,
        archivedIds,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Failed to sync tasks to Obsidian:', err);
      return {
        success: false,
        syncedCount: 0,
        createdCount: 0,
        updatedCount: 0,
        folder: config.vaultPath,
        error: msg,
      };
    }
  }

  /**
   * Export-only notes sync into <vault>/Control/Notes/*.md with YAML
   * frontmatter carrying each note's origin (task, mode, folder). Control is
   * the source of truth for note bodies: files are rewritten when content
   * differs, and files for deleted notes are left alone (never delete user
   * data silently).
   */
  async syncNotes(notes: Note[], folders: NoteFolder[], config: ObsidianConfig): Promise<ObsidianSyncResult> {
    try {
      const vault = (config.vaultPath || '').trim().replace(/\/+$/, '');
      if (!vault) {
        return {
          success: false,
          syncedCount: 0,
          createdCount: 0,
          updatedCount: 0,
          folder: '',
          error: 'No Obsidian vault or folder path selected.',
        };
      }
      const targetDir = vaultChild(vault, 'Control', 'Notes');
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }
      const folderNameById = new Map(folders.map((f) => [f.id, f.name]));

      let createdCount = 0;
      let updatedCount = 0;
      const fileIds: string[] = [];
      for (const note of notes) {
        const fileName = noteFileName(note);
        const filePath = path.join(targetDir, fileName);
        const body = buildNoteMarkdown(note, note.folderId ? folderNameById.get(note.folderId) : undefined);
        fileIds.push(note.id);
        if (fs.existsSync(filePath)) {
          let existing = '';
          try {
            existing = readText(filePath);
          } catch {
            existing = '';
          }
          if (existing === body) continue;
          atomicWriteFile(filePath, body);
          updatedCount += 1;
        } else {
          atomicWriteFile(filePath, body);
          createdCount += 1;
        }
      }
      return {
        success: true,
        syncedCount: notes.length,
        createdCount,
        updatedCount,
        folder: targetDir,
        fileIds,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Failed to sync notes to Obsidian:', err);
      return {
        success: false,
        syncedCount: 0,
        createdCount: 0,
        updatedCount: 0,
        folder: config.vaultPath,
        error: msg,
      };
    }
  }
}

export const obsidianManager = new ObsidianManager();
