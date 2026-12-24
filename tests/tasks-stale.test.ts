import { describe, expect, it } from 'vitest';
import { isStaleTask } from '../src/shared/tasks';
import type { Task } from '../src/shared/types';

const NOW = Date.UTC(2026, 11, 24, 8);
const DAY = 86400000;
const base = (patch: Partial<Task> = {}): Task => ({
  id: 't', title: '待办', detail: '', status: 'todo', priority: 'medium',
  origin: 'deepseek', createdAt: NOW, updatedAt: NOW,
  sourceMessageIds: ['m1'], ...patch,
});

describe('homepage stale task policy', () => {
  it('hides tasks whose due date is more than 14 days in the past (including manual)', () => {
    expect(isStaleTask(base({ dueAt: NOW - 15 * DAY }), undefined, NOW)).toBe(true);
    expect(isStaleTask(base({ dueAt: NOW - 14 * DAY }), undefined, NOW)).toBe(false);
    expect(isStaleTask(base({ dueAt: NOW - 15 * DAY, origin: 'manual' }), undefined, NOW)).toBe(true);
    expect(isStaleTask(base({ status: 'done', dueAt: NOW - 100 * DAY }), undefined, NOW)).toBe(false);
  });

  it('hides automatic tasks from old source messages when they have no current deadline', () => {
    const old = new Map([['m1', NOW - 31 * DAY]]);
    const recent = new Map([['m1', NOW - 5 * DAY]]);
    expect(isStaleTask(base(), old, NOW)).toBe(true);
    expect(isStaleTask(base({ origin: 'manual' }), old, NOW)).toBe(false);
    expect(isStaleTask(base(), recent, NOW)).toBe(false);
    expect(isStaleTask(base({ dueAt: NOW + 3 * DAY }), old, NOW)).toBe(false);
    expect(isStaleTask(base({ status: 'blocked', sourceMessageIds: [] , createdAt: NOW - 40 * DAY }), new Map(), NOW)).toBe(true);
    expect(isStaleTask(base({ status: 'blocked', sourceMessageIds: [] }), new Map(), NOW)).toBe(false);
  });
});
