import { language, modeLabel, tr } from '../language';
import { useEffect, useState } from 'react';
import { ArrowLeft, Check, Copy, FolderPlus, Plus, Trash2 } from 'lucide-react';
import type { InstalledAppInfo, ModeFolder, StudyMode } from '../types';
import { installedApps } from '../services/appSearch';
import { DEFAULT_BLOCKLIST } from '../services/defaultData';
import { modeSummary } from '../services/modeRules';
import { DynamicIcon } from './DynamicIcon';
import { Glide } from './Glide';
import { FolderTabs, Library, LookCard } from './Library';
import { folderMenu, freshId, moveMenu, nextColor, walkRows } from './libraryParts';
import { Menu, type MenuGroup } from './Menu';
import { ModePage } from './ModePage';
import './Modes.css';

interface ModesManagerProps {
  modes: StudyMode[];
  modeFolders: ModeFolder[];
  /** The mode to open first. */
  openId?: string;
  /** The mode that Focus starts with. */
  defaultModeId: string;
  /** The mode of the running session. */
  activeModeId?: string;
  onEditMode: (modeId: string, patch: Partial<StudyMode>, key?: string) => void;
  onAddMode: (mode: StudyMode) => void;
  onDeleteMode: (modeId: string) => void;
  onSaveFolders: (folders: ModeFolder[], key?: string) => void;
  onDeleteFolder: (folderId: string) => void;
  /** Focus with this mode. */
  onSelectMode: (modeId: string) => void;
  onBackToLauncher: () => void;
}

const DRAG_TYPE = 'text/mode-id';

