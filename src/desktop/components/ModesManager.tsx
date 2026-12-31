import { language, modeLabel, tr } from '../language';
import React, { useState } from 'react';
import { Plus, Trash2, Copy, Edit2, ArrowLeft, X, FolderPlus, Folder, ChevronDown, Pencil, Check, Palette } from 'lucide-react';
import { ModeFolder, StudyMode, ThemeId } from '../types';
import { THEMES } from '../styles/themes';
import { DynamicIcon } from './DynamicIcon';
import { ModeEditor } from './ModeEditor';
import { DEFAULT_BLOCKLIST } from '../services/defaultData';
import { groupModesByFolder } from '../services/modeFolders';
import { useModalFocus } from '../hooks/useModalFocus';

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

interface ModesManagerProps {
  modes: StudyMode[];
  modeFolders?: ModeFolder[];
  onSaveModes: (modes: StudyMode[]) => void;
  onSaveFolders?: (folders: ModeFolder[]) => void;
  onSaveModesAndFolders?: (modes: StudyMode[], folders: ModeFolder[]) => void;
  defaultModeId: string;
  /** What still uses a mode, in words. */
  modeUsage: (modeId: string) => string[];
  onDeleteMode: (modeId: string) => void;
  onSelectMode: (modeId: string) => void;
  onBackToLauncher: () => void;
  theme: ThemeId;
}

const UNGROUPED_KEY = '__ungrouped__';
const DRAG_MIME = 'text/mode-id';

