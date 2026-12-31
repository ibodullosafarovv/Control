import { describe, expect, it } from 'vitest';
import type { ControlAppData, ScheduleBlock, TaskItem } from '../src/desktop/types';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import { findTime, openBlocksOf, placeAt, planFrom, scheduleTask, takeOffCalendar } from '../src/desktop/features/planner/findTime';

const TODAY = '2026-07-15';
const google = { tasks: undefined, calendarAccountId: undefined } as unknown as Parameters<typeof findTime>[4];
const event = (startTime: string, endTime: string): ScheduleBlock => ({
  id: `e-${startTime}`, date: TODAY, startTime, endTime, modeId: '', modeName: 'School', modeIcon: '', modeColor: '#2563eb',
  workDuration: 0, breakDuration: 0, cycles: 1, status: 'approved', kind: 'event',
});
function workspace(task: Partial<TaskItem> = {}, blocks: ScheduleBlock[] = []): ControlAppData {
  const data = structuredClone(INITIAL_APP_DATA);
  data.tasks = [{ id: 't1', title: 'Essay', completed: false, workMinutes: 30, breakMinutes: 5, cycles: 1, order: 0, createdAt: '2026-07-01T00:00:00.000Z', ...task }];
  data.plans = { [TODAY]: { date: TODAY, goals: [], timeWindows: [], isApproved: true, updatedAt: '', blocks } };
  return data;
}
const times = (data: ControlAppData, date = TODAY) => openBlocksOf(data, data.tasks[0]).filter(block => block.date === date).map(block => block.startTime);

describe('finding a time', () => {
  it('takes the first free time, never earlier than now', () => {
    const next = findTime(workspace({}, [event('10:00', '12:00')]), 't1', TODAY, 10 * 60 + 5, google)!;
    expect(times(next)).toEqual(['12:00']);
    expect(next.tasks[0]).toMatchObject({ scheduledDate: TODAY, scheduledTime: '12:00' });
  });

  it('places every cycle, with its breaks', () => {
    expect(times(findTime(workspace({ cycles: 2, modeId: INITIAL_APP_DATA.modes[0].id }), 't1', TODAY, 600, google)!)).toEqual(['10:00', '10:35']);
  });

  it('says when the day is full', () => {
    expect(findTime(workspace({}, [event('08:00', '23:55')]), 't1', TODAY, 600, google)).toBeUndefined();
  });

  it('moves a missed block instead of adding a second one', () => {
    const late = placeAt(workspace(), 't1', '2026-07-13', 9 * 60, google);
    const next = findTime(late, 't1', TODAY, 600, google)!;
    expect(times(next, '2026-07-13')).toEqual([]);
    expect(times(next)).toEqual(['10:00']);
    expect(next.tasks[0].scheduledDate).toBe(TODAY);
  });

  it('starts at the next five minutes, or at eight on another day', () => {
    expect(planFrom(601)).toBe(605);
    expect(planFrom(60)).toBe(480);
    expect(planFrom()).toBe(480);
  });
});

describe('taking a task off the calendar', () => {
  it('removes its blocks and keeps the task', () => {
    const next = takeOffCalendar(placeAt(workspace(), 't1', TODAY, 600, google), 't1', google);
    expect(times(next)).toEqual([]);
    expect(next.tasks).toHaveLength(1);
    expect(next.tasks[0].scheduledDate).toBeUndefined();
    expect(next.tasks[0].scheduledTime).toBeUndefined();
  });

  it('clears a day that has no time', () => {
    expect(takeOffCalendar(workspace({ scheduledDate: TODAY }), 't1', google).tasks[0].scheduledDate).toBeUndefined();
  });

  it('keeps a task that came from a calendar block', () => {
    const block = { ...event('10:00', '10:30'), id: 'b1', kind: 'task' as const };
    const next = takeOffCalendar(workspace({ source: 'calendar', sourceId: 'b1', scheduledDate: TODAY, scheduledTime: '10:00' }, [block]), 't1', google);
    expect(next.tasks).toHaveLength(1);
    expect(next.tasks[0].scheduledTime).toBeUndefined();
    expect(next.plans[TODAY].blocks).toEqual([]);
  });
});

it('gives a task a time by hand, then moves the same block', () => {
  const placed = scheduleTask(workspace(), 't1', TODAY, '15:00', google);
  expect(times(placed)).toEqual(['15:00']);
  expect(times(scheduleTask(placed, 't1', TODAY, '17:00', google))).toEqual(['17:00']);
});
