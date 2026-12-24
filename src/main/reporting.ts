import type {
  ChatDigest,
  ChatSummaryResponse,
  ProgressItem,
  Report,
  SummaryResponse,
  Task,
  Workspace,
} from '../shared/types';
import type { PeriodInfo } from '../shared/periods';
import { isStaleTask } from '../shared/tasks';
import { reportDeltaMessages } from '../shared/coverage';
import {
  findReport,
  previousPeriod,
  resolveScope,
} from '../shared/periods';
import { generateLocalReport } from './engine/localReport';
import {
  emptyContext,
  generateLocalChatDigest,
  newMessagesForContext,
} from './engine/localChat';
import { extractProgressAsTasks } from './engine/extract';

export function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[\s，。！？、；：,.!?;:"'“”‘’（）()【】\[\]]/g, '').slice(0, 28);
}

/** Keep a bounded history per chat so a long-running workspace stays responsive. */
export function capWorkspaceDigests(workspace: Workspace, perChat = 80): void {
  const currentCounts = new Map<string, number>();
  for (const digest of workspace.digests) currentCounts.set(digest.chatId, (currentCounts.get(digest.chatId) || 0) + 1);
  const anyChatTooLong = [...currentCounts.values()].some((count) => count > perChat);
  if (workspace.digests.length <= 180 && !anyChatTooLong) return;
  const sorted = [...workspace.digests].sort((a, b) => b.createdAt - a.createdAt);
  const counts = new Map<string, number>();
  const keep = new Set<string>();
  for (const digest of sorted) {
    if (keep.size >= perChat * 8) break;
    const used = counts.get(digest.chatId) || 0;
    if (used >= perChat) continue;
    counts.set(digest.chatId, used + 1);
    keep.add(digest.id);
  }
  workspace.digests = workspace.digests.filter((digest) => keep.has(digest.id));
}

export function mergeTasksIntoWorkspace(
  workspace: Workspace,
  incoming: Task[],
  now = Date.now(),
): number {
  let added = 0;
  const wantedSources = new Set(incoming.flatMap((t) => t.sourceMessageIds || []));
  const sourceTimes = new Map<string, number>();
  if (wantedSources.size) {
    for (const message of workspace.messages) if (wantedSources.has(message.id)) sourceTimes.set(message.id, message.timestamp);
  }
  const usable = incoming.filter((task) => !isStaleTask(task, sourceTimes, now));
  const seen = new Set(workspace.tasks.map((t) => `${t.chatId || ''}|${normalizeTitle(t.title)}`));
  const ids = new Set(workspace.tasks.map((t) => t.id));
  for (const task of usable) {
    const key = `${task.chatId || ''}|${normalizeTitle(task.title)}`;
    if (seen.has(key)) continue;
    if (ids.has(task.id)) {
      let n = 2;
      while (ids.has(`${task.id}_${n}`)) n += 1;
      task.id = `${task.id}_${n}`;
    }
    seen.add(key);
    ids.add(task.id);
    workspace.tasks.push(task);
    added += 1;
  }
  // Keep the automatic suggestion cache bounded without discarding user work.
  const generated = workspace.tasks.filter(t => t.origin !== 'manual');
  if (generated.length > 140) {
    const keep = new Set(generated.sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || b.updatedAt - a.updatedAt).slice(0, 140));
    workspace.tasks = workspace.tasks.filter(t => t.origin === 'manual' || keep.has(t));
  }
  workspace.updatedAt = Date.now();
  return added;
}

function taskFromProgress(
  p: ProgressItem,
  workspace: Workspace,
  now: number,
  origin: 'local' | 'deepseek',
): Task {
  const chatId = workspace.messages.find((m) => m.id === p.evidenceIds[0])?.chatId;
  const dueSoon = p.dueAt !== undefined && p.dueAt - now < 3 * 86400000;
  return {
    id: `task_${p.evidenceIds[0] || p.id}`,
    title: p.title,
    detail: p.detail,
    status: p.status,
    owner: p.owner,
    dueAt: p.dueAt,
    dueLabel: p.dueLabel,
    project: p.project,
    priority: p.status === 'blocked' || dueSoon ? 'high' : 'medium',
    chatId,
    sourceMessageIds: p.evidenceIds,
    createdAt: now,
    updatedAt: now,
    origin,
  };
}

export function tasksFromProgress(
  progress: ProgressItem[],
  workspace: Workspace,
  now: number,
  origin: 'local' | 'deepseek',
): Task[] {
  return progress
    .filter((p) => p.status !== 'done')
    .map((p) => taskFromProgress(p, workspace, now, origin));
}

export function scopeChatIds(workspace: Workspace, scopeKey: string): { chatIds: string[]; label: string } {
  const scope = resolveScope(scopeKey, workspace.chats);
  return {
    chatIds: scope.chatIds === null ? workspace.chats.map((c) => c.id) : scope.chatIds,
    label: scope.label,
  };
}

export function messagesInPeriod(
  workspace: Workspace,
  period: Pick<PeriodInfo, 'start' | 'end'>,
  chatIds: string[],
): import('../shared/types').Message[] {
  const set = new Set(chatIds);
  return workspace.messages
    .filter((m) => set.has(m.chatId) && m.timestamp >= period.start && m.timestamp < period.end)
    .sort((a, b) => a.timestamp - b.timestamp);
}

export function chatMessages(workspace: Workspace, chatId: string): import('../shared/types').Message[] {
  return workspace.messages.filter((m) => m.chatId === chatId).sort((a, b) => a.timestamp - b.timestamp);
}

export interface LocalSummaryResult extends SummaryResponse {
  period: PeriodInfo;
  chatIds: string[];
  scopeLabel: string;
}

