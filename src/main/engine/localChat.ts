import type {
  Chat,
  ChatContext,
  ChatDigest,
  MemoryFact,
  Message,
} from '../../shared/types';
import { formatFullDateTime, overlapDurationDays } from '../../shared/periods';
import { contextDeltaMessages } from '../../shared/coverage';
import {
  buildSentimentSummary,
  buildTopics,
  temperatureFromMessages,
} from './analytics';
import {
  extractKeyPoints,
  extractNewContent,
  extractProgress,
  extractRisks,
  isLowSignal,
  truncate,
} from './extract';

export function emptyContext(chatId: string): ChatContext {
  return {
    chatId,
    coveredUntil: 0,
    coveredMessageCount: 0,
    rollingSummary: '',
    facts: [],
    themes: [],
    updatedAt: null,
    initialComplete: false,
    version: 0,
  };
}

export function newMessagesForContext(messages: Message[], context: ChatContext): Message[] {
  return contextDeltaMessages(messages, context);
}

const FACT_HINTS = /(喜欢|不喜欢|偏好|习惯|过敏|不吃|爱喝|最爱|生日|住在|老家|家乡|决定|确定|定了|计划|下周|以后|负责|擅长|担心|希望)/;

function factKind(text: string): MemoryFact['kind'] {
  if (/(喜欢|不喜欢|偏好|习惯|过敏|不吃|爱喝|最爱)/.test(text)) return 'preference';
  if (/(生日|住在|老家|家乡|妈妈|室友|同事|负责|擅长)/.test(text)) return 'person';
  if (/(决定|确定|定了|计划|下周|以后)/.test(text)) return 'event';
  return 'topic';
}

function extractFacts(messages: Message[], existing: MemoryFact[]): MemoryFact[] {
  const seen = new Set(existing.map((f) => f.text.toLowerCase()));
  const out: MemoryFact[] = [];
  for (const m of messages) {
    if (m.type !== 'text' || !m.text || !FACT_HINTS.test(m.text)) continue;
    if (isLowSignal(m.text)) continue;
    for (const clause of m.text.split(/[。！？!?\n；;]/)) {
      const clean = clause.trim();
      if (clean.length < 6 || clean.length > 75) continue;
      if (!FACT_HINTS.test(clean)) continue;
      const text = truncate(clean.replace(/^[，,、\s]+/, ''), 66);
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: `fact_${m.id}_${out.length}`,
        text,
        kind: factKind(text),
        addedAt: Date.now(),
        sourceMessageId: m.id,
      });
      if (out.length >= 6) return out;
    }
  }
  return out;
}

export interface LocalChatDigestInput {
  chat: Chat;
  context: ChatContext;
  delta: Message[];
  previousMessages?: Message[];
  selfName: string;
  knownNames: string[];
  now?: number;
}

