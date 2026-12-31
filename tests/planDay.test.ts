import { describe, expect, it } from 'vitest';
import { planDay, planMessage } from '../src/desktop/features/planner/planDay';
import { openBlocksOf, placeAt } from '../src/desktop/features/planner/findTime';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { changed, snapshot, undoChange } from '../src/desktop/services/undo';
import type { ControlAppData, ScheduleBlock, StudyMode, TaskItem } from '../src/desktop/types';

const TODAY = '2026-07-15';
const TOMORROW = '2026-07-16';
const google = { tasks: undefined, calendarAccountId: undefined } as unknown as Parameters<typeof planDay>[3];
const mode = (id: string) => ({ ...INITIAL_APP_DATA.modes[0], id, name: id, color: '#ff5a1f' }) as StudyMode;
const task = (title: string, workMinutes: number, patch: Partial<TaskItem> = {}): TaskItem => ({
  id: title, title, completed: false, workMinutes, breakMinutes: 10, cycles: 1, order: 0, createdAt: '2026-07-01T00:00:00.000Z', ...patch,
});
const event = (name: string, startTime: string, endTime: string, patch: Partial<ScheduleBlock> = {}): ScheduleBlock => ({
  id: name, date: TODAY, startTime, endTime, modeId: '', modeName: name, modeIcon: '', modeColor: '',
  workDuration: 0, breakDuration: 0, cycles: 1, status: 'approved', kind: 'event', ...patch,
});
const workspace = (tasks: TaskItem[], blocks: ScheduleBlock[] = [], date = TODAY): ControlAppData => ({
  ...structuredClone(INITIAL_APP_DATA), modes: [mode('homework'), mode('reading')], tasks,
  plans: { [date]: { date, goals: [], timeWindows: [], isApproved: true, updatedAt: '', blocks } },
});
const at = (hours: number, minutes = 0) => ({ date: TODAY, minutes: hours * 60 + minutes });
const plan = (data: ControlAppData, now = at(14), date = TODAY, busyWith?: string[]) => planDay(data, date, now, google, { busyWith });
/** What the day looks like, without the events. */
const day = (data: ControlAppData, date = TODAY) => (data.plans[date]?.blocks ?? []).filter(block => block.kind !== 'event')
  .sort((a, b) => a.startTime.localeCompare(b.startTime)).map(block => `${block.startTime}-${block.endTime} ${block.modeName}`);
const names = (tasks: TaskItem[]) => tasks.map(item => item.title);