export const ModesManager: React.FC<ModesManagerProps> = ({
  modes,
  modeFolders,
  onSaveModes,
  onSaveFolders,
  onSaveModesAndFolders,
  defaultModeId,
  modeUsage,
  onDeleteMode,
  onSelectMode,
  onBackToLauncher,
  theme,
}) => {
  const currentTheme = THEMES[theme];
  const isDark = currentTheme.isDark;
  const folders = modeFolders || [];

  const persistFolders = (next: ModeFolder[]) => {
    onSaveFolders?.(next);
  };

  const [editingMode, setEditingMode] = useState<StudyMode | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const folderDialogRef = useModalFocus(editingFolderId !== null);
  const [draggingModeId, setDraggingModeId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const handleCreateNew = () => {
    const newMode: StudyMode = {
      id: `mode-custom-${Date.now()}`,
      name: tr("Custom Mode"),
      icon: 'Target',
      color: '#38bdf8',
      blocklist: [...DEFAULT_BLOCKLIST],
      blockedApps: [],
      allowlist: [],
      allowedApps: [],
      websiteRestrictionMode: 'blocklist',
      appRestrictionMode: 'blocklist',
      blockingStrategy: 'dynamic_hosts',
      folderId: undefined,
      order: modes.length,
      createdAt: new Date().toISOString(),
    };
    const updated = [...modes, newMode];
    onSaveModes(updated);
    setEditingMode(newMode);
  };

  const handleDuplicate = (mode: StudyMode) => {
    const dupe: StudyMode = {
      ...mode,
      id: `mode-copy-${Date.now()}`,
      name: `${mode.name} (Copy)`,
      order: modes.length,
      createdAt: new Date().toISOString(),
    };
    const updated = [...modes, dupe];
    onSaveModes(updated);
  };

  const handleDelete = (modeId: string) => {
    if (modes.length <= 1) {
      alert(tr("You must have at least one study mode."));
      return;
    }
    // Say what still uses this mode and where it goes, before anything changes.
    const refs = modeUsage(modeId);
    const fallback = modes.find((m) => m.id === defaultModeId && m.id !== modeId) ?? modes.find((m) => m.id !== modeId);
    const suffix = refs.length ? `\n\nStill used by ${refs.join(tr(" and "))}. They will switch to “${fallback?.name}”.` : '';
    if (confirm(`${tr("Delete")} “${modes.find((m) => m.id === modeId)?.name}”?${suffix}`)) {
      onDeleteMode(modeId);
      if (editingMode?.id === modeId) {
        setEditingMode(null);
      }
    }
  };

  const handleCreateFolder = () => {
    const name = newFolderName.trim();
    if (!name) return;
    const id = `folder-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    persistFolders([
      ...folders,
      { id, name, createdAt: new Date().toISOString(), color: '#38bdf8', icon: 'Folder' },
    ]);
    setNewFolderName('');
    setIsCreatingFolder(false);
    setEditingFolderId(id);
  };

  const handleRenameFolder = () => {
    if (!renamingFolderId) return;
    const name = renameValue.trim();
    if (name) {
      persistFolders(folders.map((f) => (f.id === renamingFolderId ? { ...f, name } : f)));
    }
    setRenamingFolderId(null);
  };

  const updateFolder = (folderId: string, updates: Partial<ModeFolder>) => {
    persistFolders(folders.map((f) => (f.id === folderId ? { ...f, ...updates } : f)));
  };

  const handleDeleteFolder = (folderId: string): boolean => {
    const folder = folders.find((f) => f.id === folderId);
    if (!folder) return false;
    const contained = modes.filter((m) => m.folderId === folderId).length;
    if (!confirm(language === 'ru' ? `Удалить папку «${folder.name}»? Содержимое (${contained}) останется без папки.` : `Delete folder "${folder.name}"?${contained > 0 ? ` Its ${contained} ${contained === 1 ? 'mode' : 'modes'} will move to Ungrouped.` : ''}`)) {
      return false;
    }
    const nextModes = modes.map((m) => (m.folderId === folderId ? { ...m, folderId: undefined } : m));
    const nextFolders = folders.filter((f) => f.id !== folderId);
    if (onSaveModesAndFolders) {
      onSaveModesAndFolders(nextModes, nextFolders);
    } else {
      onSaveModes(nextModes);
      persistFolders(nextFolders);
    }
    if (renamingFolderId === folderId) setRenamingFolderId(null);
    return true;
  };

  const moveModeToFolder = (modeId: string, folderId: string | undefined) => {
    const mode = modes.find((m) => m.id === modeId);
    if (!mode || mode.folderId === folderId) return;
    onSaveModes(modes.map((m) => (m.id === modeId ? { ...m, folderId } : m)));
  };

  const dragHandlers = (modeId: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(DRAG_MIME, modeId);
      e.dataTransfer.effectAllowed = 'move';
      setDraggingModeId(modeId);
    },
    onDragEnd: () => {
      setDraggingModeId(null);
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
      if (id) moveModeToFolder(id, folderId);
      setDraggingModeId(null);
      setDropTarget(null);
    },
  });

  const groups = groupModesByFolder(modes, folders);
  const showGroupHeaders = folders.length > 0;
  const dimmed = (id: string) => (draggingModeId === id ? { opacity: 0.4 } : undefined);

  const renderModeRow = (m: StudyMode) => (
    <div
      key={m.id}
      {...dragHandlers(m.id)}
      style={dimmed(m.id)}
      className="group px-4 py-3 ui-radius-panel liquid-glass-card border flex items-center gap-3 transition-all cursor-grab active:cursor-grabbing"
      title={tr("Drag onto a folder to organize")}
    >
      <div
        className="p-2 ui-radius-control shrink-0"
        style={{ backgroundColor: `${m.color || '#38bdf8'}1a`, color: m.color || '#38bdf8' }}
      >
        <DynamicIcon name={m.icon || 'Shield'} className="w-4 h-4" />
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <h3
            className="font-bold text-sm truncate"
            title={modeLabel(m)}
            style={{ color: currentTheme.textPrimary }}
          >
            {modeLabel(m)}
          </h3>
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ backgroundColor: m.color || '#38bdf8' }}
          />
        </div>
        <p
          className="text-[11px] font-mono truncate mt-0.5"
          style={{ color: currentTheme.textSecondary }}
        >
          {m.blocklist.length} {m.blocklist.length === 1 ? 'site' : 'sites'} · {m.blockedApps?.length ?? 0} {m.blockedApps?.length === 1 ? 'app' : 'apps'}
        </p>
      </div>

      <div className="flex items-center gap-0.5 shrink-0">
        <button
          onClick={() => onSelectMode(m.id)}
          className="flex items-center gap-1 px-2.5 py-1.5 ui-radius-control text-xs font-semibold cursor-pointer control-filled-button"
          style={{ backgroundColor: currentTheme.accent, color: currentTheme.accentText }}
          title={tr("Use this preset for Focus")}
        >
          <Check className="w-3 h-3" />
          <span className="hidden sm:inline">{tr("Use for Focus")}</span>
        </button>
        <button
          onClick={() => setEditingMode(m)}
          className="p-2 ui-radius-control cursor-pointer"
          style={{ color: currentTheme.textSecondary }}
          title={tr("Configure mode")}
        >
          <Edit2 className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => handleDuplicate(m)}
          className="p-2 ui-radius-control cursor-pointer"
          style={{ color: currentTheme.textMuted }}
          title={tr("Duplicate mode")}
        >
          <Copy className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => handleDelete(m.id)}
          className="p-2 ui-radius-control hover:text-rose-500 cursor-pointer"
          style={{ color: currentTheme.textMuted }}
          title={tr("Delete mode")}
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="control-scroll-under-toolbar control-scroll-inset flex-1 flex flex-col p-6 sm:p-8 max-w-5xl mx-auto w-full select-none overflow-y-auto space-y-6">
      {/* Header */}
      <div
        className="window-drag-region flex items-center justify-between pb-6 border-b"
        style={{ borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' }}
      >
        <div className="flex items-center space-x-3">
          <button
            onClick={onBackToLauncher}
            className="p-2 ui-radius-control liquid-glass border cursor-pointer"
            style={{ color: currentTheme.textSecondary }}
            title={tr("Back to Tasks")}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1
              className="text-2xl font-bold tracking-tight"
              style={{ color: currentTheme.textPrimary }}
            >
              {tr("Modes")}
            </h1>
          </div>
        </div>

        <div className="library-actions">
          <button
            onClick={() => setIsCreatingFolder(true)}
            className="flex items-center space-x-1.5 px-4 py-2.5 ui-radius-control liquid-glass border font-bold text-xs cursor-pointer"
            style={{ color: currentTheme.textSecondary }}
            title={tr("Create a folder to organize modes — drag modes onto it")}
          >
            <FolderPlus className="w-4 h-4" />
            <span className="hidden sm:inline">{tr("New Folder")}</span>
          </button>
          <button
            onClick={handleCreateNew}
            className="flex items-center space-x-1.5 px-4 py-2.5 ui-radius-control font-bold text-xs shadow-md cursor-pointer control-filled-button"
            style={{
              backgroundColor: currentTheme.accent,
              color: currentTheme.accentText,
            }}
          >
            <Plus className="w-4 h-4" />
            <span>{tr("Create Mode")}</span>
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
            placeholder={tr("Folder name — e.g. School, Languages…")}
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

      {/* Grouped modes */}
      <div className="space-y-5">
        {groups.map((group) => {
          const groupKey = group.folder ? group.folder.id : UNGROUPED_KEY;
          const isCollapsed = !!collapsed[groupKey];
          const isDropTarget = dropTarget === groupKey && draggingModeId;
          return (
            <div
              key={groupKey}
              {...dropHandlers(groupKey, group.folder?.id)}
              className="space-y-2 ui-radius-control transition-shadow p-1 -m-1"
              style={isDropTarget ? { boxShadow: `0 0 0 2px ${currentTheme.accent}` } : undefined}
              title={showGroupHeaders ? tr("Drop a mode here to move it into this folder") : undefined}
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
                        style={{ backgroundColor: `${group.folder.color || currentTheme.accent}1a`, color: group.folder.color || currentTheme.accent }}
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
                    <span
                      className="text-[11px] font-mono shrink-0"
                      style={{ color: currentTheme.textMuted }}
                    >
                      {group.modes.length}
                    </span>
                  </button>
                    <span className="flex-1" />
                    {group.folder && (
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
                    )}
                </div>
              )}
              {!isCollapsed && (
                group.modes.length > 0 ? (
                  <div className="space-y-2">{group.modes.map(renderModeRow)}</div>
                ) : (
                  <div
                    className="px-4 py-3 ui-radius-control border border-dashed text-xs font-mono"
                    style={{
                      borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                      color: currentTheme.textMuted,
                    }}
                  >
                    {draggingModeId ? tr("Drop a mode here to move it into this folder.") : tr("No modes here yet — drag one in, or edit a mode to move it.")}
                  </div>
                )
              )}
            </div>
          );
        })}
      </div>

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

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => {
                    if (handleDeleteFolder(folder.id)) setEditingFolderId(null);
                  }}
                  className="px-3 py-2 ui-radius-control font-bold text-xs text-rose-500 cursor-pointer"
                >
                  {tr("Delete Folder")}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingFolderId(null)}
                  className="px-5 py-2 ui-radius-control font-bold text-xs cursor-pointer control-filled-button"
                  style={{ backgroundColor: currentTheme.accent, color: currentTheme.accentText }}
                >
                  {tr("Done")}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {editingMode && (
        <ModeEditor key={editingMode.id} mode={editingMode} folders={folders} theme={theme}
          onClose={() => setEditingMode(null)}
          onSave={(mode) => {
            onSaveModes(modes.map((item) => item.id === mode.id ? mode : item));
            setEditingMode(null);
          }} />
      )}
    </div>
  );
};
