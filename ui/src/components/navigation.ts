import { BarChart3, Calendar, CheckSquare, StickyNote, Timer } from 'lucide-react';

export const navigation = [
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'planner', label: 'Planner', icon: Calendar },
  { id: 'timer', label: 'Focus', icon: Timer },
  { id: 'notes', label: 'Notes', icon: StickyNote },
  { id: 'history', label: 'Stats', icon: BarChart3 },
] as const;

export type NavTab = typeof navigation[number]['id'] | 'launcher' | 'modes' | 'blocker' | 'settings';

/** Number keys 1-5 follow the header order; 6 opens settings. */
export function tabForShortcut(key: string): NavTab | undefined {
  return /^[1-5]$/.test(key)
    ? navigation[Number(key) - 1]?.id
    : key === '6' ? 'settings' : undefined;
}

/** Reverse lookup used for command palette shortcut badges. */
export function shortcutForTab(tab: NavTab): string | undefined {
  const index = navigation.findIndex(({ id }) => id === tab);
  if (index >= 0) return String(index + 1);
  return tab === 'settings' ? '6' : undefined;
}
