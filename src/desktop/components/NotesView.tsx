import { language, modeLabel, tr } from '../language';
import { MAX_NOTE_LENGTH } from '../services/limits';
import { formatClock, formatDay } from '../services/formatDate';
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus, Trash2, X, FolderPlus, Folder, ChevronDown, Pencil,
  StickyNote, Link2, Zap, Check, FolderSync, Palette,
} from 'lucide-react';
import { Note, NoteFolder, ObsidianConfig, StudyMode, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { dropOrphanNoteFolderIds, groupNotesByFolder, noteDraftToKeep, notePreview } from '../services/notes';
import { shortcutLabel } from '../services/platform';
import { useTemporaryMessage } from '../hooks/useTemporaryMessage';
import { useModalFocus } from '../hooks/useModalFocus';
import { TemporaryNotification } from './TemporaryNotification';
import { DynamicIcon } from './DynamicIcon';

const FOLDER_COLORS = [
  '#38bdf8',
  '#10b981',
  '#f59e0b',
  '#8b5cf6',
  '#f43f5e',
  '#ec4899',
  '#06b6d4',
  '#84cc16',
  '#64748b',
];

const FOLDER_ICONS = ['Folder', 'BookOpen', 'GraduationCap', 'Code', 'Brain', 'Target', 'Briefcase', 'Home', 'Heart', 'Zap'];

interface NotesViewProps {
  notes: Note[];
  noteFolders: NoteFolder[];
  modes: StudyMode[];
  obsidianConfig?: ObsidianConfig;
  onSaveNotes: (notes: Note[]) => void;
  onDeleteNote: (noteId: string) => void;
  onSaveFolders: (folders: NoteFolder[]) => void;
  onSaveNotesAndFolders: (notes: Note[], folders: NoteFolder[]) => void;
  onOpenAll?: () => void;
  /** Open this note, or a new one when the id is null. */
  request?: { noteId: string | null } | null;
  onRequestHandled?: () => void;
  theme: ThemeId;
}

interface NoteDraft { noteId: string | null; content: string; folderId: string }
/** Kept outside the view, which closes whenever another page opens. */
let unsavedDraft: NoteDraft | null = null;

const UNGROUPED_KEY = '__ungrouped__';
const DRAG_MIME = 'text/note-id';

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  const sameDay =
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate();
  if (sameDay) {
    return formatClock(d);
  }
  return formatDay(d);
}