export function generateLocalSummaryInWorkspace(
  workspace: Workspace,
  period: PeriodInfo,
  scopeKey: string,
  opts: { force?: boolean; now?: number } = {},
): LocalSummaryResult {
  const now = opts.now ?? Date.now();
  const { chatIds, label } = scopeChatIds(workspace, scopeKey);
  const previousReport = findReport(workspace.reports, period.key, scopeKey);
  const messages = messagesInPeriod(workspace, period, chatIds);
  const deltaCount = previousReport ? reportDeltaMessages(messages, previousReport).length : messages.length;
  if (previousReport && previousReport.engine === 'local' && deltaCount === 0 && !opts.force) {
    return { report: previousReport, reused: true, addedTasks: 0, period, chatIds, scopeLabel: label };
  }
  const pp = previousPeriod(period);
  const prevMessages = messagesInPeriod(workspace, pp, chatIds);
  const knownNames = [
    ...new Set(workspace.chats.flatMap((c) => [c.name, ...(c.members || [])])),
  ];
  const contextNote = previousReport
    ? deltaCount > 0
      ? `这份总结在上一版（第 ${previousReport.version} 版，使用${previousReport.engine === 'deepseek' ? ' DeepSeek' : '本地分析'}）的基础上，加入了新增的 ${deltaCount} 条消息，之前的结论仍然保留。`
      : `这份总结在上一版（第 ${previousReport.version} 版，使用${previousReport.engine === 'deepseek' ? ' DeepSeek' : '本地分析'}）的基础上重新生成，之前的结论仍然保留。`
    : messages.length > 0
      ? `第一次生成这份总结，看了所选范围内的全部 ${messages.length} 条消息${prevMessages.length === 0 && period.type !== 'day' ? '，之后会以此为基础只总结新消息' : ''}。`
      : '所选范围内没有可以总结的消息。';
  const report = generateLocalReport({
    period,
    scopeKey,
    scopeLabel: label,
    chatIds,
    messages,
    prevMessages,
    previousReport,
    selfName: workspace.selfName,
    knownNames,
    deltaCount,
    contextNote,
    now,
  });
  workspace.reports = workspace.reports.filter((r) => r.id !== previousReport?.id).concat(report);
  const incoming = tasksFromProgress(report.progress, workspace, now, 'local').slice(0, 10);
  const addedTasks = mergeTasksIntoWorkspace(workspace, incoming, now);
  return { report, reused: false, addedTasks, period, chatIds, scopeLabel: label };
}

export function generateLocalChatSummaryInWorkspace(
  workspace: Workspace,
  chatId: string,
  opts: { now?: number; force?: boolean } = {},
): ChatSummaryResponse {
  const now = opts.now ?? Date.now();
  const chat = workspace.chats.find((c) => c.id === chatId);
  if (!chat) throw new Error('找不到这个聊天。');
  const context = workspace.contexts[chatId] || emptyContext(chatId);
  const all = chatMessages(workspace, chatId);
  const delta = newMessagesForContext(all, context);
  if (delta.length === 0 && context.initialComplete && Array.isArray(context.coveredMessageIds)) {
    return { digest: null, unchanged: true, context, addedTasks: 0 };
  }
  const coveredBefore = new Set(context.coveredMessageIds || []);
  const previousMessages = context.initialComplete && Array.isArray(context.coveredMessageIds)
    ? all.filter((m) => coveredBefore.has(m.id))
    : [];
  const knownNames = [...new Set([chat.name, ...(chat.members || [])])];
  const result = generateLocalChatDigest({
    chat,
    context,
    delta,
    previousMessages,
    selfName: workspace.selfName,
    knownNames,
    now,
  });
  workspace.contexts[chatId] = result.context;
  workspace.digests.push(result.digest);
  capWorkspaceDigests(workspace);
  const addedTasks = mergeTasksIntoWorkspace(
    workspace,
    tasksFromProgress(result.progress, workspace, now, 'local').slice(0, 4),
    now,
  );
  workspace.updatedAt = now;
  return { digest: result.digest, unchanged: false, context: result.context, addedTasks };
}

export function localContextForReport(
  workspace: Workspace,
  chatId: string,
  messages: import('../shared/types').Message[],
  now: number,
): void {
  // Seed helper: folds a full chat history into a context without creating extra digests.
  const chat = workspace.chats.find((c) => c.id === chatId);
  if (!chat || messages.length === 0) return;
  const context = emptyContext(chatId);
  const knownNames = [...new Set([chat.name, ...(chat.members || [])])];
  const res = generateLocalChatDigest({
    chat,
    context,
    delta: messages,
    previousMessages: [],
    selfName: workspace.selfName,
    knownNames,
    now,
  });
  workspace.contexts[chatId] = res.context;
}

export function updateContextFromReportLight(
  workspace: Workspace,
  chatIds: string[],
  periodEnd: number,
  report: Report,
  now: number,
  engine: 'local' | 'deepseek',
): void {
  // For DeepSeek report generation we keep the numeric coverage cursor in sync;
  // detailed rolling memory is updated when per-chat incremental summaries run.
  for (const chatId of chatIds) {
    const context = workspace.contexts[chatId] || emptyContext(chatId);
    if (!context.initialComplete) continue;
    const all = chatMessages(workspace, chatId);
    const newOnes = all.filter((m) => m.timestamp > context.coveredUntil && m.timestamp < periodEnd);
    if (newOnes.length === 0) continue;
    workspace.contexts[chatId] = {
      ...context,
      coveredUntil: Math.max(context.coveredUntil, ...newOnes.map((m) => m.timestamp)),
      coveredMessageCount: context.coveredMessageCount + newOnes.length,
      updatedAt: now,
    };
  }
  void report;
  void engine;
}

export type { ChatDigest };
