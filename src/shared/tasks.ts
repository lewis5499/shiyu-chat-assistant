import type { Task, TaskInput, Workspace } from './types';
import { addDaysKey, endOfDay, fromDateKey, toDateKey } from './periods';

export type Deadline = 'overdue' | 'today' | 'soon' | 'later' | 'none';
export function deadline(task: Pick<Task, 'dueAt' | 'status'>, now = Date.now()): Deadline {
  if (task.status === 'done' || !Number.isFinite(task.dueAt)) return 'none';
  const date = toDateKey(task.dueAt!);
  const today = toDateKey(now);
  if (date < today) return 'overdue';
  if (date === today) return 'today';
  return date <= addDaysKey(today, 7) ? 'soon' : 'later';
}

/** How long an overdue task may stay on the homepage as still actionable. */
export const STALE_TASK_DUE_DAYS = 14;
/** Auto-extracted tasks from source messages older than this are historical noise. */
export const STALE_AUTO_TASK_SOURCE_DAYS = 30;

/**
 * Decide whether an auto-generated / overdue task has become historical noise.
 * It is still kept in the workspace and visible in the full task board, but the
 * homepage should focus on current, actionable items. Manual tasks are never
 * hidden solely because their source message is old; overdue manual tasks are
 * treated the same as automatic ones.
 */
export function isStaleTask(
  task: Pick<Task, 'status' | 'dueAt' | 'origin' | 'createdAt' | 'sourceMessageIds'>,
  sourceTimes?: ReadonlyMap<string, number>,
  now = Date.now(),
): boolean {
  if (task.status === 'done') return false;
  const hasDue = Number.isFinite(task.dueAt);
  if (hasDue && task.dueAt! < now - STALE_TASK_DUE_DAYS * 86400000) return true;
  if (task.origin === 'manual') return false;
  let latestSource = 0;
  for (const id of task.sourceMessageIds || []) latestSource = Math.max(latestSource, sourceTimes?.get(id) || 0);
  const noCurrentDeadline = !hasDue || task.dueAt! < now;
  if (latestSource && latestSource < now - STALE_AUTO_TASK_SOURCE_DAYS * 86400000 && noCurrentDeadline) return true;
  if (!latestSource && task.createdAt < now - STALE_AUTO_TASK_SOURCE_DAYS * 86400000 && noCurrentDeadline) return true;
  return false;
}

export function saveTask(ws: Workspace, input: TaskInput, newId: string, now = Date.now()): Task {
  const existing = input.id ? ws.tasks.find(t => t.id === input.id) : undefined;
  if (input.id && !existing) throw new Error('待办已被删除，请重新打开。');
  if (existing && input.updatedAt !== existing.updatedAt) throw new Error('待办已变更，请重新打开。');
  const title = input.title.trim();
  const detail = input.detail.trim();
  const project = input.project?.trim() || undefined;
  const owner = input.owner?.trim() || undefined;
  if (!title || title.length > 160 || detail.length > 4000 || (owner?.length || 0) > 80 || (project?.length || 0) > 100)
    throw new Error('请检查标题、详情、负责人和项目的长度。');
  if (!['todo', 'doing', 'blocked', 'done'].includes(input.status) || !['high', 'medium', 'low'].includes(input.priority))
    throw new Error('待办状态或优先级无效。');
  const date = input.date;
  const dueAt = date ? endOfDay(fromDateKey(date)) : undefined;
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || toDateKey(dueAt!) !== date)) throw new Error('无效的截止日期。');
  const source = input.messageId ? ws.messages.find(m => m.id === input.messageId) : undefined;
  if (input.messageId && !source) throw new Error('原消息已不在当前工作区。');
  const task: Task = {
    id: existing?.id ?? newId, title, detail, owner, project, status: input.status, priority: input.priority,
    dueAt, dueLabel: date || (!existing?.dueAt ? existing?.dueLabel : undefined),
    origin: 'manual', createdAt: existing?.createdAt ?? now, updatedAt: now,
    sourceMessageIds: existing?.sourceMessageIds ?? (source ? [source.id] : []),
    chatId: existing?.chatId ?? source?.chatId,
  };
  if (existing) ws.tasks[ws.tasks.indexOf(existing)] = task;
  else ws.tasks.unshift(task);
  return task;
}