export const NotesView: React.FC<NotesViewProps> = ({
  notes,
  noteFolders,
  modes,
  obsidianConfig,
  onSaveNotes,
  onDeleteNote,
  onSaveFolders,
  onSaveNotesAndFolders,
  onOpenAll,
  request,
  onRequestHandled,
  theme,
}) => {
  const currentTheme = THEMES[theme];
  const isDark = currentTheme.isDark;
  const folders = noteFolders || [];
  const modeNameById = new Map(modes.map((m) => [m.id, m.name]));
  const modeColorById = new Map(modes.map((m) => [m.id, m.color]));

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [linkingFolderId, setLinkingFolderId] = useState<string | null>(null);
  const [draggingNoteId, setDraggingNoteId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  // Edit modal draft (null = closed). `noteId` null means creating.
  // A draft whose note was deleted meanwhile comes back as a new note.
  const [resumed] = useState(() => unsavedDraft && {
    ...unsavedDraft, noteId: notes.some((n) => n.id === unsavedDraft?.noteId) ? unsavedDraft.noteId : null,
  });
  const [editingNoteId, setEditingNoteId] = useState<string | null>(resumed ? resumed.noteId ?? '__new__' : null);
  const [isCreating, setIsCreating] = useState(!!resumed && !resumed.noteId);
  const [draftContent, setDraftContent] = useState(resumed?.content ?? '');
  const [draftFolderId, setDraftFolderId] = useState(resumed && folders.some((f) => f.id === resumed.folderId) ? resumed.folderId : '');
  useEffect(() => {
    const saved = isCreating ? undefined : notes.find((n) => n.id === editingNoteId);
    const changed = editingNoteId !== null && (draftContent !== (saved?.content ?? '') || draftFolderId !== (saved?.folderId ?? ''));
    unsavedDraft = changed ? { noteId: isCreating ? null : editingNoteId, content: draftContent, folderId: draftFolderId } : null;
  }, [editingNoteId, isCreating, draftContent, draftFolderId, notes]);

  const editorRef = useModalFocus(editingNoteId !== null);
  const folderDialogRef = useModalFocus(editingFolderId !== null);

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useTemporaryMessage();
  const syncLabel = tr("Sync to Obsidian");

  const openCreate = () => {
    setIsCreating(true);
    setEditingNoteId('__new__');
    setDraftContent('');
    setDraftFolderId('');
  };

  const openEdit = (note: Note) => {
    setIsCreating(false);
    setEditingNoteId(note.id);
    setDraftContent(note.content);
    setDraftFolderId(note.folderId || '');
  };

  useEffect(() => {
    if (!request) return;
    const note = notes.find(item => item.id === request.noteId);
    // Text that is not saved yet stays on screen.
    if (!unsavedDraft) {
      if (note) openEdit(note);
      else if (request.noteId === null) openCreate();
    }
    onRequestHandled?.();
    // Each request is answered once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  const closeEditor = () => {
    setEditingNoteId(null);
    setIsCreating(false);
  };

  const saveEditor = () => {
    const content = draftContent.trim();
    if (!content) return;
    const now = new Date().toISOString();
    if (isCreating) {
      const note: Note = {
        id: `note-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        content: content.slice(0, MAX_NOTE_LENGTH),
        ...(draftFolderId ? { folderId: draftFolderId } : {}),
        createdAt: now,
        updatedAt: now,
      };
      onSaveNotes([...notes, note]);
    } else {
      onSaveNotes(
        notes.map((n) =>
          n.id === editingNoteId
            ? {
                ...n,
                content: content.slice(0, MAX_NOTE_LENGTH),
                folderId: draftFolderId || undefined,
                updatedAt: now,
              }
            : n
        )
      );
    }
    closeEditor();
  };

  /** Leaving the editor any way but Cancel keeps what was typed. */
  const leaveEditor = () => {
    const saved = isCreating ? undefined : notes.find((n) => n.id === editingNoteId);
    if (noteDraftToKeep({ content: draftContent, folderId: draftFolderId }, saved)) saveEditor();
    else closeEditor();
  };

  const handleDeleteNote = (noteId: string) => {
    onDeleteNote(noteId);
    if (editingNoteId === noteId) closeEditor();
  };

  const handleCreateFolder = () => {
    const name = newFolderName.trim();
    if (!name) return;
    const folderId = `note-folder-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    onSaveFolders([
      ...folders,
      { id: folderId, name, createdAt: new Date().toISOString(), color: '#38bdf8', icon: 'Folder' },
    ]);
    setNewFolderName('');
    setIsCreatingFolder(false);
    setEditingFolderId(folderId);
  };

  const handleRenameFolder = () => {
    if (!renamingFolderId) return;
    const name = renameValue.trim();
    if (name) {
      onSaveFolders(folders.map((f) => (f.id === renamingFolderId ? { ...f, name } : f)));
    }
    setRenamingFolderId(null);
  };

  const updateFolder = (folderId: string, updates: Partial<NoteFolder>) => {
    onSaveFolders(folders.map((f) => (f.id === folderId ? { ...f, ...updates } : f)));
  };

  const handleDeleteFolder = (folderId: string) => {
    const folder = folders.find((f) => f.id === folderId);
    if (!folder) return;
    const nextNotes = dropOrphanNoteFolderIds(
      notes.map((n) => (n.folderId === folderId ? { ...n, folderId: undefined } : n)),
      folders.filter((f) => f.id !== folderId)
    );
    onSaveNotesAndFolders(nextNotes, folders.filter((f) => f.id !== folderId));
    if (renamingFolderId === folderId) setRenamingFolderId(null);
  };

  const handleLinkMode = (folderId: string, modeId: string) => {
    onSaveFolders(
      folders.map((f) => (f.id === folderId ? { ...f, modeId: modeId || undefined } : f))
    );
    setLinkingFolderId?.(null);
  };

  const moveNoteToFolder = (noteId: string, folderId: string | undefined) => {
    const note = notes.find((n) => n.id === noteId);
    if (!note || note.folderId === folderId) return;
    onSaveNotes(notes.map((n) => (n.id === noteId ? { ...n, folderId, updatedAt: new Date().toISOString() } : n)));
  };

  const dragHandlers = (noteId: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(DRAG_MIME, noteId);
      e.dataTransfer.effectAllowed = 'move';
      setDraggingNoteId(noteId);
    },
    onDragEnd: () => {
      setDraggingNoteId(null);
      setDropTarget(null);
    },
  });

  const dropHandlers = (groupKey: string, folderId: string | undefined) => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dropTarget !== groupKey) setDropTarget(groupKey);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) {
        setDropTarget((prev) => (prev === groupKey ? null : prev));
      }
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const id = e.dataTransfer.getData(DRAG_MIME);
      if (id) moveNoteToFolder(id, folderId);
      setDraggingNoteId(null);
      setDropTarget(null);
    },
  });

  const handleSyncObsidian = async () => {
    if (!obsidianConfig?.vaultPath) {
      setSyncFeedback({ type: 'info', message: tr("Select an Obsidian vault in Settings first.") });
      return;
    }
    if (!window.controlAPI?.syncNotesToObsidian) {
      setSyncFeedback({ type: 'error', message: tr("Notes sync needs the desktop app.") });
      return;
    }
    setSyncFeedback(null);
    setIsSyncing(true);
    try {
      const res = await window.controlAPI.syncNotesToObsidian(notes, folders, obsidianConfig);
      setSyncFeedback(res.success
        ? { type: 'success', message: language === 'ru' ? `Синхронизировано заметок: ${res.syncedCount}. Создано: ${res.createdCount}, обновлено: ${res.updatedCount} → Control/Notes` : `Synced ${res.syncedCount} notes (${res.createdCount} new, ${res.updatedCount} updated) → Control/Notes` }
        : { type: 'error', message: `${tr("Sync failed")}: ${res.error || tr("unknown error")}` });
    } catch (err) {
      setSyncFeedback({ type: 'error', message: `${tr("Sync failed")}: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setIsSyncing(false);
    }
  };

  const openQuickCapture = () => {
    window.controlAPI?.openQuickNote().catch(() => undefined);
  };

  const groups = onOpenAll ? [] : groupNotesByFolder(notes, folders);
  const showGroupHeaders = folders.length > 0;
  const dimmed = (id: string) => (draggingNoteId === id ? { opacity: 0.4 } : undefined);

  const renderOriginChips = (note: Note) => (
    <span className="flex items-center gap-1.5 min-w-0">
      {note.modeName && (
        <span
          className="inline-flex min-w-0 items-center gap-1 text-[10px] font-mono"
          style={{ color: modeColorById.get(note.modeId || '') || currentTheme.accent }}
          title={note.modeId ? `Mode: ${note.modeName}` : note.modeName}
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: modeColorById.get(note.modeId || '') || currentTheme.accent }}
          />
          <span className="truncate">{note.modeName}</span>
        </span>
      )}
      {note.taskTitle && (
        <span
          className="text-[10px] font-mono truncate"
          style={{ color: currentTheme.textMuted }}
          title={`Task: ${note.taskTitle}`}
        >
          · {note.taskTitle}
        </span>
      )}
    </span>
  );

  const renderNoteCard = (note: Note) => (
    <button
      type="button"
      key={note.id}
      {...dragHandlers(note.id)}
      style={dimmed(note.id)}
      onClick={() => openEdit(note)}
      aria-haspopup="dialog"
      aria-label={`Edit note “${notePreview(note, 80)}”`}
      className="min-w-0 p-4 ui-radius-panel liquid-glass-card border flex flex-col justify-between gap-3 text-left shadow-xl cursor-grab active:cursor-grabbing min-h-[140px] focus-visible:outline-2 focus-visible:outline-(--control-accent)"
      title={tr("Click to edit · drag onto a folder to organize")}
    >
      <span className="text-xs leading-relaxed line-clamp-4 whitespace-pre-wrap wrap-anywhere" style={{ color: currentTheme.textPrimary }}>
        {note.content}
      </span>
      <span
        className="flex items-center justify-between gap-2 pt-2 border-t"
        style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
      >
        {renderOriginChips(note)}
        <span className="text-[10px] font-mono shrink-0" style={{ color: currentTheme.textMuted }}>
          {formatDateTime(note.updatedAt)}
        </span>
      </span>
    </button>
  );

  const editingNote = editingNoteId && !isCreating ? notes.find((n) => n.id === editingNoteId) : null;

  const fullView = !onOpenAll && (
    <div className="control-scroll-under-toolbar control-scroll-inset control-page-flow flex-1 flex flex-col max-w-5xl mx-auto w-full select-none overflow-y-auto">
      <TemporaryNotification feedback={syncFeedback} isDark={isDark} onDismiss={() => setSyncFeedback(null)} />
      <div
        className="window-drag-region flex items-center justify-between pb-2"
      >
        <div className="flex items-center space-x-3">
          <div>
            <h1 className="control-page-title" style={{ color: currentTheme.textPrimary }}>
              {tr("Notes")}
            </h1>
          </div>
        </div>

        <div className="library-actions">
          <button
            type="button"
            onClick={handleSyncObsidian}
            disabled={isSyncing || notes.length === 0}
            aria-busy={isSyncing}
            aria-label={syncLabel}
            title={`Export ${notes.length} ${notes.length === 1 ? 'note' : 'notes'} to Control/Notes in your Obsidian vault with YAML origin frontmatter`}
            className="control-quiet-button"
          >
            <FolderSync className={`size-4 text-purple-400 ${isSyncing ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
            <span className="hidden lg:inline">{syncLabel}</span>
          </button>
          <button
            onClick={() => setIsCreatingFolder(true)}
            className="flex items-center space-x-1.5 px-4 py-2.5 ui-radius-control liquid-glass border font-bold text-xs cursor-pointer"
            style={{ color: currentTheme.textSecondary }}
            title={tr("Create a folder — optionally linked to a mode for auto-filing")}
          >
            <FolderPlus className="w-4 h-4" />
            <span className="hidden sm:inline">{tr("New Folder")}</span>
          </button>
          <button
            onClick={openQuickCapture}
            className="flex items-center space-x-1.5 px-4 py-2.5 ui-radius-control liquid-glass border font-bold text-xs cursor-pointer"
            style={{ color: currentTheme.textSecondary }}
            title={tr("Capture from anywhere (global shortcut or tray menu)")}
          >
            <Zap className="w-4 h-4 text-amber-500" />
            <span className="hidden sm:inline">{tr("Quick Note")}</span>
          </button>
          <button
            onClick={openCreate}
            className="flex items-center space-x-1.5 px-4 py-2.5 ui-radius-control font-bold text-xs shadow-md cursor-pointer control-filled-button"
            style={{ backgroundColor: currentTheme.accent, color: currentTheme.accentText }}
          >
            <Plus className="w-4 h-4" />
            <span>{tr("New Note")}</span>
          </button>
        </div>
      </div>

      {/* Inline folder creation */}
      {isCreatingFolder && (
        <div className="flex items-center gap-2 px-4 py-3 ui-radius-control liquid-glass border">
          <Folder className="w-4 h-4 shrink-0" style={{ color: currentTheme.textSecondary }} />
          <input
            autoFocus
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreateFolder();
              if (e.key === 'Escape') { setIsCreatingFolder(false); setNewFolderName(''); }
            }}
            placeholder={tr("Folder name — e.g. 25 English…")}
            className="flex-1 bg-transparent text-sm font-semibold outline-none min-w-0"
            style={{ color: currentTheme.textPrimary }}
          />
          <button
            onClick={handleCreateFolder}
            disabled={!newFolderName.trim()}
            className="px-3 py-1.5 ui-radius-control text-xs font-bold cursor-pointer disabled:opacity-40 control-filled-button"
            style={{ backgroundColor: currentTheme.accent, color: currentTheme.accentText }}
          >
            {tr("Add")}
          </button>
          <button
            onClick={() => { setIsCreatingFolder(false); setNewFolderName(''); }}
            className="px-3 py-1.5 ui-radius-control text-xs font-semibold cursor-pointer"
            style={{ color: currentTheme.textSecondary }}
          >
            {tr("Cancel")}
          </button>
        </div>
      )}

      {/* Grouped notes */}
      {notes.length === 0 ? (
        <div className="py-12 text-center text-xs font-mono" style={{ color: currentTheme.textMuted }}>
          {tr("No notes yet. Use the global shortcut to capture one.")}
        </div>
      ) : (
        <div className="space-y-5">
          {groups.map((group) => {
            const groupKey = group.folder ? group.folder.id : UNGROUPED_KEY;
            const isCollapsed = !!collapsed[groupKey];
            const isDropTarget = dropTarget === groupKey && draggingNoteId;
            return (
              <div
                key={groupKey}
                {...dropHandlers(groupKey, group.folder?.id)}
                className="space-y-2 ui-radius-control transition-shadow p-1 -m-1"
                style={isDropTarget ? { boxShadow: `0 0 0 2px ${currentTheme.accent}` } : undefined}
                title={showGroupHeaders ? tr("Drop to move here") : undefined}
              >
                {showGroupHeaders && (
                  <div className="flex items-center gap-1.5 px-1 group/header">
                    <button
                      onClick={() => setCollapsed((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }))}
                      className="flex items-center gap-2 min-w-0 cursor-pointer control-bare-button"
                      title={isCollapsed ? tr("Expand") : tr("Collapse")}
                    >
                      <ChevronDown
                        className={`w-3.5 h-3.5 shrink-0 transition-transform ${isCollapsed ? '-rotate-90' : ''}`}
                        style={{ color: currentTheme.textMuted }}
                      />
                      {group.folder ? (
                        <div
                          className="p-1 ui-radius-control"
                          style={{ backgroundColor: `${group.folder.color || (group.folder.modeId ? currentTheme.accent : currentTheme.textMuted)}1a`, color: group.folder.color || (group.folder.modeId ? currentTheme.accent : currentTheme.textMuted) }}
                        >
                          <DynamicIcon name={group.folder.icon || 'Folder'} className="w-3.5 h-3.5" />
                        </div>
                      ) : null}
                      {renamingFolderId === group.folder?.id ? (
                        <input
                          autoFocus
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter') handleRenameFolder();
                            if (e.key === 'Escape') setRenamingFolderId(null);
                          }}
                          onBlur={handleRenameFolder}
                          className="text-xs font-mono font-bold uppercase tracking-widest bg-transparent outline-none border-b min-w-0 w-40"
                          style={{ color: currentTheme.textPrimary, borderColor: currentTheme.accent }}
                        />
                      ) : (
                        <span
                          className="text-xs font-mono font-bold uppercase tracking-widest truncate"
                          style={{ color: currentTheme.textSecondary }}
                        >
                          {group.folder ? group.folder.name : tr("Ungrouped")}
                        </span>
                      )}
                      {group.folder?.modeId && modeNameById.get(group.folder.modeId) && (
                        <span
                          className="text-[10px] font-mono px-1.5 py-0.5 ui-radius-control shrink-0"
                          style={{
                            backgroundColor: `${modeColorById.get(group.folder.modeId) || currentTheme.accent}1a`,
                            color: modeColorById.get(group.folder.modeId) || currentTheme.accent,
                          }}
                          title={tr("Quick notes captured in this mode file here automatically")}
                        >
                          ⤷ {modeNameById.get(group.folder.modeId)}
                        </span>
                      )}
                      <span className="text-[11px] font-mono shrink-0" style={{ color: currentTheme.textMuted }}>
                        {group.notes.length}
                      </span>
                    </button>
                    <span className="flex-1" />
                    {group.folder && (
                      linkingFolderId === group.folder.id ? (
                        <select
                          autoFocus
                          value={group.folder.modeId || ''}
                          onChange={(e) => handleLinkMode(group.folder!.id, e.target.value)}
                          onBlur={() => setLinkingFolderId(null)}
                          className="px-2 py-1 ui-radius-control liquid-glass-input text-[11px] outline-none cursor-pointer max-w-[150px]"
                          style={{ color: currentTheme.textPrimary }}
                          title={tr("Link a mode for auto-filing")}
                        >
                          <option value="">{tr("No linked mode")}</option>
                          {modes.map((m) => (
                            <option key={m.id} value={m.id}>{modeLabel(m)}</option>
                          ))}
                        </select>
                      ) : (
                        <span className="flex items-center">
                          <button
                            onClick={() => setEditingFolderId(group.folder!.id)}
                            className="p-1.5 ui-radius-control cursor-pointer"
                            style={{ color: currentTheme.textMuted }}
                            title={tr("Customize folder")}
                          >
                            <Palette className="w-3 h-3" />
                          </button>
                          <span className="flex items-center opacity-0 group-hover/header:opacity-100 focus-within:opacity-100 transition-opacity">
                            <button
                              onClick={() => setLinkingFolderId(group.folder!.id)}
                              className="p-1.5 ui-radius-control cursor-pointer"
                              style={{ color: group.folder!.modeId ? currentTheme.accent : currentTheme.textMuted }}
                              title={tr("Link a mode — its quick notes file here automatically")}
                            >
                              <Link2 className="w-3 h-3" />
                            </button>
                            <button
                              onClick={() => {
                                setRenamingFolderId(group.folder!.id);
                                setRenameValue(group.folder!.name);
                              }}
                              className="p-1.5 ui-radius-control cursor-pointer"
                              style={{ color: currentTheme.textMuted }}
                              title={tr("Rename folder")}
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              onClick={() => handleDeleteFolder(group.folder!.id)}
                              className="p-1.5 ui-radius-control hover:text-rose-500 cursor-pointer"
                              style={{ color: currentTheme.textMuted }}
                              title={tr("Delete folder")}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </span>
                        </span>
                      )
                    )}
                  </div>
                )}
                {!isCollapsed && (
                  group.notes.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {group.notes.map(renderNoteCard)}
                    </div>
                  ) : (
                    <div
                      className="px-4 py-3 ui-radius-control border border-dashed text-xs font-mono"
                      style={{
                        borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                        color: currentTheme.textMuted,
                      }}
                    >
                      {draggingNoteId ? tr("Drop here") : tr("No notes yet")}
                    </div>
                  )
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Folder Customize Modal */}
      {editingFolderId && (() => {
        const folder = folders.find((f) => f.id === editingFolderId);
        if (!folder) return null;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 select-none">
            <div onClick={() => setEditingFolderId(null)} className="absolute inset-0 bg-transparent transition-opacity" />
            <div
              ref={folderDialogRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label={tr("Customize folder")}
              onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setEditingFolderId(null); } }}
              className="relative w-full max-w-md p-6 ui-radius-panel border animate-modal-in shadow-2xl z-10 space-y-5"
              style={{
                backgroundColor: isDark ? '#0c0e16' : '#ffffff',
                borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.12)',
              }}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold tracking-tight" style={{ color: currentTheme.textPrimary }}>
                  {tr("Customize Folder")}
                </h2>
                <button type="button" aria-label={tr("Close")} onClick={() => setEditingFolderId(null)} className="p-1.5 cursor-pointer ui-radius-control" style={{ color: currentTheme.textSecondary }}>
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex items-center gap-3 p-3 ui-radius-control liquid-glass border">
                <div
                  className="p-2 ui-radius-control"
                  style={{ backgroundColor: `${folder.color || '#38bdf8'}1a`, color: folder.color || '#38bdf8' }}
                >
                  <DynamicIcon name={folder.icon || 'Folder'} className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-semibold" style={{ color: currentTheme.textPrimary }}>{folder.name}</div>
                  <div className="text-xs" style={{ color: currentTheme.textSecondary }}>{tr("Preview")}</div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-mono mb-1.5" style={{ color: currentTheme.textSecondary }}>{tr("Name")}</label>
                <input
                  type="text"
                  value={folder.name}
                  onChange={(e) => updateFolder(folder.id, { name: e.target.value })}
                  className="w-full px-4 py-2.5 ui-radius-control liquid-glass-input text-sm outline-none"
                  style={{ color: currentTheme.textPrimary }}
                  placeholder={tr("Folder name")}
                />
              </div>

              <div>
                <label className="block text-xs font-mono mb-2" style={{ color: currentTheme.textSecondary }}>{tr("Color")}</label>
                <div className="flex flex-wrap gap-2">
                  {FOLDER_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => updateFolder(folder.id, { color: c })}
                      aria-label={`Color ${FOLDER_COLORS.indexOf(c) + 1}`}
                      aria-pressed={folder.color === c}
                      className="color-swatch w-7 h-7 rounded-full cursor-pointer"
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-mono mb-2" style={{ color: currentTheme.textSecondary }}>{tr("Icon")}</label>
                <div className="flex flex-wrap gap-1.5">
                  {FOLDER_ICONS.map((icon) => (
                    <button
                      key={icon}
                      type="button"
                      onClick={() => updateFolder(folder.id, { icon })}
                      aria-label={`${icon} icon`}
                      aria-pressed={folder.icon === icon}
                      className={`p-2 ui-radius-control border cursor-pointer ${folder.icon === icon ? 'bg-current/10' : 'opacity-70'}`}
                      style={{ borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.12)', color: folder.icon === icon ? (folder.color || currentTheme.accent) : currentTheme.textSecondary }}
                    >
                      <DynamicIcon name={icon} className="w-4 h-4" />
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setEditingFolderId(null)}
                  className="px-5 py-2 ui-radius-control font-bold text-xs control-filled-button"
                  style={{ backgroundColor: currentTheme.accent, color: currentTheme.accentText }}
                >
                  {tr("Done")}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );

  const editor = editingNoteId && (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 select-none"
      data-theme-mode={isDark ? 'dark' : 'light'}
    >
      <div onClick={leaveEditor} className="absolute inset-0 bg-transparent transition-opacity" />
      <div
        ref={editorRef}
        tabIndex={-1}
        onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); leaveEditor(); } }}
        role="dialog"
        aria-modal="true"
        aria-label={isCreating ? tr("New note") : tr("Edit note")}
        className="relative w-full max-w-xl max-h-[85vh] overflow-y-auto p-6 ui-radius-panel border animate-modal-in shadow-2xl z-10 space-y-4"
        style={{
          backgroundColor: isDark ? '#0c0e16' : '#ffffff',
          borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.12)',
        }}
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-mono font-bold uppercase tracking-wider text-sky-500">
            {isCreating ? tr("New note") : tr("Edit note")}
          </span>
          <button onClick={leaveEditor} aria-label={tr("Close note editor")} className="p-1.5 cursor-pointer ui-radius-control" style={{ color: currentTheme.textSecondary }}>
            <X className="w-5 h-5" />
          </button>
        </div>

        {!isCreating && editingNote && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono" style={{ color: currentTheme.textMuted }}>
            <span>{tr("Created")} {formatDateTime(editingNote.createdAt)}</span>
            {editingNote.taskTitle && <span title={`Task id: ${editingNote.taskId || '—'}`}>{tr("Task:")} {editingNote.taskTitle}</span>}
            {editingNote.modeName && <span>{tr("Mode:")} {editingNote.modeName}</span>}
          </div>
        )}

        <textarea
          data-dialog-initial-focus
          aria-label={tr("Note content")}
          value={draftContent}
          onChange={(e) => setDraftContent(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') saveEditor();
          }}
          placeholder={tr("Write it down… (Markdown supported)")}
          rows={10}
          className="w-full px-4 py-3 ui-radius-control liquid-glass-input text-sm outline-none resize-y"
          style={{ color: currentTheme.textPrimary }}
        />

        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-mono" style={{ color: currentTheme.textSecondary }}>
            {tr("Folder")}
          </label>
          <select
            value={draftFolderId}
            onChange={(e) => setDraftFolderId(e.target.value)}
            className="px-3 py-2 ui-radius-control liquid-glass-input text-xs outline-none cursor-pointer"
            style={{ color: currentTheme.textPrimary }}
          >
            <option value="">{tr("Ungrouped")}</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </select>
          <span className="flex-1" />
          {!isCreating && (
            <button
              onClick={() => handleDeleteNote(editingNoteId)}
              className="px-3 py-2 ui-radius-control text-xs font-semibold hover:text-rose-500 cursor-pointer flex items-center gap-1.5"
              style={{ color: currentTheme.textMuted }}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{tr("Delete")}</span>
            </button>
          )}
          <button
            onClick={closeEditor}
            className="px-4 py-2 ui-radius-control text-xs font-semibold cursor-pointer"
            style={{ color: currentTheme.textSecondary }}
          >
            {tr("Cancel")}
          </button>
          <button
            onClick={saveEditor}
            disabled={!draftContent.trim()}
            className="px-5 py-2 ui-radius-control font-bold text-xs cursor-pointer disabled:opacity-40 flex items-center gap-1.5 control-filled-button"
            style={{ backgroundColor: currentTheme.accent, color: currentTheme.accentText }}
          >
            <Check className="w-3.5 h-3.5" />
            <span>{tr("Save")} {shortcutLabel('↵')}</span>
          </button>
        </div>
        <p className="text-[10px] font-mono" style={{ color: currentTheme.textMuted }}>
          {shortcutLabel('↵')} {tr("or closing saves · Cancel discards · markdown supported · origin YAML is added on Obsidian export")}
        </p>
      </div>
    </div>
  );

  const recentNotes = onOpenAll ? [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 3) : [];

  return (
    <>
      {onOpenAll ? (
        <section aria-labelledby="overview-notes-heading" data-section="notes" className="control-notes-panel ui-radius-control border p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="overview-notes-heading" className="flex items-center gap-2 text-sm font-bold">
              <StickyNote size={16} aria-hidden="true" /> {tr("Notes")}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={onOpenAll} className="control-quiet-button">{tr("View all")}</button>
              <button type="button" onClick={openCreate} className="control-quiet-button">
                <Plus size={15} aria-hidden="true" /> {tr("New note")}
              </button>
            </div>
          </div>
          {recentNotes.length > 0 ? (
            <ul className="grid gap-2 sm:grid-cols-3">
              {recentNotes.map((note) => (
                <li key={note.id} className="min-w-0">
                  <button type="button" onClick={() => openEdit(note)} className="h-full w-full ui-radius-control border border-(--control-border) p-3 text-left cursor-pointer">
                    <span className="line-clamp-2 wrap-anywhere text-xs leading-relaxed">{notePreview(note)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-(--control-secondary)">{tr("No notes yet.")}</p>
          )}
        </section>
      ) : fullView}
      {editor && (onOpenAll ? createPortal(editor, document.body) : editor)}
    </>
  );
};
