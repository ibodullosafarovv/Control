import { language, tr } from '../language';
import { useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Ellipsis, FolderPlus, FolderSync, Pin, PinOff, Search, SquarePen, Trash2, Zap } from 'lucide-react';
import type { Note, NoteFolder, ObsidianConfig, StudyMode, ThemeId } from '../types';
import { useAutosave } from '../hooks/useAutosave';
import { useTemporaryMessage } from '../hooks/useTemporaryMessage';
import { formatClock, formatDay } from '../services/formatDate';
import { MAX_NOTE_LENGTH } from '../services/limits';
import { findNotes, joinNote, noteSummary, splitNote } from '../services/notes';
import { THEMES } from '../styles/themes';
import { CardRow } from './Card';
import { Glide } from './Glide';
import { BackToList, FolderSelect, FolderTabs, Library, LookCard } from './Library';
import { folderMenu, freshId, moveMenu, nextColor, under, walkRows } from './libraryParts';
import { Menu, type MenuGroup } from './Menu';
import { ModeSelect } from './ModeSelect';
import { NoteBody, type NoteBodyHandle } from './NoteBody';
import { TemporaryNotification } from './TemporaryNotification';
import './Notes.css';

interface NotesViewProps {
  notes: Note[];
  noteFolders: NoteFolder[];
  modes: StudyMode[];
  obsidianConfig?: ObsidianConfig;
  /** Change one note, or make it when it is not there yet. */
  onSaveNote: (noteId: string, patch: Partial<Note>) => void;
  onDeleteNote: (noteId: string) => void;
  onSaveFolders: (folders: NoteFolder[], key?: string) => void;
  onDeleteFolder: (folderId: string) => void;
  /** Open this note, or a new one when the id is null. */
  request?: { noteId: string | null } | null;
  onRequestHandled?: () => void;
  theme: ThemeId;
}

const DRAG_TYPE = 'text/note-id';

/** Kept outside the page, which closes whenever another one opens. */
let last = { noteId: '', folderId: '' };

function shortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toDateString() === new Date().toDateString() ? formatClock(date) : formatDay(date);
}

function NoteText({ note, isNew, modes, onSave }: { note: Note; isNew: boolean; modes: StudyMode[]; onSave: (content: string) => void }) {
  const text = useAutosave(note.content, content => onSave(content.slice(0, MAX_NOTE_LENGTH)));
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<NoteBodyHandle>(null);
  /** Where the caret goes once a line has moved between the title and the text. */
  const caret = useRef<{ field: 'title' | 'body'; at: number } | null>(isNew ? { field: 'title', at: 0 } : null);
  const { title: line, body } = splitNote(text.value);
  // The title already looks like a heading, so the sign for one stays out of sight.
  const sign = /^#{1,6} /.exec(line)?.[0] ?? '';
  const title = line.slice(sign.length);

  const focusTitle = (at: number) => {
    titleRef.current?.focus({ preventScroll: true });
    titleRef.current?.setSelectionRange(at, at);
  };
  useLayoutEffect(() => {
    if (!caret.current) return;
    const { field, at } = caret.current;
    caret.current = null;
    if (field === 'title') focusTitle(at);
    else bodyRef.current?.focus(at);
  });

  const mode = modes.find(item => item.id === note.modeId);
  const created = shortDate(note.createdAt);
  return (
    <div className="note-page">
      <textarea ref={titleRef} className="note-title" rows={1} aria-label={tr("Title")} placeholder={tr("Title")} value={title}
        onBlur={text.onBlur}
        onChange={event => {
          const next = event.target.value;
          const at = event.target.selectionStart;
          const end = next.indexOf('\n');
          const typed = sign ? '' : /^#{1,6} /.exec(next)?.[0] ?? '';
          // Enter, or a paste of several lines, carries the rest over into the text.
          if (end >= 0) caret.current = { field: 'body', at: Math.max(0, at - end - 1) };
          else if (typed) caret.current = { field: 'title', at: Math.max(0, at - typed.length) };
          text.onChange(joinNote(sign + next, body));
        }}
        onKeyDown={event => {
          const field = event.currentTarget;
          if (event.key === 'ArrowDown' && field.selectionStart === title.length) {
            event.preventDefault();
            bodyRef.current?.focus(0);
          }
        }} />
      <p className="note-from">
        {created && <span>{created}</span>}
        {note.taskTitle && <span>{note.taskTitle}</span>}
        {note.modeName && <span><i style={{ background: mode?.color || 'var(--section-accent)' }} />{note.modeName}</span>}
      </p>
      <NoteBody ref={bodyRef} value={body} onBlur={text.onBlur}
        onChange={next => text.onChange(joinNote(line, next))}
        onLeave={() => focusTitle(title.length)}
        onJoin={() => {
          if (body) caret.current = { field: 'title', at: title.length };
          else focusTitle(title.length);
          text.onChange(line + body);
        }} />
    </div>
  );
}