export function ModesManager({ modes, modeFolders: folders, openId, defaultModeId, activeModeId, onEditMode, onAddMode, onDeleteMode, onSaveFolders, onDeleteFolder, onSelectMode, onBackToLauncher }: ModesManagerProps) {
  const [modeId, setModeId] = useState(openId ?? defaultModeId);
  const [showing, setShowing] = useState<'list' | 'detail'>(openId ? 'detail' : 'list');
  const [chosenFolder, setFolderId] = useState('');
  const folderId = folders.some(folder => folder.id === chosenFolder) ? chosenFolder : '';
  const [naming, setNaming] = useState(false);
  const [styling, setStyling] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ label: string; at: { x: number; y: number }; groups: MenuGroup[] } | null>(null);
  const [installed, setInstalled] = useState<InstalledAppInfo[] | null>(null);
  useEffect(() => {
    let gone = false;
    void installedApps().then(apps => { if (!gone) setInstalled(apps); });
    return () => { gone = true; };
  }, []);

  const rows = folderId ? modes.filter(mode => mode.folderId === folderId) : modes;
  const open = modes.find(mode => mode.id === modeId) ?? rows[0] ?? modes[0];
  const styled = folders.find(folder => folder.id === styling);

  const show = (id: string) => { setModeId(id); setShowing('detail'); };
  const add = (mode: StudyMode) => { onAddMode(mode); show(mode.id); };
  const create = () => add({
    id: freshId('mode-custom'), name: tr("Custom Mode"), icon: 'Target', color: nextColor(modes.length),
    blocklist: [...DEFAULT_BLOCKLIST], blockedApps: [], allowlist: [], allowedApps: [],
    websiteRestrictionMode: 'blocklist', appRestrictionMode: 'blocklist', blockingStrategy: 'dynamic_hosts',
    ...(folderId ? { folderId } : {}), order: modes.length, createdAt: new Date().toISOString(),
  });
  const copy = (mode: StudyMode) => add({
    ...mode, id: freshId('mode-copy'), name: language === 'ru' ? `${modeLabel(mode)} (копия)` : `${mode.name} (Copy)`,
    isDefault: false, order: modes.length, createdAt: new Date().toISOString(),
  });
  const remove = (mode: StudyMode) => {
    if (mode.id === open?.id) {
      const at = rows.indexOf(mode);
      setModeId((rows[at + 1] ?? rows[at - 1])?.id ?? '');
      setShowing('list');
    }
    onDeleteMode(mode.id);
  };

  const list = <>
    <header className="library-header">
      <button type="button" className="control-icon-button" aria-label={tr("Back to Focus")} title={tr("Back to Focus")} onClick={onBackToLauncher}><ArrowLeft size={17} aria-hidden="true" /></button>
      <h1 className="control-page-title">{tr("Modes")}</h1>
      {!folders.length && <button type="button" className="control-icon-button" aria-label={tr("New Folder")} title={tr("New Folder")} onClick={() => setNaming(true)}><FolderPlus size={17} aria-hidden="true" /></button>}
      <button type="button" className="control-icon-button" aria-label={tr("Create Mode")} title={tr("Create Mode")} onClick={create}><Plus size={18} aria-hidden="true" /></button>
    </header>
    <FolderTabs folders={folders} value={folderId} naming={naming} carries={DRAG_TYPE} onNaming={setNaming} onChange={setFolderId}
      onAdd={name => {
        const folder: ModeFolder = { id: freshId('folder'), name, createdAt: new Date().toISOString(), color: nextColor(folders.length), icon: 'Folder' };
        onSaveFolders([...folders, folder]);
        setFolderId(folder.id);
      }}
      onDrop={(id, target) => onEditMode(id, { folderId: target || undefined })}
      onMenu={(folder, at) => setMenu({ label: folder.name, at, groups: folderMenu(folder, () => setStyling(folder.id), () => onDeleteFolder(folder.id)) })} />
    <div className="library-rows" onKeyDown={walkRows}>
      <Glide order={[rows.map(mode => mode.id).join()]} scene={folderId} fadeOut>
        <ul>
          {rows.map(mode => (
            <li key={mode.id} data-glide={mode.id} data-glide-out>
              <button type="button" className="library-row mode-row" aria-current={mode.id === open?.id} draggable
                onDragStart={event => { event.dataTransfer.setData(DRAG_TYPE, mode.id); event.dataTransfer.effectAllowed = 'move'; }}
                onClick={() => show(mode.id)}
                onContextMenu={event => {
                  event.preventDefault();
                  setMenu({ label: modeLabel(mode), at: { x: event.clientX, y: event.clientY }, groups: [
                    { items: [
                      { label: tr("Use for Focus"), icon: <Check size={14} aria-hidden="true" />, onSelect: () => onSelectMode(mode.id) },
                      { label: tr("Duplicate mode"), icon: <Copy size={14} aria-hidden="true" />, onSelect: () => copy(mode) },
                    ] },
                    moveMenu(folders, mode.folderId, target => onEditMode(mode.id, { folderId: target })),
                    { items: modes.length > 1 ? [{ label: tr("Delete mode"), icon: <Trash2 size={14} aria-hidden="true" />, danger: true, onSelect: () => remove(mode) }] : [] },
                  ] });
                }}>
                <span className="mode-row-icon" style={{ color: mode.color || '#38bdf8' }}><DynamicIcon name={mode.icon || 'Shield'} size={17} className="" /></span>
                <b>{modeLabel(mode)}</b>
                <small>{modeSummary(mode)}</small>
                {mode.id === defaultModeId && <Check size={14} role="img" aria-label={tr("Used for Focus")} />}
              </button>
            </li>
          ))}
        </ul>
      </Glide>
      {!rows.length && <p className="library-empty">{tr("No modes here yet. Drag one onto the folder.")}</p>}
    </div>
  </>;

  return (
    <Library showing={showing} list={list}>
      {open ? (
        <ModePage key={open.id} mode={open} folders={folders} installed={installed} inUse={open.id === activeModeId} chosen={open.id === defaultModeId}
          onEdit={(patch, key) => onEditMode(open.id, patch, key)} onUse={() => onSelectMode(open.id)} onCopy={() => copy(open)}
          onDelete={modes.length > 1 ? () => remove(open) : undefined} onMenu={setMenu} onBack={() => setShowing('list')} />
      ) : <div className="library-none"><button type="button" className="control-quiet-button" onClick={create}><Plus size={15} aria-hidden="true" />{tr("Create Mode")}</button></div>}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
      {styled && (
        <LookCard key={styled.id} look={styled} anchor={`#folder-${styled.id}`} onClose={() => setStyling(null)}
          onName={name => onSaveFolders(folders.map(folder => folder.id === styled.id ? { ...folder, name } : folder), `${styled.id}:name`)}
          onLook={look => onSaveFolders(folders.map(folder => folder.id === styled.id ? { ...folder, ...look } : folder), `${styled.id}:look`)} />
      )}
    </Library>
  );
}
