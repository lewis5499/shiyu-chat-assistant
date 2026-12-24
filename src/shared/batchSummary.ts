import { contextDeltaMessages } from './coverage';
import { speaker, usableText, type PersonPortrait } from './people';
import type { Message, Workspace } from './types';

export type BatchAspect = 'chatSummary' | 'memoryMap' | 'myPortrait' | 'otherPortrait' | 'selfPortrait';
export type BatchCoverageState = 'ready' | 'missing' | 'stale' | 'blocked';

export interface BatchChatCoverage {
  messageCount: number;
  lastMessageAt: number;
  summary: 'ready' | 'pending' | 'missing';
  pendingMessageCount: number;
  memoryMap: BatchCoverageState;
  myPortrait: BatchCoverageState;
  otherPortrait: BatchCoverageState;
  otherMemberId?: string;
  otherName?: string;
}

export interface BatchWorkspaceCoverage {
  chats: Record<string, BatchChatCoverage>;
  /** Whether the cross-chat self portrait can be generated from existing summaries. */
  selfPortrait: BatchCoverageState;
  /** Chats that currently have a usable chat summary for the global self portrait. */
  sourceChatCount: number;
}

export interface BatchSummaryRequest {
  chatIds: string[];
  aspects: BatchAspect[];
  /** Re-generate existing memory maps, portraits and the global self portrait. */
  refreshExisting?: boolean;
}

export interface BatchSummaryTask {
  id: string;
  aspect: BatchAspect;
  chatId?: string;
  memberId?: string | null;
  title: string;
  chatName?: string;
}

export interface BatchSummaryPlan {
  tasks: BatchSummaryTask[];
  /** Chat summaries added only because a memory map needs a fresh context first. */
  autoSummaryCount: number;
  /** Uncovered message count across the summary tasks that will run. */
  uncoveredMessages: number;
}

export interface BatchSummaryJobResult {
  taskId: string;
  aspect: BatchAspect;
  title: string;
  chatId?: string;
  status: 'success' | 'failed';
  message: string;
  at: number;
}

export interface BatchSummaryJobSnapshot {
  id: string;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  startedAt: number;
  finishedAt?: number;
  provider: 'deepseek' | 'ollama';
  model: string;
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  autoSummaryCount: number;
  uncoveredMessages: number;
  current?: { index: number; task: BatchSummaryTask; progress?: string } | null;
  cancelling?: boolean;
  lastError?: string;
  stopReason?: string;
  results: BatchSummaryJobResult[];
  request: BatchSummaryRequest;
}

const BATCH_ASPECTS: BatchAspect[] = ['chatSummary', 'memoryMap', 'myPortrait', 'otherPortrait', 'selfPortrait'];
export function isBatchAspect(value: unknown): value is BatchAspect {
  return typeof value === 'string' && (BATCH_ASPECTS as string[]).includes(value);
}

function doctorState(doc: PersonPortrait | undefined, count: number): BatchCoverageState {
  if (!doc?.analysis) return 'missing';
  return doc.analysis.sourceCount === count ? 'ready' : 'stale';
}

/** Summarize a workspace once for the batch picker and for start-plan validation. */
export function analyzeBatchCoverage(workspace: Workspace): BatchWorkspaceCoverage {
  type Stat = { count: number; textCount: number; name: string; order: number };
  const messagesByChat = new Map<string, Message[]>();
  const speakerStats = new Map<string, Map<string | null, Stat>>();
  let order = 0;
  for (const message of workspace.messages) {
    let list = messagesByChat.get(message.chatId);
    if (!list) { list = []; messagesByChat.set(message.chatId, list); }
    list.push(message);
    const id = speaker(message);
    if (id === undefined) continue;
    let stats = speakerStats.get(message.chatId);
    if (!stats) { stats = new Map(); speakerStats.set(message.chatId, stats); }
    const stat = stats.get(id);
    if (stat) {
      stat.count += 1;
      if (usableText(message)) stat.textCount += 1;
      if (message.senderName) stat.name = message.senderName;
    } else {
      stats.set(id, { count: 1, textCount: usableText(message) ? 1 : 0, name: message.senderName || '未命名成员', order: order++ });
    }
  }

  const docs = new Map<string, PersonPortrait>();
  for (const doc of workspace.chatPortraits || []) docs.set(`${doc.chatId}:${doc.memberId ?? ''}`, doc);

  const chats: Record<string, BatchChatCoverage> = {};
  const eligibleChats: string[] = [];
  for (const chat of workspace.chats) {
    const rows = messagesByChat.get(chat.id) || [];
    const context = workspace.contexts?.[chat.id];
    const delta = context?.initialComplete ? contextDeltaMessages(rows, context) : rows;
    const summary: BatchChatCoverage['summary'] = !context?.initialComplete ? 'missing' : delta.length > 0 ? 'pending' : 'ready';
    const statMap = speakerStats.get(chat.id) || new Map<string | null, Stat>();
    const me = statMap.get(null);
    let peers: [string, Stat][] = [];
    for (const [id, stat] of statMap) if (id !== null) peers.push([id, stat]);
    peers.sort((a, b) => b[1].count - a[1].count || a[1].order - b[1].order);
    const [otherId, other] = peers[0] || [];
    const myDoc = docs.get(`${chat.id}:`);
    const otherDoc = otherId ? docs.get(`${chat.id}:${otherId}`) : undefined;
    const myPortrait: BatchCoverageState = !me?.textCount ? 'blocked' : doctorState(myDoc, me.count);
    const otherPortrait: BatchCoverageState = !other?.textCount || !otherId ? 'blocked' : doctorState(otherDoc, other.count);
    let memoryMap: BatchCoverageState = 'missing';
    if (context?.memoryMap) {
      memoryMap = context.memoryMap.fromContextVersion !== undefined && context.memoryMap.fromContextVersion !== context.version ? 'stale' : 'ready';
    }
    const eligible = !!context && ((workspace.digests || []).some((digest) => digest.chatId === chat.id) || context.facts.length > 0 || !!context.rollingSummary);
    if (eligible) eligibleChats.push(chat.id);
    chats[chat.id] = {
      messageCount: rows.length,
      lastMessageAt: rows.length ? rows[rows.length - 1].timestamp : 0,
      summary,
      pendingMessageCount: delta.length,
      memoryMap,
      myPortrait,
      otherPortrait,
      otherMemberId: otherId,
      otherName: other?.name,
    };
  }

  let selfPortrait: BatchCoverageState = 'blocked';
  if (eligibleChats.length) {
    if (!workspace.selfPortrait) selfPortrait = 'missing';
    else {
      const docAt = workspace.selfPortrait.generatedAt;
      selfPortrait = eligibleChats.some((id) => (workspace.contexts[id]?.updatedAt || 0) > docAt) ? 'stale' : 'ready';
    }
  }
  return { chats, selfPortrait, sourceChatCount: eligibleChats.length };
}

