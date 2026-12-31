import { expect, it } from 'vitest';
import { findEvents, findNotes } from '../src/desktop/services/commandSearch';
import type { DayPlan, Note, ScheduleBlock } from '../src/desktop/types';

const note = (id: string, content: string, updatedAt = '2026-01-01T00:00:00Z'): Note => ({ id, content, createdAt: updatedAt, updatedAt });
const event = (id: string, date: string, extra: Partial<ScheduleBlock> = {}) =>
  ({ id, date, startTime: '10:00', endTime: '11:00', modeName: 'Football', kind: 'event', ...extra }) as ScheduleBlock;
const plans = (...blocks: ScheduleBlock[]) => Object.fromEntries(blocks.map((block, i) => [i, { blocks: [block] } as unknown as DayPlan]));

it('finds a note by any words in it and shows them', () => {
  const long = `# Chemistry\n${'filler '.repeat(40)}the Krebs cycle`;
  const [found] = findNotes([note('a', 'Shopping'), note('b', long)], 'krebs');
  expect(found.title).toBe('Chemistry');
  expect(found.preview).toContain('Krebs');
  expect(findNotes([note('a', 'x')], '  ')).toEqual([]);
});

it('puts the last edited note first', () => {
  const found = findNotes([note('old', 'plan'), note('new', 'plan', '2026-02-01T00:00:00Z')], 'PLAN');
  expect(found.map(item => item.note.id)).toEqual(['new', 'old']);
});

it('puts the next event first and leaves tasks to the task results', () => {
  const found = findEvents(plans(
    event('past', '2026-10-01'), event('later', '2026-10-20'), event('next', '2026-10-15'), event('older', '2026-09-01'),
    event('task', '2026-10-15', { kind: 'task' }), event('cycle', '2026-10-15', { taskId: 't' }),
    event('place', '2026-10-16', { modeName: 'Match', location: 'Football ground' }),
  ), 'football', '2026-10-14');
  expect(found.map(block => block.id)).toEqual(['next', 'place', 'later', 'past', 'older']);
});