describe('planning a whole day', () => {
  it('leaves a break after each task, a longer one after long work', () => {
    const result = plan(workspace([task('Essay', 50), task('Maths', 100), task('Biology', 30)]));
    expect(day(result.data)).toEqual(['14:05-14:55 Essay', '15:10-16:50 Maths', '17:20-17:50 Biology']);
    expect(result.data.tasks.map(item => [item.scheduledDate, item.scheduledTime])).toEqual([[TODAY, '14:05'], [TODAY, '15:10'], [TODAY, '17:20']]);
  });

  it('starts with what is late or important, whatever the order of the list', () => {
    const tasks = [task('Low', 30, { priority: 'low' }), task('Medium', 30), task('High', 30, { priority: 'high' }), task('Late', 30, { scheduledDate: '2026-07-10' })];
    expect(day(plan(workspace(tasks)).data).map(item => item.slice(12))).toEqual(['Late', 'High', 'Medium', 'Low']);
  });

  it('is the same plan every time', () => {
    const data = workspace([task('A', 50), task('B', 15), task('C', 70, { modeId: 'reading' }), task('D', 10)], [event('Football', '17:00', '18:30')]);
    expect(day(plan(data).data)).toEqual(day(plan(data).data));
  });

  it('changes nothing in the data it was given', () => {
    const data = workspace([task('A', 50), task('Late', 20, { scheduledDate: '2026-07-10' })]);
    const before = structuredClone(data);
    plan(data);
    expect(data).toEqual(before);
  });

  it('keeps room around events, also ones that overlap', () => {
    const busy = [event('School', '08:00', '15:00'), event('Dinner', '18:30', '19:15'), event('Call', '18:45', '19:30')];
    const result = plan(workspace([task('Essay', 190), task('Maths', 60)], busy), at(10));
    expect(day(result.data)).toEqual(['15:10-18:20 Essay', '19:40-20:40 Maths']);
  });

  it('gives a long task the first stretch that holds all of it, and fills the gap before it', () => {
    const result = plan(workspace([task('Essay', 120, { priority: 'high' }), task('Reading', 30)], [event('Club', '15:00', '16:00')]));
    expect(day(result.data)).toEqual(['14:05-14:35 Reading', '16:10-18:10 Essay']);
  });

  it('keeps lunch and dinner free, unless the calendar has them', () => {
    const tasks = Array.from({ length: 14 }, (_, index) => task(`T${index}`, 45));
    const free = (result: string[], start: string, end: string) => result.every(item => item.slice(6, 11) <= start || item.slice(0, 5) >= end);
    const planned = day(plan(workspace(tasks), at(9)).data);
    expect(free(planned, '12:30', '13:15')).toBe(true);
    expect(free(planned, '18:30', '19:15')).toBe(true);
    const early = day(plan(workspace(tasks, [event('Lunch', '12:00', '12:30')]), at(9)).data);
    expect(early[0]).toBe('09:05-09:50 T0');
    expect(free(early, '12:40', '13:25')).toBe(false);
  });

  it('puts quick tasks together, after the bigger ones', () => {
    const tasks = [task('Email', 10), task('Essay', 50), task('Call', 15), task('Tidy', 12), task('Pack', 20), task('Water', 10)];
    expect(day(plan(workspace(tasks)).data)).toEqual([
      '14:05-14:55 Essay', '15:10-15:20 Email', '15:25-15:40 Call', '15:45-15:57 Tidy', '16:05-16:25 Pack', '16:40-16:50 Water',
    ]);
  });

  it('spreads quick tasks out when they do not fit together', () => {
    const tasks = [task('One', 20), task('Two', 20)];
    const result = plan(workspace(tasks, [event('A', '14:40', '20:20')]));
    expect(day(result.data)).toEqual(['14:05-14:25 One', '20:30-20:50 Two']);
    expect(result.left).toEqual([]);
  });

  it('does not put two tasks of one mode in a row when another is just as important', () => {
    const tasks = [task('H1', 30, { modeId: 'homework' }), task('H2', 30, { modeId: 'homework' }), task('R1', 30, { modeId: 'reading' })];
    expect(day(plan(workspace(tasks)).data).map(item => item.slice(12))).toEqual(['H1', 'R1', 'H2']);
    const first = tasks.map(item => item.id === 'R1' ? { ...item, priority: 'low' as const } : item);
    expect(day(plan(workspace(first)).data).map(item => item.slice(12))).toEqual(['H1', 'H2', 'R1']);
  });
});

describe('cycles', () => {
  it('keeps the cycles of a task together, with its own breaks', () => {
    const result = plan(workspace([task('Essay', 50, { modeId: 'homework', cycles: 3, cyclesCompleted: 1 })]));
    expect(day(result.data)).toEqual(['14:05-14:55 Essay · Cycle 2/3', '15:05-15:55 Essay · Cycle 3/3']);
    expect(result.planned).toHaveLength(2);
  });

  it('spreads them only when no stretch holds them all', () => {
    const result = plan(workspace([task('Essay', 50, { modeId: 'homework', cycles: 2 })], [event('A', '15:15', '19:45')]));
    expect(day(result.data).map(item => item.slice(0, 11))).toEqual(['14:05-14:55', '19:55-20:45']);
  });

  it('plans the cycles that fit and says so', () => {
    const result = plan(workspace([task('Essay', 50, { modeId: 'homework', cycles: 4 })], [event('A', '16:20', '20:50')]));
    expect(day(result.data)).toHaveLength(2);
    expect(names(result.partly)).toEqual(['Essay']);
    expect(planMessage(result, true)).toBe('Planned 1 task for today. Only part of “Essay” fits.');
  });

  it('adds missing cycles after the ones that have a time', () => {
    const essay = task('Essay', 30, { modeId: 'homework', cycles: 2, scheduledDate: TODAY, scheduledTime: '16:00' });
    const first = event('b1', '16:00', '16:30', { kind: 'task', taskId: 'Essay', modeId: 'homework', modeName: 'Essay · Cycle 1/2', cycleIndex: 1, cyclesTotal: 2 });
    expect(day(plan(workspace([essay], [first])).data)).toEqual(['16:00-16:30 Essay · Cycle 1/2', '16:45-17:15 Essay · Cycle 2/2']);
  });
});