/**
 * Expand the selected chats/aspects into individual tasks. The renderer uses the
 * same function for its live preview; the main process recomputes it at start time.
 */
export function planBatchSummaryTasks(
  workspace: Workspace,
  request: BatchSummaryRequest,
  coverage: BatchWorkspaceCoverage = analyzeBatchCoverage(workspace),
): BatchSummaryPlan {
  const aspects = new Set((request.aspects || []).filter(isBatchAspect));
  if (aspects.size === 0) return { tasks: [], autoSummaryCount: 0, uncoveredMessages: 0 };
  const ids = [...new Set((request.chatIds || []).filter((id) => typeof id === 'string' && coverage.chats[id]))];
  const refresh = request.refreshExisting === true;
  const tasks: BatchSummaryTask[] = [];
  let autoSummaryCount = 0;
  let uncoveredMessages = 0;
  for (const chatId of ids) {
    const state = coverage.chats[chatId];
    const chat = workspace.chats.find((item) => item.id === chatId);
    if (!chat) continue;
    const summaryNeeded = state.summary !== 'ready';
    const wantsSummary = aspects.has('chatSummary');
    const wantsMap = aspects.has('memoryMap');
    const needsSummaryFirst = wantsMap && summaryNeeded;
    if ((wantsSummary || needsSummaryFirst) && summaryNeeded) {
      tasks.push({ id: `summary:${chatId}`, aspect: 'chatSummary', chatId, chatName: chat.name, title: `聊天总结 · ${chat.name}` });
      uncoveredMessages += state.pendingMessageCount;
      if (!wantsSummary) autoSummaryCount += 1;
    }
    const needsMap = wantsMap && (summaryNeeded || state.memoryMap !== 'ready' || refresh);
    if (needsMap) tasks.push({ id: `memoryMap:${chatId}`, aspect: 'memoryMap', chatId, chatName: chat.name, title: `记忆导图 · ${chat.name}` });
    if (aspects.has('myPortrait') && state.myPortrait !== 'blocked' && (refresh || state.myPortrait !== 'ready')) {
      tasks.push({ id: `myPortrait:${chatId}`, aspect: 'myPortrait', chatId, memberId: null, chatName: chat.name, title: `我的画像 · ${chat.name}` });
    }
    if (aspects.has('otherPortrait') && state.otherPortrait !== 'blocked' && state.otherMemberId && (refresh || state.otherPortrait !== 'ready')) {
      tasks.push({ id: `otherPortrait:${chatId}`, aspect: 'otherPortrait', chatId, memberId: state.otherMemberId, chatName: chat.name, title: `对方画像 · ${chat.name} · ${state.otherName || '主要成员'}` });
    }
  }
  if (aspects.has('selfPortrait')) {
    const summariesPlanned = tasks.some((task) => task.aspect === 'chatSummary');
    const available = coverage.sourceChatCount > 0 || summariesPlanned;
    if (available && (refresh || coverage.selfPortrait !== 'ready' || summariesPlanned)) {
      tasks.push({ id: 'selfPortrait:global', aspect: 'selfPortrait', title: '全局自我画像' });
    }
  }
  return { tasks, autoSummaryCount, uncoveredMessages };
}