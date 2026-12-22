import type { DayPlan, ScheduleBlock } from '../../types';

/** Calendar-facing edits get timestamps; local-only edits keep block metadata. */
export function calendarFieldsUnchanged(a: ScheduleBlock, b: ScheduleBlock): boolean {
  return (a.modeName || '') === (b.modeName || '') &&
    a.date === b.date &&
    a.startTime === b.startTime &&
    a.endTime === b.endTime &&
    !!a.allDay === !!b.allDay &&
    (a.description || '') === (b.description || '') &&
    (a.location || '') === (b.location || '');
}

export function buildPlanWithBlocks(
  date: string,
  updatedBlocks: ScheduleBlock[],
  existingPlan: DayPlan | undefined,
  fallbackBlocks: ScheduleBlock[],
  nowIso: string,
  previousBlocks = existingPlan?.blocks || fallbackBlocks,
): DayPlan {
  const prevById = new Map(previousBlocks.map((block) => [block.id, block]));
  const blocks = updatedBlocks.map((block) => {
    const prev = prevById.get(block.id);
    if (prev && calendarFieldsUnchanged(prev, block)) return block;
    return {
      ...block,
      createdAt: prev?.createdAt ?? block.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
  });
  return {
    date,
    goals: existingPlan?.goals || [],
    timeWindows: existingPlan?.timeWindows || [],
    blocks,
    isApproved: true,
    updatedAt: nowIso,
  };
}