describe('a day without much room', () => {
  it('leaves out the least important and names it', () => {
    const tasks = [task('Tidy', 90, { priority: 'low' }), task('Essay', 60, { priority: 'high' })];
    const result = plan(workspace(tasks, [event('A', '15:30', '20:50')]));
    expect(day(result.data)).toEqual(['14:05-15:05 Essay']);
    expect(planMessage(result, true)).toBe('Planned 1 task for today. “Tidy” doesn’t fit before 9 PM.');
    expect(result.data.tasks.find(item => item.id === 'Tidy')).toEqual(tasks[0]);
  });

  it('a task that is too long does not stop shorter ones', () => {
    const result = plan(workspace([task('Huge', 700, { priority: 'high' }), task('Small', 30)]));
    expect(names(result.left)).toEqual(['Huge']);
    expect(day(result.data)).toEqual(['14:05-14:35 Small']);
  });

  it('changes nothing on a full day', () => {
    const data = workspace([task('A', 30), task('B', 30)], [event('Trip', '08:00', '23:30')]);
    const result = plan(data);
    expect(result.data).toBe(data);
    expect(planMessage(result, true)).toBe('Nothing more fits before 9 PM.');
  });

  it('counts many that do not fit, and never overlaps or passes nine', () => {
    const tasks = Array.from({ length: 60 }, (_, index) => task(`T${index}`, 10 + index % 7 * 10, { modeId: index % 3 ? 'homework' : 'reading' }));
    const result = plan(workspace(tasks, [event('A', '15:00', '16:00')]));
    const planned = day(result.data);
    expect(new Set(result.planned.map(item => item.taskId)).size + result.left.length).toBe(60);
    expect(planned.every((item, index) => !index || planned[index - 1].slice(6, 11) < item.slice(0, 5))).toBe(true);
    expect(planned.at(-1)!.slice(6, 11) <= '21:00').toBe(true);
    expect(planMessage(result, true)).toContain(`${result.left.length} more don’t fit before 9 PM.`);
  });

  it('late in the evening only fills the next hour and a half, never past eleven', () => {
    const tasks = Array.from({ length: 6 }, (_, index) => task(`T${index}`, 30));
    expect(day(plan(workspace(tasks), at(20, 58)).data).map(item => item.slice(0, 11))).toEqual(['21:00-21:30', '21:45-22:15']);
    expect(day(plan(workspace(tasks), at(22, 20)).data)).toHaveLength(1);
    expect(plan(workspace(tasks), at(23, 58)).left).toHaveLength(6);
  });
});

describe('a task for this very day', () => {
  it('goes before one without a day', () => {
    const result = plan(workspace([task('Quiz', 25), task('Essay', 60, { scheduledDate: TODAY })]), at(19, 20));
    expect(day(result.data)[0]).toContain('Essay');
  });

  it('may take the late evening when it has no room before nine', () => {
    const tasks = [task('Quiz', 25), task('Essay', 120, { scheduledDate: TODAY })];
    const result = plan(workspace(tasks), at(17, 5));
    expect(names(result.left)).toEqual([]);
    expect(plan(workspace([tasks[0], task('Essay', 120)]), at(17, 5)).left).toHaveLength(1);
    expect(plan(result.data, at(17, 5)).planned).toEqual([]);
  });
});

