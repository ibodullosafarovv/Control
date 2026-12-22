import { describe, expect, it } from 'vitest';
import { movePriorityTask, priorityQueue } from '../src/desktop/services/taskPriorityQueue';
import type { TaskItem } from '../src/desktop/types';

const task = (id: string, values: Partial<TaskItem> = {}): TaskItem => ({ id, title: id, completed: false, order: 0, createdAt: '', ...values });

describe('priority queue', () => {
  it('uses manual order within priority and promotes the next eligible task', () => {
    const tasks = [task('medium'), task('future', { priority: 'high', scheduledDate: '2026-12-11' }), task('high', { priority: 'high' }), task('low', { priority: 'low' })];
    expect(priorityQueue(tasks, '2026-12-10', '12:00').main?.id).toBe('high');
    expect(priorityQueue(tasks.map(t => t.id === 'high' ? { ...t, completed: true } : t), '2026-12-10', '12:00').main?.id).toBe('medium');
    expect(priorityQueue(tasks, '2026-12-11', '12:00').main?.id).toBe('future');
  });
  it('moves across and within groups without losing task fields or completed tasks', () => {
    const tasks = [task('a'), task('b', { priority: 'high' }), task('c', { priority: 'high' }), task('done', { completed: true })];
    const moved = movePriorityTask(tasks, 'a', 'high', 'c', true);
    expect(priorityQueue(moved, '2026-12-10', '12:00').ordered.map(t => t.id)).toEqual(['b', 'c', 'a']);
    expect(moved.find(t => t.id === 'a')?.priority).toBe('high');
    expect(moved.find(t => t.id === 'done')).toEqual(tasks[3]);
    expect(movePriorityTask(moved, 'a', 'low').find(t => t.id === 'a')?.priority).toBe('low');
    expect(movePriorityTask(moved, 'a', 'high', 'missing')).toBe(moved);
  });
});
