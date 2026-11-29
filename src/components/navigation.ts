import { BarChart3, Calendar, CheckSquare, StickyNote, Timer } from 'lucide-react';

export const navigation = [
  { id: 'timer', label: 'Focus', icon: Timer },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'planner', label: 'Planner', icon: Calendar },
  { id: 'notes', label: 'Notes', icon: StickyNote },
  { id: 'history', label: 'Stats', icon: BarChart3 },
] as const;

export type NavTab = typeof navigation[number]['id'] | 'launcher' | 'modes' | 'blocker' | 'settings';
