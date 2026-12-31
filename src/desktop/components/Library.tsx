import { tr } from '../language';
import { useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import { ArrowLeft, Folder as FolderIcon, FolderPlus } from 'lucide-react';
import { useAutosave } from '../hooks/useAutosave';
import { AVAILABLE_ICONS } from './availableIcons';
import { Card } from './Card';
import { DynamicIcon } from './DynamicIcon';
import { COLORS, type LibraryFolder } from './libraryParts';
import './Library.css';

const FOLDER_ICONS = ['Folder', 'BookOpen', 'GraduationCap', 'Code', 'Brain', 'Target', 'Briefcase', 'Home', 'Heart', 'Zap'];
const MODE_ICONS = ['Shield', ...AVAILABLE_ICONS.map(icon => icon.name)];

/** A list and the thing chosen in it, side by side. In a narrow window they take turns. */
export function Library({ showing, list, children }: { showing: 'list' | 'detail'; list: ReactNode; children: ReactNode }) {
  return (
    <div className="library" data-showing={showing}>
      <div className="library-list">{list}</div>
      <div className="library-detail">{children}</div>
    </div>
  );
}

export function BackToList({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="control-icon-button library-back" aria-label={label} title={label} onClick={onClick}><ArrowLeft size={17} aria-hidden="true" /></button>;
}

interface FolderTabsProps {
  folders: LibraryFolder[];
  /** An empty id means everything. */
  value: string;
  naming: boolean;
  /** What a carried row calls itself. */
  carries: string;
  onChange: (id: string) => void;
  onNaming: (naming: boolean) => void;
  onAdd: (name: string) => void;
  onMenu: (folder: LibraryFolder, at: { x: number; y: number }) => void;
  onDrop: (id: string, folderId: string) => void;
}

/** Folders as small tabs. Rows can be dropped on them. */
export function FolderTabs({ folders, value, naming, carries, onChange, onNaming, onAdd, onMenu, onDrop }: FolderTabsProps) {
  const [over, setOver] = useState<string | null>(null);
  const drop = (id: string) => ({
    'data-drop': over === id || undefined,
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(carries)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setOver(id);
    },
    onDragLeave: () => setOver(current => current === id ? null : current),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setOver(null);
      onDrop(event.dataTransfer.getData(carries), id);
    },
  });
  const add = (name: string) => {
    onNaming(false);
    if (name.trim()) onAdd(name.trim());
  };
  // With no folders there is nothing to choose, and the page itself offers the first one.
  if (!folders.length && !naming) return null;
  return (
    <div className="library-folders" role="group" aria-label={tr("Folders")}>
      {folders.length > 0 && <button type="button" aria-pressed={!value} onClick={() => onChange('')} {...drop('')}>{tr("All")}</button>}
      {folders.map(folder => (
        <button key={folder.id} type="button" id={`folder-${folder.id}`} aria-pressed={value === folder.id} title={folder.name}
          style={{ '--c': folder.color || 'var(--section-accent)' } as CSSProperties}
          onClick={event => {
            if (value !== folder.id) return onChange(folder.id);
            const box = event.currentTarget.getBoundingClientRect();
            onMenu(folder, { x: box.left, y: box.bottom + 4 });
          }}
          onContextMenu={event => { event.preventDefault(); onMenu(folder, { x: event.clientX, y: event.clientY }); }}
          {...drop(folder.id)}>
          <DynamicIcon name={folder.icon || 'Folder'} size={13} className="" /><span>{folder.name}</span>
        </button>
      ))}
      {naming ? (
        <input autoFocus aria-label={tr("Folder name")} placeholder={tr("Folder name")} maxLength={80}
          onBlur={event => add(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape') { event.stopPropagation(); event.currentTarget.value = ''; event.currentTarget.blur(); }
          }} />
      ) : (
        <button type="button" className="library-folder-new" aria-label={tr("New Folder")} title={tr("New Folder")} onClick={() => onNaming(true)}><FolderPlus size={15} aria-hidden="true" /></button>
      )}
    </div>
  );
}

export function FolderSelect({ folders, value, onChange }: { folders: LibraryFolder[]; value?: string; onChange: (id: string | undefined) => void }) {
  if (!folders.length) return null;
  return (
    <label className="library-folder-select">
      <FolderIcon size={14} aria-hidden="true" />
      <select aria-label={tr("Folder")} value={folders.some(folder => folder.id === value) ? value : ''} onChange={event => onChange(event.target.value || undefined)}>
        <option value="">{tr("Ungrouped")}</option>
        {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
      </select>
    </label>
  );
}

interface LookCardProps {
  look: { name: string; color?: string; icon?: string };
  /** What was clicked. */
  anchor: string;
  /** Folders are named here. A mode is named on its own page. */
  onName?: (name: string) => void;
  onLook: (look: { color?: string; icon?: string }) => void;
  onClose: () => void;
  children?: ReactNode;
}

/** The name, colour and icon of one thing, next to it. Everything saves as it changes. */
export function LookCard({ look, anchor, onName, onLook, onClose, children }: LookCardProps) {
  const name = useAutosave(look.name, text => { if (text.trim()) onName?.(text.trim()); });
  const icons = onName ? FOLDER_ICONS : MODE_ICONS;
  const color = /^#[0-9a-f]{6}$/i.test(look.color ?? '') ? look.color! : COLORS[3];
  return (
    <Card label={tr("Colour and icon")} anchor={{ selector: anchor }} onCancel={onClose} onLeave={() => { onClose(); return true; }} onSubmit={onClose}>
      {onName && <input className="control-card-title" aria-label={tr("Folder name")} maxLength={80} value={name.value} onChange={event => name.onChange(event.target.value)} onBlur={name.onBlur} />}
      <div className="look-colors" role="group" aria-label={tr("Color")} style={{ '--c': color } as CSSProperties}>
        {COLORS.map((item, index) => (
          <button key={item} type="button" className="color-swatch" aria-label={`${tr("Color")} ${index + 1}`} aria-pressed={look.color === item}
            style={{ background: item }} onClick={() => onLook({ color: item })} />
        ))}
        <input type="color" aria-label={tr("Another colour")} title={tr("Another colour")} value={color} onChange={event => onLook({ color: event.target.value })} />
      </div>
      <div className="look-icons" role="group" aria-label={tr("Icon")} style={{ '--c': color } as CSSProperties}>
        {icons.map(icon => (
          <button key={icon} type="button" aria-label={icon} aria-pressed={look.icon === icon} onClick={() => onLook({ icon })}><DynamicIcon name={icon} size={16} className="" /></button>
        ))}
      </div>
      {children}
    </Card>
  );
}
