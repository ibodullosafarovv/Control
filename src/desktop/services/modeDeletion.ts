import type { ControlAppData, ScheduleBlock } from '../types';
import { toLocalDateStr } from './calendarGrid';

const pending = (block: ScheduleBlock, today: string) => block.status !== 'completed' && block.date >= today;

/** What still uses a mode, in words. Finished work is history and does not count. */
export function modeUsage(data: ControlAppData, modeId: string, today = toLocalDateStr(new Date())): string[] {
  const tasks = data.tasks.filter(task => !task.completed && task.modeId === modeId).length;
  const blocks = Object.values(data.plans).flatMap(plan => plan.blocks)
    .filter(block => block.modeId === modeId && pending(block, today)).length;
  return [
    ...(tasks ? [`${tasks} task${tasks === 1 ? '' : 's'}`] : []),
    ...(blocks ? [`${blocks} planned session${blocks === 1 ? '' : 's'}`] : []),
  ];
}

/** Delete a mode and move everything still using it to the default, so planned sessions keep working. */
export function deleteMode(data: ControlAppData, modeId: string, today = toLocalDateStr(new Date())): ControlAppData {
  const modes = data.modes.filter(mode => mode.id !== modeId);
  if (!modes.length || modes.length === data.modes.length) return data;
  const removed = data.modes.find(mode => mode.id === modeId);
  const fallback = modes.find(mode => mode.id === data.settings.defaultModeId) ?? modes[0];
  return {
    ...data, modes,
    settings: { ...data.settings, defaultModeId: fallback.id },
    tasks: data.tasks.map(task => task.modeId !== modeId || task.completed ? task : {
      ...task, modeId: fallback.id,
      // An older mode may have supplied the time; keep it on the task.
      workMinutes: task.workMinutes ?? removed?.workDuration,
      breakMinutes: task.breakMinutes ?? removed?.breakDuration,
      cycles: task.cycles ?? removed?.cycles,
    }),
    plans: Object.fromEntries(Object.entries(data.plans).map(([date, plan]) => [date,
      plan.blocks.some(block => block.modeId === modeId && pending(block, today)) ? {
        ...plan, updatedAt: new Date().toISOString(),
        blocks: plan.blocks.map(block => block.modeId === modeId && pending(block, today) ? {
          ...block, modeId: fallback.id, modeIcon: fallback.icon || 'Shield', modeColor: fallback.color || '#38bdf8',
          updatedAt: new Date().toISOString(),
        } : block),
      } : plan])),
  };
}
