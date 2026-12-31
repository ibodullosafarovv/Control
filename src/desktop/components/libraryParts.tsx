import { tr } from '../language';
import type { KeyboardEvent, MouseEvent } from 'react';
import { Palette, Trash2 } from 'lucide-react';
import type { MenuGroup } from './Menu';

export interface LibraryFolder { id: string; name: string; color?: string; icon?: string }

export const COLORS = ['#ff5a1f', '#f2b100', '#12a37f', '#2f7bff', '#8a63ff', '#ec4899', '#64748b'];

export const freshId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
export const nextColor = (count: number) => COLORS[count % COLORS.length];

/** The arrow keys walk through the rows. */
export function walkRows(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('.library-row')];
  const next = rows[rows.indexOf(document.activeElement as HTMLElement) + step];
  event.preventDefault();
  next?.focus();
}

export const folderMenu = (folder: LibraryFolder, onStyle: () => void, onDelete: () => void): MenuGroup[] => [
  { name: folder.name, items: [{ label: tr("Name, colour and icon"), icon: <Palette size={14} aria-hidden="true" />, onSelect: onStyle }] },
  { items: [{ label: tr("Delete folder"), icon: <Trash2 size={14} aria-hidden="true" />, danger: true, onSelect: onDelete }] },
];

/** Where something is filed, for a menu. */
export const moveMenu = (folders: LibraryFolder[], current: string | undefined, onMove: (folderId: string | undefined) => void): MenuGroup => ({
  name: folders.length ? tr("Folder") : undefined,
  items: folders.length ? [
    { label: tr("Ungrouped"), checked: !folders.some(folder => folder.id === current), onSelect: () => onMove(undefined) },
    ...folders.map(folder => ({ label: folder.name, color: folder.color, checked: folder.id === current, onSelect: () => onMove(folder.id) })),
  ] : [],
});

/** Under a button, for the menu it opens. */
export const under = (event: MouseEvent<HTMLElement>) => {
  const box = event.currentTarget.getBoundingClientRect();
  return { x: box.left, y: box.bottom + 4 };
};
