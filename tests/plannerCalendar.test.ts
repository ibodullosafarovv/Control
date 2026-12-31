import { expect, it, vi } from 'vitest';
import { daysTitle, isWeekend, weekOf, weekdayIndex } from '../src/desktop/features/planner/days';
import { edgeHold, sideAt } from '../src/desktop/features/planner/edgeHold';
import { firstBlock, neighbour } from '../src/desktop/features/planner/walkBlocks';
import { canBeWholeDay, shiftTimes, toTimed, toWholeDay } from '../src/desktop/features/planner/wholeDay';
import type { DayPlan, ScheduleBlock, StudyMode, TaskItem } from '../src/desktop/types';

const block = (id: string, date: string, startTime: string, endTime: string, extra: Partial<ScheduleBlock> = {}): ScheduleBlock => ({
  id, date, startTime, endTime, modeId: '', modeName: id, modeIcon: '', modeColor: '', workDuration: 0, breakDuration: 0, cycles: 1, status: 'approved', kind: 'event', ...extra,
});
const plan = (date: string, blocks: ScheduleBlock[]): DayPlan => ({ date, goals: [], timeWindows: [], isApproved: true, updatedAt: '', blocks });

it('a week holds its seven days across a new year', () => {
  const week = weekOf('2026-12-31');
  expect([week[0], week[6], week.length]).toEqual(['2026-12-28', '2027-01-03', 7]);
  expect(weekOf('2026-12-31', 0)[0]).toEqual('2026-12-27');
  expect(weekdayIndex('2027-01-03')).toEqual(6);
  expect(['2027-01-01', '2027-01-02', '2027-01-03'].map(isWeekend)).toEqual([false, true, true]);
});

it('the title names the day or the week, and the year only when it is another one', () => {
  expect(daysTitle(['2026-12-31'], '2026-12-31')).toEqual('Thu, Dec 31');
  expect(daysTitle(['2027-01-01'], '2026-12-31')).toEqual('Fri, Jan 1, 2027');
  expect(daysTitle(weekOf('2026-12-31'), '2026-12-31')).toEqual('Dec 28 to Jan 3');
  expect(daysTitle(weekOf('2026-12-16'), '2026-12-31')).toEqual('Dec 14 to 20');
});

it('an event goes to all day and back without its old Google times', () => {
  const event = block('e', '2026-12-31', '17:00', '18:30', { googleStart: 'x', googleEnd: 'y' });
  const whole = toWholeDay(event, '2027-01-01');
  expect([whole.date, whole.allDay, whole.googleStart, whole.googleEnd]).toEqual(['2027-01-01', true, undefined, undefined]);
  const timed = toTimed(whole, '2027-01-02', 23 * 60 + 30, undefined, [])!;
  expect([timed.date, timed.allDay, timed.startTime, timed.endTime]).toEqual(['2027-01-02', undefined, '22:59', '23:59']);
});

it('a task gets its own length back when it leaves all day', () => {
  const mode = { id: 'm', name: 'Read', workDuration: 25, breakDuration: 5, cycles: 1 } as StudyMode;
  const task = { id: 't', title: 'Read', modeId: 'm', workMinutes: 40, cycles: 1 } as TaskItem;
  const whole = toWholeDay(block('b', '2026-12-31', '10:00', '10:40', { kind: 'task', taskId: 't', modeId: 'm' }), '2026-12-31');
  const timed = toTimed(whole, '2026-12-31', 600, task, [mode])!;
  expect([timed.startTime, timed.endTime, timed.timerEnabled]).toEqual(['10:00', '10:40', undefined]);
});

it('reminders and single cycles keep their time', () => {
  expect(canBeWholeDay(block('e', '', '10:00', '11:00'))).toEqual(true);
  expect(canBeWholeDay(block('r', '', '10:00', '10:00', { kind: 'reminder' }))).toEqual(false);
  expect(canBeWholeDay(block('c', '', '10:00', '11:00', { kind: 'task', cycleIndex: 1 }))).toEqual(false);
});

it('moving by keyboard keeps the length and stays inside the day', () => {
  expect(shiftTimes({ startTime: '10:00', endTime: '10:50' }, 15)).toEqual({ start: 615, end: 665 });
  expect(shiftTimes({ startTime: '00:05', endTime: '01:05' }, -15)).toEqual({ start: 0, end: 60 });
  expect(shiftTimes({ startTime: '22:50', endTime: '23:50' }, 15)).toEqual({ start: 1379, end: 1439 });
});

it('arrows walk through a day and to the closest time on another day', () => {
  const [mon, tue, wed] = ['2026-12-28', '2026-12-29', '2026-12-30'];
  const plans = {
    [mon]: plan(mon, [block('b', mon, '15:00', '16:00'), block('a', mon, '09:00', '10:00'), block('all', mon, '00:00', '23:59', { allDay: true })]),
    [wed]: plan(wed, [block('early', wed, '08:00', '09:00'), block('late', wed, '16:00', '17:00')]),
  };
  const [b, a, all] = plans[mon].blocks;
  const days = [mon, tue, wed];
  expect(neighbour(a, 'ArrowDown', days, plans)?.id).toEqual('b');
  expect(neighbour(a, 'ArrowUp', days, plans)).toEqual(all);
  expect(neighbour(b, 'ArrowDown', days, plans)).toEqual(undefined);
  expect(neighbour(b, 'ArrowRight', days, plans)?.id).toEqual('late');
  expect(neighbour(a, 'ArrowRight', days, plans)?.id).toEqual('early');
  expect(neighbour(b, 'ArrowLeft', days, plans)).toEqual(undefined);
  expect(firstBlock(days, plans, wed, 10 * 60)?.id).toEqual('late');
  expect(firstBlock(days, {}, wed, 0)).toEqual(undefined);
});

it('holding at an edge turns after a moment, again while held, and stops when let go', () => {
  vi.useFakeTimers();
  const turns: number[] = [];
  const hold = edgeHold(direction => turns.push(direction));
  const box = { left: 100, right: 900 };
  expect([sideAt(box, 110), sideAt(box, 500), sideAt(box, 890)]).toEqual([-1, 0, 1]);
  hold(1); vi.advanceTimersByTime(500); hold(1);
  expect(turns).toEqual([]);
  vi.advanceTimersByTime(60); vi.advanceTimersByTime(900);
  expect(turns).toEqual([1, 1]);
  hold(-1); vi.advanceTimersByTime(400); hold(0); vi.advanceTimersByTime(5000);
  expect(turns).toEqual([1, 1]);
  vi.useRealTimers();
});
