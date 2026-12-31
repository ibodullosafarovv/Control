import { describe, expect, it } from 'vitest';
import { parseQuickTask } from '../src/desktop/services/quickAdd';

const modes = [{ id: 'm1', name: 'Homework' }, { id: 'm2', name: 'Deep Work' }];
// A Wednesday, ten in the morning.
const now = new Date(2026, 6, 15, 10, 0);
const read = (text: string, ignore?: Parameters<typeof parseQuickTask>[3]) => parseQuickTask(text, modes, now, ignore);

describe('writing a task on one line', () => {
  it('reads a length, a day and a time', () => {
    expect(read('Maths 30m tomorrow 16:00')).toEqual({ title: 'Maths', minutes: 30, date: '2026-07-16', time: '16:00' });
    expect(read('Алгебра 30 мин завтра в 16:00')).toEqual({ title: 'Алгебра', minutes: 30, date: '2026-07-16', time: '16:00' });
  });

  it.each([
    ['Essay 1h30m', 90], ['Essay 1h30', 90], ['Essay 1h 30m', 90], ['Essay 1.5h', 90], ['Essay 2 hours', 120], ['Эссе 2 часа', 120], ['Essay 45 minutes', 45],
  ])('%s', (text, minutes) => expect(read(text).minutes).toBe(minutes));

  it('leaves a number that belongs to the next words', () => {
    expect(read('Read 2h 5 pages')).toEqual({ title: 'Read 5 pages', minutes: 120 });
    expect(read('Maths, exercises 4 to 9')).toEqual({ title: 'Maths, exercises 4 to 9' });
    expect(read('Learn 3x3 matrices')).toEqual({ title: 'Learn 3x3 matrices' });
  });

  it('reads cycles, a mode and a priority', () => {
    expect(read('Physics 2x25 #homework !high')).toEqual({ title: 'Physics', cycles: 2, minutes: 25, modeId: 'm1', priority: 'high' });
  });

  it('puts a time that has passed on tomorrow, and a later one on today', () => {
    expect(read('Call 9am')).toMatchObject({ title: 'Call', time: '09:00', date: '2026-07-16' });
    expect(read('Call 6pm')).toMatchObject({ title: 'Call', time: '18:00', date: '2026-07-15' });
  });

  it('keeps a part as words when told to', () => {
    expect(read('Read 30m tomorrow', new Set(['length']))).toEqual({ title: 'Read 30m', date: '2026-07-16' });
  });
});
