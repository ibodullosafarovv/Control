import { language } from '../../language';
import { blockKindOf } from '../../services/scheduleBlockKind';
import { stripDateSuffix } from '../../services/taskTitles';
import type { DayPlan, ScheduleBlock } from '../../types';
import type { PlannerSaveOptions } from './usePlannerBlocks';

/** Take a block off the plan. Undo covers everything in Control, so it only asks when Google changes too. */
export function removeBlock(block: ScheduleBlock, plans: Record<string, DayPlan>,
  persist: (date: string, blocks: ScheduleBlock[], options?: PlannerSaveOptions) => void): boolean {
  const name = stripDateSuffix(block.modeName);
  if (block.googleCalendarEventId && !confirm(language === 'ru'
    ? `Удалить «${name}» и событие в Google Календаре?` : `Delete “${name}” and its Google Calendar event?`)) return false;
  persist(block.date, (plans[block.date]?.blocks ?? []).filter(item => item.id !== block.id),
    { deletedTaskBlock: blockKindOf(block) === 'task' ? block : undefined });
  return true;
}