export function NotesView({ notes, noteFolders: folders, modes, obsidianConfig, onSaveNote, onDeleteNote, onSaveFolders, onDeleteFolder, request, onRequestHandled, theme }: NotesViewProps) {
  const isDark = THEMES[theme].isDark;
  const [chosenFolder, setFolderId] = useState(last.folderId);
  const folderId = folders.some(folder => folder.id === chosenFolder) ? chosenFolder : '';
  const [query, setQuery] = useState('');
  /** A note that has no text yet. It is only kept once something is written in it. */
  const [blank, setBlank] = useState<Note | null>(null);
  const [showing, setShowing] = useState<'list' | 'detail'>('list');
  const [naming, setNaming] = useState(false);
  const [styling, setStyling] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ label: string; at: { x: number; y: number }; groups: MenuGroup[] } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useTemporaryMessage();
  const deleted = useRef('');

  const shownQuery = useDeferredValue(query);
  const found = findNotes(notes, folderId, shownQuery);
  const newNote = blank && !notes.some(note => note.id === blank.id) ? blank : null;
  const [openId, setOpenId] = useState(() => notes.some(note => note.id === last.noteId) ? last.noteId : found[0]?.id ?? '');
  const open = newNote?.id === openId ? newNote : notes.find(note => note.id === openId);
  // The open note is gone, so the next one takes its place.
  if (!open && found.length && openId !== found[0].id) setOpenId(found[0].id);
  const rows = newNote ? [newNote, ...found] : found;
  const styled = folders.find(folder => folder.id === styling);

  const openNote = (id: string) => {
    if (id !== blank?.id) setBlank(null);
    last = { ...last, noteId: id };
    setOpenId(id);
  };
  /** Looking somewhere else opens the first note there, unless the open one is there too. */
  const look = (nextFolder: string, nextQuery: string) => {
    last = { ...last, folderId: nextFolder };
    setFolderId(nextFolder);
    setQuery(nextQuery);
    const next = findNotes(notes, nextFolder, nextQuery);
    if (!next.some(note => note.id === openId)) openNote(next[0]?.id ?? '');
  };
  const create = () => {
    const now = new Date().toISOString();
    const note: Note = { id: freshId('note'), content: '', ...(folderId ? { folderId } : {}), createdAt: now, updatedAt: now };
    setQuery('');
    setBlank(note);
    last = { ...last, noteId: note.id };
    setOpenId(note.id);
    setShowing('detail');
  };
  useEffect(() => {
    if (!request) return;
    if (request.noteId === null) create();
    else if (notes.some(note => note.id === request.noteId)) {
      look('', '');
      openNote(request.noteId);
      setShowing('detail');
    }
    onRequestHandled?.();
    // Each request is answered once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  const save = (note: Note, patch: Partial<Note>) => {
    const exists = notes.some(item => item.id === note.id);
    if (!exists && deleted.current === note.id) return;
    if (exists) return onSaveNote(note.id, patch);
    // Filing or pinning an empty note is remembered until it has text.
    if (patch.content?.trim()) onSaveNote(note.id, { ...note, ...patch });
    else setBlank(current => current?.id === note.id ? { ...current, ...patch, content: '' } : current);
  };
  const remove = (note: Note) => {
    const at = rows.findIndex(item => item.id === note.id);
    deleted.current = note.id;
    if (note.id === openId) {
      openNote((rows[at + 1] ?? rows[at - 1])?.id ?? '');
      setShowing('list');
    }
    if (note === newNote) setBlank(null);
    else onDeleteNote(note.id);
  };
  const pin = (note: Note) => save(note, { pinned: note.pinned ? undefined : true });

  const sync = async () => {
    if (!obsidianConfig?.vaultPath) return setFeedback({ type: 'info', message: tr("Select an Obsidian vault in Settings first.") });
    if (!window.controlAPI?.syncNotesToObsidian) return setFeedback({ type: 'error', message: tr("Notes sync needs the desktop app.") });
    setFeedback(null);
    setSyncing(true);
    try {
      const result = await window.controlAPI.syncNotesToObsidian(notes, folders, obsidianConfig);
      setFeedback(result.success
        ? { type: 'success', message: language === 'ru' ? `Синхронизировано заметок: ${result.syncedCount}. Создано: ${result.createdCount}, обновлено: ${result.updatedCount} → Control/Notes` : `Synced ${result.syncedCount} notes (${result.createdCount} new, ${result.updatedCount} updated) → Control/Notes` }
        : { type: 'error', message: `${tr("Sync failed")}: ${result.error || tr("unknown error")}` });
    } catch (error) {
      setFeedback({ type: 'error', message: `${tr("Sync failed")}: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setSyncing(false);
    }
  };

  const list = <>
    <header className="library-header">
      <h1 className="control-page-title">{tr("Notes")}</h1>
      <button type="button" className="control-icon-button" aria-label={tr("More")} title={tr("More")} aria-haspopup="menu" aria-busy={syncing}
        onClick={event => setMenu({ label: tr("More"), at: under(event), groups: [{ items: [
          { label: tr("New Folder"), icon: <FolderPlus size={14} aria-hidden="true" />, onSelect: () => setNaming(true) },
          { label: tr("Quick Note"), icon: <Zap size={14} aria-hidden="true" />, onSelect: () => { window.controlAPI?.openQuickNote().catch(() => undefined); } },
          ...(notes.length && !syncing ? [{ label: tr("Sync to Obsidian"), icon: <FolderSync size={14} aria-hidden="true" />, onSelect: () => { void sync(); } }] : []),
        ] }] })}><Ellipsis size={17} aria-hidden="true" /></button>
      <button type="button" className="control-icon-button" aria-label={tr("New note")} title={tr("New note")} onClick={create}><SquarePen size={17} aria-hidden="true" /></button>
    </header>
    <div className="library-find">
      <Search size={14} aria-hidden="true" />
      <input type="search" aria-label={tr("Find a note")} placeholder={tr("Find a note")} value={query} spellCheck={false}
        onChange={event => look(folderId, event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Escape' && query) { event.stopPropagation(); look(folderId, ''); }
          if (event.key === 'ArrowDown') { event.preventDefault(); document.querySelector<HTMLElement>('.library-rows .note-row')?.focus(); }
        }} />
    </div>
    <FolderTabs folders={folders} value={folderId} naming={naming} carries={DRAG_TYPE} onNaming={setNaming} onChange={id => look(id, query)}
      onAdd={name => {
        const folder: NoteFolder = { id: freshId('note-folder'), name, createdAt: new Date().toISOString(), color: nextColor(folders.length), icon: 'Folder' };
        onSaveFolders([...folders, folder]);
        last = { ...last, folderId: folder.id };
        setFolderId(folder.id);
      }}
      onDrop={(id, target) => { const note = notes.find(item => item.id === id); if (note) save(note, { folderId: target || undefined }); }}
      onMenu={(folder, at) => setMenu({ label: folder.name, at, groups: folderMenu(folder, () => setStyling(folder.id), () => onDeleteFolder(folder.id)) })} />
    <div className="library-rows" onKeyDown={walkRows}>
      <Glide order={[rows.map(note => note.id).join()]} scene={`${folderId} ${shownQuery}`} fadeOut>
        <ul>
          {rows.map(note => {
            const { title, snippet } = noteSummary(note);
            return (
              <li key={note.id} data-glide={note.id} data-glide-out>
                <button type="button" className="library-row note-row" aria-current={note.id === openId} draggable={note !== newNote}
                  onDragStart={event => { event.dataTransfer.setData(DRAG_TYPE, note.id); event.dataTransfer.effectAllowed = 'move'; }}
                  onClick={() => { openNote(note.id); setShowing('detail'); }}
                  onContextMenu={event => {
                    event.preventDefault();
                    setMenu({ label: title || tr("New note"), at: { x: event.clientX, y: event.clientY }, groups: [
                      { items: [{ label: note.pinned ? tr("Unpin") : tr("Pin to the top"), icon: note.pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />, onSelect: () => pin(note) }] },
                      moveMenu(folders, note.folderId, target => save(note, { folderId: target })),
                      { items: [{ label: tr("Delete note"), icon: <Trash2 size={14} aria-hidden="true" />, danger: true, onSelect: () => remove(note) }] },
                    ] });
                  }}>
                  <span>
                    <b>{title || (note === newNote ? tr("New note") : tr("Empty note"))}</b>
                    {note.pinned && <Pin size={12} fill="currentColor" role="img" aria-label={tr("Pinned")} />}
                    <small>{shortDate(note.updatedAt)}</small>
                  </span>
                  <small>{snippet}</small>
                </button>
              </li>
            );
          })}
        </ul>
      </Glide>
      {!rows.length && <p className="library-empty">{shownQuery ? tr("Nothing found") : tr("No notes yet")}</p>}
    </div>
  </>;

  return (
    <Library showing={showing} list={list}>
      <TemporaryNotification feedback={feedback} isDark={isDark} onDismiss={() => setFeedback(null)} />
      {open ? <>
        <div className="note-bar" onKeyDown={event => { if (event.key === 'Escape') setShowing('list'); }}>
          <BackToList label={tr("Notes")} onClick={() => setShowing('list')} />
          <FolderSelect folders={folders} value={open.folderId} onChange={target => save(open, { folderId: target })} />
          <span />
          <button type="button" className="control-icon-button" aria-label={tr("Pin to the top")} title={open.pinned ? tr("Unpin") : tr("Pin to the top")} aria-pressed={!!open.pinned} onClick={() => pin(open)}><Pin size={16} aria-hidden="true" /></button>
          <button type="button" className="control-icon-button" aria-label={tr("Delete note")} title={tr("Delete note")} onClick={() => remove(open)}><Trash2 size={16} aria-hidden="true" /></button>
        </div>
        <NoteText key={open.id} note={open} isNew={open === newNote} modes={modes} onSave={content => save(open, { content })} />
      </> : (
        <div className="library-none"><button type="button" className="control-quiet-button" onClick={create}><SquarePen size={15} aria-hidden="true" />{tr("New note")}</button></div>
      )}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
      {styled && (
        <LookCard key={styled.id} look={styled} anchor={`#folder-${styled.id}`} onClose={() => setStyling(null)}
          onName={name => onSaveFolders(folders.map(folder => folder.id === styled.id ? { ...folder, name } : folder), `${styled.id}:name`)}
          onLook={look => onSaveFolders(folders.map(folder => folder.id === styled.id ? { ...folder, ...look } : folder), `${styled.id}:look`)}>
          <CardRow label={tr("Quick notes from")}>
            <ModeSelect modes={modes} value={styled.modeId ?? ''} onChange={modeId => onSaveFolders(folders.map(folder => folder.id === styled.id ? { ...folder, modeId: modeId || undefined } : folder))} />
          </CardRow>
        </LookCard>
      )}
    </Library>
  );
}