export function generateLocalChatDigest(input: LocalChatDigestInput): {
  digest: ChatDigest;
  context: ChatContext;
  progress: ReturnType<typeof extractProgress>;
} {
  const now = input.now ?? Date.now();
  const { chat, context, delta, selfName, knownNames } = input;
  const mode: ChatDigest['mode'] = context.initialComplete && Array.isArray(context.coveredMessageIds) ? 'incremental' : 'baseline';
  const previousAll = input.previousMessages || [];
  const prevText = previousAll.map((m) => m.text).join('\n');
  const progress = extractProgress(delta, { selfName, knownNames, limit: 4 });
  const keyPoints = extractKeyPoints(delta, prevText, 3);
  const risks = extractRisks(delta, 2);
  const newContent = extractNewContent(delta, previousAll, mode === 'baseline' && previousAll.length === 0);
  const topics = buildTopics(delta);
  const fromTs = delta.length > 0 ? delta[0].timestamp : context.coveredUntil;
  const toTs = delta.reduce((max, m) => Math.max(max, m.timestamp), fromTs);
  const span = Math.max(1, overlapDurationDays(fromTs, Math.max(toTs + 1, fromTs + 86400000)));
  const sentiment = buildSentimentSummary(delta, [], fromTs, toTs + 1);
  const temperature = delta.length > 0 ? temperatureFromMessages(delta) : (context.initialComplete ? buildSentimentSummary(previousAll, [], fromTs, toTs + 1).temperature : 50);
  const previousThemes = new Set(context.themes);
  const currentThemes = topics.map((t) => t.name);
  const newTopics = currentThemes.filter((t) => !previousThemes.has(t));
  const evidence = new Set<string>();
  for (const k of keyPoints) k.evidenceIds.forEach((id) => evidence.add(id));
  for (const p of progress) p.evidenceIds.forEach((id) => evidence.add(id));
  for (const m of [...delta].reverse().slice(0, 3)) evidence.add(m.id);

  const headline = (() => {
    if (delta.length === 0) return '这段时间没有新的消息。';
    const first = progress[0];
    if (first) {
      if (first.status === 'blocked') return `有一项事情需要先处理：${truncate(first.title, 30)}`;
      if (first.status === 'done') return `已经完成：${truncate(first.title, 30)}`;
      return truncate(first.title, 36);
    }
    const top = topics[0];
    if (top) return `最近主要聊了「${top.name}」，共有 ${delta.length} 条新消息。`;
    return `新增了 ${delta.length} 条消息。`;
  })();

  const statusText = progress.length > 0
    ? `其中整理了 ${progress.length} 项工作：已完成 ${progress.filter((p) => p.status === 'done').length} 项，正在进行 ${progress.filter((p) => p.status === 'doing').length} 项，还有 ${progress.filter((p) => p.status === 'todo' || p.status === 'blocked').length} 项待处理。`
    : '内容以日常交流和消息同步为主。';
  const summary = delta.length === 0
    ? '上次总结之后没有新的消息。'
    : `${mode === 'baseline' ? `第一次总结看完了全部 ${delta.length} 条历史消息` : `这次接着上次的进度，只看了之后新增的 ${delta.length} 条消息`}（${formatFullDateTime(fromTs).slice(5, 10)} 至 ${formatFullDateTime(toTs).slice(5, 10)}）。${topics.length ? `聊得比较多的是${topics.slice(0, 2).map((t) => `「${t.name}」`).join('和')}。` : '还没有形成明显的话题。'}${statusText}情绪温度为 ${temperature}，整体属于「${sentiment.toneLabel}」。`;

  const nextFocus: string[] = [];
  for (const p of progress) {
    if (p.status !== 'done' && nextFocus.length < 3) nextFocus.push(`${p.status === 'blocked' ? '先处理这个问题' : '接着推进'}：${p.title}`);
  }
  for (const r of risks) {
    if (nextFocus.length < 3 && !nextFocus.some((x) => x.includes(r.slice(0, 8)))) nextFocus.push(`记得留意：${r}`);
  }
  if (nextFocus.length === 0) nextFocus.push('暂时没有新的事情，等有新消息时再总结。');

  const addedFacts = extractFacts(delta, context.facts);
  const nextFacts = [...context.facts, ...addedFacts].slice(-24);
  const nextThemes = [...new Set([...context.themes, ...currentThemes])].slice(-8);
  const nextCoveredIds = [...new Set([...(context.coveredMessageIds || []), ...delta.map((m) => m.id)])];
  const rollingAddition = `【${formatFullDateTime(now).slice(0, 16)}｜${mode === 'baseline' ? '第一次总结' : `新增 ${delta.length} 条消息`}】${headline}${summary}`;
  const nextRolling = context.rollingSummary
    ? `${context.rollingSummary}\n${rollingAddition}`.slice(-2400)
    : rollingAddition.slice(0, 2400);

  const digest: ChatDigest = {
    id: `cd_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    chatId: chat.id,
    createdAt: now,
    engine: 'local',
    mode,
    fromTs,
    toTs,
    messageCount: delta.length,
    headline,
    summary,
    keyPoints: keyPoints.map((k) => ({
      title: k.title,
      detail: k.detail,
      isNew: k.isNew,
      evidenceIds: k.evidenceIds,
    })),
    newTopics: newTopics.length > 0 ? newTopics : newContent.filter((s) => s.startsWith('新聊到的话题：')).flatMap((s) => s.replace('新聊到的话题：', '').split('、')),
    nextFocus: nextFocus.slice(0, 3),
    sentimentLabel: sentiment.toneLabel,
    temperature,
    evidenceIds: [...evidence],
  };

  const nextContext: ChatContext = {
    ...context,
    coveredUntil: Math.max(context.coveredUntil, toTs),
    coveredMessageCount: nextCoveredIds.length,
    coveredMessageIds: nextCoveredIds,
    rollingSummary: nextRolling,
    facts: nextFacts,
    themes: nextThemes,
    updatedAt: now,
    initialComplete: true,
    version: context.version + 1,
  };
  void span;
  return { digest, context: nextContext, progress };
}