describe('what already has a time', () => {
  it('pressing again changes nothing', () => {
    const once = plan(workspace([task('A', 50), task('B', 15), task('C', 25, { modeId: 'reading', cycles: 2 })])).data;
    const again = plan(once, at(14, 1));
    expect(again.data).toBe(once);
    expect(planMessage(again, true)).toBe('Everything already has a time.');
  });

  it('a second press finds nothing more, whatever the day looks like', () => {
    for (let seed = 1; seed <= 300; seed++) {
      let state = seed;
      const pick = (max: number) => { state = state * 48271 % 2147483647; return state % max; };
      const tasks = Array.from({ length: 1 + pick(14) }, (_, index) => task(`T${index}`, 5 + pick(20) * 5, {
        priority: (['high', 'medium', 'low'] as const)[pick(3)], cycles: 1 + pick(4), modeId: [undefined, 'homework', 'reading'][pick(3)],
        ...(pick(5) ? {} : { scheduledDate: '2026-07-10' }),
      }));
      const events = Array.from({ length: pick(4) }, (_, index) => { const hour = 9 + pick(11); return event(`E${index}`, `${String(hour).padStart(2, '0')}:${pick(2) ? '00' : '20'}`, `${String(hour + 1 + pick(2)).padStart(2, '0')}:30`); });
      const minutes = 540 + pick(600);
      const now = { date: TODAY, minutes };
      const once = plan(workspace(tasks, events), now);
      expect(plan(once.data, now).planned, `seed ${seed}`).toEqual([]);
      const blocks = day(once.data);
      expect(blocks.every((item, index) => !index || blocks[index - 1].slice(6, 11) <= item.slice(0, 5)), `seed ${seed}`).toBe(true);
    }
  });

  it('works around blocks placed by hand, with a break on both sides', () => {
    const data = placeAt(workspace([task('Mine', 30), task('Next', 30), task('After', 30)]), 'Mine', TODAY, 15 * 60, google);
    expect(day(plan(data).data)).toEqual(['14:05-14:35 Next', '15:00-15:30 Mine', '15:45-16:15 After']);
  });

  it('leaves a typed time alone, even without a block', () => {
    const data = workspace([task('Fixed', 60, { scheduledDate: TODAY, scheduledTime: '14:10' }), task('Other', 30)]);
    const result = plan(data);
    expect(day(result.data)).toEqual(['15:25-15:55 Other']);
    expect(result.data.tasks[0]).toBe(data.tasks[0]);
  });

  it('leaves out other days, finished tasks and the one being worked on', () => {
    const tasks = [task('Friday', 30, { scheduledDate: '2026-07-17' }), task('Done', 30, { completed: true }), task('Now', 30)];
    const result = plan(workspace(tasks), at(14), TODAY, ['Now']);
    expect(result.planned).toEqual([]);
    expect(result.left).toEqual([]);
  });

  it('moves a missed block instead of adding another, from another day or earlier today', () => {
    let data = placeAt(workspace([task('Yesterday', 30), task('Morning', 30)]), 'Yesterday', '2026-07-14', 600, google);
    data = placeAt(data, 'Morning', TODAY, 600, google);
    const result = plan(data);
    expect(day(result.data)).toEqual(['14:05-14:35 Yesterday', '14:50-15:20 Morning']);
    expect(day(result.data, '2026-07-14')).toEqual([]);
    expect(result.data.tasks.map(item => [item.scheduledDate, item.scheduledTime])).toEqual([[TODAY, '14:05'], [TODAY, '14:50']]);
  });

  it('says when there is nothing to plan', () => {
    expect(planMessage(plan(workspace([])), true)).toBe('No tasks to plan.');
  });
});

describe('tomorrow', () => {
  it('starts at nine and leaves today alone', () => {
    const data = placeAt(workspace([task('Today', 30), task('Due today', 30, { scheduledDate: TODAY }), task('Any', 30)]), 'Today', TODAY, 900, google);
    const result = plan(data, at(14), TOMORROW);
    expect(day(result.data, TOMORROW)).toEqual(['09:00-09:30 Any']);
    expect(day(result.data)).toEqual(['15:00-15:30 Today']);
  });

  it('in the evening it also takes what today left', () => {
    expect(day(plan(workspace([task('Due today', 30, { scheduledDate: TODAY })]), at(21), TOMORROW).data, TOMORROW)).toEqual(['09:00-09:30 Due today']);
  });
});

describe('one task for tomorrow', () => {
  it('brings its block along from later today and leaves the others', () => {
    const data = placeAt(workspace([task('A', 30), task('B', 30)]), 'A', TODAY, 900, google);
    const result = planDay(data, TOMORROW, at(14), google, { only: 'A' });
    expect(day(result.data)).toEqual([]);
    expect(day(result.data, TOMORROW)).toEqual(['09:00-09:30 A']);
    expect(planMessage(result, false, 'A')).toBe('“A” is planned for tomorrow at 9 AM.');
  });
});

describe('Google tasks', () => {
  const link = { accountId: 'me', listId: 'list', taskId: 'g1' } as TaskItem['googleTask'];
  it('keeps the link and only gets a time today', () => {
    const result = plan(workspace([task('Due', 30, { googleTask: link, scheduledDate: TODAY })]));
    expect(result.data.tasks[0]).toMatchObject({ googleTask: link, scheduledDate: TODAY, scheduledTime: '14:05' });
  });
  it('a later due date stays', () => {
    const data = workspace([task('Due', 30, { googleTask: link, scheduledDate: TOMORROW })]);
    expect(plan(data).data).toBe(data);
  });
});

it('one step back removes the whole plan', () => {
  const data = placeAt(workspace([task('A', 50), task('B', 15), task('Late', 30)]), 'Late', '2026-07-13', 600, google);
  const planned = plan(data).data;
  const [before, after] = [snapshot(data), snapshot(planned)];
  expect(changed(before, after)).toBe(true);
  const back = undoChange(planned, before, after, { renames: new Map(), calendarAccountId: undefined }).data;
  expect(back.tasks).toEqual(data.tasks);
  expect(openBlocksOf(back, back.tasks[2]).map(block => [block.date, block.startTime])).toEqual([['2026-07-13', '10:00']]);
  expect(day(back)).toEqual([]);
});
