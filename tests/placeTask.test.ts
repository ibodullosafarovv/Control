import { describe, expect, it } from 'vitest';
import {
  blockSpan, dayWindow, freeSpans, nearestStart, needsPlacing, placementsByTask, placeTask, stepStart, type PlaceOptions,
} from '../src/desktop/features/planner/placeTask';
import { savePlan } from '../src/desktop/features/planner/savePlan';
import { INITIAL_APP_DATA } from '../src/desktop/services/defaultData';
import type { ControlAppData, ScheduleBlock, StudyMode, TaskItem } from '../src/desktop/types';

const date = '2026-11-03';
const mode = { ...INITIAL_APP_DATA.modes[0], id: 'homework', name: 'Homework', color: '#ff5a1f' } as StudyMode;
const task = (patch: Partial<TaskItem> = {}): TaskItem => ({
  id: 'essay', title: 'Essay', completed: false, order: 0, createdAt: '2026-11-01T09:00:00.000Z', workMinutes: 60, breakMinutes: 10, cycles: 1, ...patch,
});
const event = (id: string, startTime: string, endTime: string, patch: Partial<ScheduleBlock> = {}): ScheduleBlock => ({
  id, date, startTime, endTime, kind: 'event', modeId: '', modeName: id, modeIcon: '', modeColor: '', workDuration: 0, breakDuration: 0, cycles: 1, status: 'approved', ...patch,
});
const school = event('School', '08:00', '15:00');
const football = event('Football', '17:00', '18:30');
const options = (patch: Partial<PlaceOptions> = {}): PlaceOptions => ({
  date, modes: [mode], placements: new Map(), busy: [school, football].map(blockSpan), within: { start: 480, end: 1380 }, ...patch,
});
const times = (blocks: ScheduleBlock[]) => blocks.map(block => `${block.startTime}-${block.endTime}`);

describe('free time', () => {
  it('leaves out events, including ones that overlap', () => {
    expect(freeSpans([{ start: 600, end: 700 }, { start: 650, end: 660 }, { start: 690, end: 720 }], { start: 540, end: 800 }))
      .toEqual([{ start: 540, end: 600 }, { start: 720, end: 800 }]);
    expect(freeSpans([{ start: 0, end: 1439 }], { start: 480, end: 1380 })).toEqual([]);
  });

  it('counts an event that runs past midnight until the end of its day', () => {
    expect(blockSpan({ startTime: '22:00', endTime: '06:00' })).toEqual({ start: 1320, end: 1439 });
  });

  it('shows 8 to 23 and stretches for anything outside', () => {
    expect(dayWindow([])).toEqual({ start: 480, end: 1380 });
    expect(dayWindow([event('Run', '06:30', '07:00'), event('Holiday', '00:00', '23:59', { allDay: true })])).toEqual({ start: 360, end: 1380 });
    expect(dayWindow([], 22 * 60 + 5)).toEqual({ start: 480, end: 1439 });
  });

  it('finds the closest start that fits', () => {
    const free = [{ start: 480, end: 540 }, { start: 900, end: 1020 }];
    expect(nearestStart(free, 60, 1000)).toBe(960);
    expect(nearestStart(free, 90, 480)).toBe(900);
    expect(nearestStart(free, 200, 480)).toBeUndefined();
  });

  it('steps with the keyboard and jumps over events', () => {
    const free = [{ start: 480, end: 600 }, { start: 700, end: 800 }];
    expect(stepStart(free, 60, 500, 5)).toBe(505);
    expect(stepStart(free, 60, 540, 5)).toBe(700);
    expect(stepStart(free, 60, 700, -5)).toBe(540);
    expect(stepStart(free, 60, 740, 5)).toBe(740);
    expect(stepStart(free, 60, 480, -5)).toBe(480);
  });
});

describe('placing a task', () => {
  it('uses the first free time that is long enough', () => {
    expect(times(placeTask(task(), options()))).toEqual(['15:00-16:00']);
    expect(times(placeTask(task({ workMinutes: 180 }), options()))).toEqual(['18:30-21:30']);
  });

  it('moves a drop off an event', () => {
    expect(times(placeTask(task(), options({ wanted: 17 * 60 })))).toEqual(['16:00-17:00']);
  });

  it('gives every remaining cycle its own block with breaks between them', () => {
    const blocks = placeTask(task({ modeId: mode.id, cycles: 3, cyclesCompleted: 1, workMinutes: 50 }), options());
    expect(times(blocks)).toEqual(['15:00-15:50', '16:00-16:50']);
    expect(blocks.map(block => [block.cycleIndex, block.modeName, block.workDuration])).toEqual([[2, 'Essay · Cycle 2/3', 50], [3, 'Essay · Cycle 3/3', 50]]);
  });

  it('continues after an event and leaves out cycles that do not fit', () => {
    expect(times(placeTask(task({ modeId: mode.id, cycles: 3 }), options()))).toEqual(['15:00-16:00', '18:30-19:30', '19:40-20:40']);
    expect(times(placeTask(task({ modeId: mode.id, cycles: 3 }), options({ within: { start: 480, end: 1140 } })))).toEqual(['15:00-16:00']);
    expect(placeTask(task({ workMinutes: 400 }), options())).toEqual([]);
  });

  it('skips tasks that are finished or already have a time', () => {
    const placed = placeTask(task(), options());
    expect(needsPlacing(task(), [mode], placementsByTask(placed))).toBe(false);
    expect(needsPlacing(task({ completed: true }), [mode], new Map())).toBe(false);
    expect(needsPlacing(task({ source: 'calendar' }), [mode], new Map())).toBe(false);
  });
});

describe('saving the planned day', () => {
  it('keeps the events, saves several tasks at once and gives each its time', () => {
    const tasks = [task(), task({ id: 'maths', title: 'Maths', modeId: mode.id, cycles: 2, workMinutes: 30 })];
    const essay = placeTask(tasks[0], options());
    const maths = placeTask(tasks[1], options({ busy: [school, football, ...essay].map(blockSpan) }));
    const data: ControlAppData = {
      ...INITIAL_APP_DATA, modes: [mode], tasks,
      plans: { [date]: { date, goals: [], timeWindows: [], blocks: [school, football], isApproved: true, updatedAt: 'before' } },
    };
    const base = data.plans[date].blocks;
    const saved = savePlan(data, date, { ...data.plans[date], blocks: [...base, ...essay, ...maths], updatedAt: 'after' },
      { baseBlocks: base, placingCycles: true }, { tasks: undefined, calendarAccountId: undefined } as never);
    expect(saved.plans[date].blocks.map(block => block.modeName)).toEqual(['School', 'Football', 'Essay', 'Maths · Cycle 1/2', 'Maths · Cycle 2/2']);
    expect(saved.tasks.map(item => [item.title, item.scheduledDate, item.scheduledTime])).toEqual([['Essay', date, '15:00'], ['Maths', date, '16:00']]);
  });
});
