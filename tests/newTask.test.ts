import { describe, expect, it } from 'vitest';
import { INITIAL_MODES } from '../src/desktop/services/defaultData';
import { readNewTask } from '../src/desktop/services/newTask';

const now = new Date(2026, 6, 15, 12);

describe('one written line', () => {
  it('becomes a whole task', () => {
    const { title, options, parts } = readNewTask('Maths 30m tomorrow 16:00 !high', INITIAL_MODES, { now });
    expect(title).toBe('Maths');
    expect(options).toMatchObject({ date: '2026-07-16', time: '16:00', priority: 'high', timing: { work: 30, cycles: 1 }, modeId: INITIAL_MODES[0].id });
    expect(parts.map(item => item.part)).toEqual(['length', 'date', 'time', 'priority']);
  });

  it('has nothing special in plain words', () => {
    expect(readNewTask('Buy milk', INITIAL_MODES, { now })).toMatchObject({ title: 'Buy milk', parts: [] });
  });
});
