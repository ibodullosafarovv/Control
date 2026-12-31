import type { StudyMode, TaskPriority } from '../types';
import { modeLabel, tr } from '../language';
import { formatTime12h } from './calendarGrid';
import { nearDay } from './formatDate';
import { parseQuickTask, type QuickPart } from './quickAdd';
import { formatTiming, taskTiming, type TaskTiming } from './taskTiming';

/** Everything that can be chosen while a task is being written. */
export interface NewTask {
  modeId?: string;
  timing?: TaskTiming;
  priority?: TaskPriority;
  date?: string;
  time?: string;
}

/** What one written line becomes. The add box and search both use this, so the same words always make the same task. */
export function readNewTask(text: string, modes: StudyMode[], { picked, ignored, now = new Date() }: { picked?: string; ignored?: ReadonlySet<QuickPart>; now?: Date } = {}) {
  const parsed = parseQuickTask(text, modes, now, ignored);
  const wanted = parsed.modeId ?? picked ?? modes[0]?.id;
  const mode = modes.find(item => item.id === wanted);
  const base = taskTiming({ modeId: mode?.id }, modes);
  const timing = parsed.minutes === undefined ? base : { ...base, work: parsed.minutes, cycles: parsed.cycles ?? 1 };
  const parts: { part: QuickPart; label: string }[] = [];
  if (parsed.minutes !== undefined) parts.push({ part: 'length', label: formatTiming(timing) });
  if (parsed.date) parts.push({ part: 'date', label: nearDay(parsed.date) });
  if (parsed.time) parts.push({ part: 'time', label: formatTime12h(parsed.time) });
  if (parsed.priority) parts.push({ part: 'priority', label: parsed.priority === 'high' ? tr("High") : parsed.priority === 'low' ? tr("Low") : tr("Medium") });
  if (parsed.modeId && mode) parts.push({ part: 'mode', label: modeLabel(mode) });
  const options: NewTask = { modeId: mode?.id, timing, priority: parsed.priority, date: parsed.date, time: parsed.time };
  return { title: parsed.title, options, parts, mode, typedMode: parsed.modeId };
}
