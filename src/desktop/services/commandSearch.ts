import { plainLine } from './noteMarkdown';
import type { DayPlan, Note, ScheduleBlock } from '../types';
import { blockIsCalendarOnly } from './scheduleBlockKind';

export interface SearchCommand {
  title: string;
  category: string;
  subtitle?: string;
  /** Starts a timer and blocking, so it is never the automatic choice. */
  startsSession?: boolean;
}

/**
 * Matches in the order shown, and which one Enter runs. `selected` is -1 when
 * the only matches would start a session: that needs a deliberate choice.
 */
export function searchCommands<T extends SearchCommand>(items: T[], query: string): { results: T[]; selected: number } {
  const wanted = query.trim().toLowerCase();
  const matches = items.filter(item => !wanted ||
    [item.title, item.category, item.subtitle ?? ''].some(text => text.toLowerCase().includes(wanted)));
  const results = [...matches.filter(item => !item.startsSession), ...matches.filter(item => item.startsSession)];
  const exact = wanted ? results.findIndex(item => item.title.toLowerCase() === wanted) : -1;
  return { results, selected: exact >= 0 ? exact : results.length && !results[0].startsSession ? 0 : -1 };
}

/** The words around a match, so the reason a long text was found is visible. */
function excerpt(text: string, wanted: string): string {
  const at = text.toLowerCase().indexOf(wanted);
  const start = at > 40 ? at - 24 : 0;
  return `${start ? '…' : ''}${text.slice(start, start + 120).trim()}${text.length > start + 120 ? '…' : ''}`;
}

/** Notes with the words anywhere in them, the last edited first. */
export function findNotes(notes: Note[], query: string, limit = 6): { note: Note; title: string; preview: string }[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return [];
  return notes.map(note => {
    const [first, ...rest] = note.content.trim().split('\n');
    return { note, title: plainLine(first).trim(), text: rest.map(plainLine).join(' ').replace(/\s+/g, ' ').trim() };
  }).filter(({ title, text }) => title.toLowerCase().includes(wanted) || text.toLowerCase().includes(wanted))
    .sort((a, b) => b.note.updatedAt.localeCompare(a.note.updatedAt))
    .slice(0, limit)
    .map(({ note, title, text }) => ({ note, title, preview: excerpt(text, wanted) }));
}

/** Planner entries that are not tasks: the next ones first, then the latest past ones. */
export function findEvents(plans: Record<string, DayPlan>, query: string, today: string, limit = 6): ScheduleBlock[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return [];
  const when = (block: ScheduleBlock) => `${block.date} ${block.startTime}`;
  const found = Object.values(plans).flatMap(plan => plan.blocks).filter(block => !block.taskId && blockIsCalendarOnly(block) &&
    [block.modeName, block.location ?? ''].some(text => text.toLowerCase().includes(wanted)));
  return [
    ...found.filter(block => block.date >= today).sort((a, b) => when(a).localeCompare(when(b))),
    ...found.filter(block => block.date < today).sort((a, b) => when(b).localeCompare(when(a))),
  ].slice(0, limit);
}
