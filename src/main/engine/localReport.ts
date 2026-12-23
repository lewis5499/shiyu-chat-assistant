import type {
  Highlight,
  KeyPoint,
  Message,
  ProgressItem,
  Report,
  SentimentSummary,
  TopicWeight,
  TrendForecast,
} from '../../shared/types';
import type { PeriodInfo } from '../../shared/periods';
import { PERIOD_TYPES, previousPeriod, toDateKey } from '../../shared/periods';
import {
  buildSentimentSummary,
  buildTopics,
  clamp,
  countTypes,
  extractKeywords,
  temperatureFromMessages,
} from './analytics';
import {
  extractHighlights,
  extractKeyPoints,
  extractNewContent,
  extractProgress,
  extractRisks,
  isLowSignal,
  truncate,
} from './extract';

export interface LocalReportInput {
  period: PeriodInfo;
  scopeKey: string;
  scopeLabel: string;
  chatIds: string[];
  messages: Message[];
  prevMessages: Message[];
  previousReport?: Report;
  selfName: string;
  knownNames: string[];
  deltaCount: number;
  contextNote: string;
  now?: number;
}

function countBy<T extends string>(items: T[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of items) out[x] = (out[x] || 0) + 1;
  return out;
}

function reportTitle(period: PeriodInfo): string {
  const s = new Date(period.start);
  if (period.type === 'day') return `${s.getMonth() + 1}月${s.getDate()}日 · 今日简报`;
  if (period.type === 'week') return '本周总结';
  if (period.type === 'month') return `${s.getFullYear()} 年 ${s.getMonth() + 1} 月总结`;
  if (period.type === 'year') return `${s.getFullYear()} 年总结`;
  return `${period.shortLabel} · 总结`;
}

function buildTrend(
  period: PeriodInfo,
  messages: Message[],
  prevMessages: Message[],
  prevTemp: number | undefined,
  currentTemp: number,
  topics: TopicWeight[],
  risks: string[],
  progress: ProgressItem[],
  sentiment: SentimentSummary,
): TrendForecast {
  const count = messages.length;
  const prevCount = prevMessages.length;
  const hasPrev = prevCount > 0;
  const messageDelta = hasPrev ? Math.round(((count - prevCount) / prevCount) * 100) : 0;
  const sentimentDelta = prevTemp === undefined ? 0 : currentTemp - prevTemp;
  const predictedMessages = hasPrev
    ? Math.max(0, Math.round(count * clamp(count / prevCount, 0.6, 1.4)))
    : count;
  let direction: TrendForecast['direction'] = 'stable';
  if (hasPrev && count > 0) {
    const volumeSignal = count / prevCount - 1;
    const tempSignal = sentimentDelta / 100;
    const composite = volumeSignal * 0.65 + tempSignal * 0.8;
    if (composite > 0.085) direction = 'up';
    else if (composite < -0.085) direction = 'down';
  }
  const nextLabel =
    period.type === 'day'
      ? '明天'
      : period.type === 'week'
        ? '下周'
        : period.type === 'month'
          ? '下月'
          : period.type === 'year'
            ? '明年'
            : '接下来';
  const topTopic = topics[0];
  let forecast: string;
  if (!hasPrev) {
    forecast = `上一段时间没有可对比的记录，暂时按现在的消息量估算，${nextLabel}大约会有 ${predictedMessages} 条消息。多记录一段时间后，预测会更准确。`;
  } else if (direction === 'up') {
    forecast = `和上期相比，最近的消息在变多。按现在的趋势，${nextLabel}大约会有 ${predictedMessages} 条消息，可能还是会围绕${topTopic ? `「${topTopic.name}」` : '日常工作和生活'}展开。`;
  } else if (direction === 'down') {
    forecast = `和上期相比，最近的消息少了一些，${nextLabel}预计会有 ${predictedMessages} 条左右。可以趁这段时间把还没做完的事情处理一下。`;
  } else {
    forecast = `${nextLabel}的消息量应该和现在差不多，大约 ${predictedMessages} 条，主要话题可能还是${topTopic ? `「${topTopic.name}」` : '日常工作和生活'}。`;
  }
  const blocked = progress.filter((p) => p.status === 'blocked').length;
  const negTotal = sentiment.negative;
  const risk: TrendForecast['risk'] = negTotal >= 28 || blocked >= 2 || risks.length >= 4
    ? 'high'
    : negTotal >= 12 || blocked >= 1 || risks.length >= 1
      ? 'medium'
      : 'low';
  const drivers: string[] = [];
  if (topTopic) drivers.push(`「${topTopic.name}」占话题讨论的 ${topTopic.weight}%`);
  if (hasPrev) drivers.push(`消息量较上期 ${messageDelta >= 0 ? '+' : ''}${messageDelta}%`);
  else drivers.push('上期数据不足，预测置信度偏低');
  if (prevTemp !== undefined) drivers.push(`情绪温度 ${currentTemp}（${sentimentDelta >= 0 ? '+' : ''}${sentimentDelta}）`);
  else drivers.push(`情绪温度 ${currentTemp}`);
  if (blocked > 0) drivers.push(`识别到 ${blocked} 项阻塞/风险事项`);
  else if (risks.length > 0) drivers.push(`需要留意 ${risks.length} 条风险措辞`);
  return {
    direction,
    messageDelta,
    sentimentDelta,
    nextPeriodLabel: nextLabel,
    predictedMessages,
    forecast,
    drivers: drivers.slice(0, 4),
    risk,
  };
}

function fallbackHighlights(messages: Message[], limit = 3): Highlight[] {
  return [...messages]
    .filter((m) => m.type === 'text' && !isLowSignal(m.text))
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, limit)
    .map((m) => ({
      title: m.isSelf ? '我的原话' : '对话片段',
      text: truncate(m.text, 100),
      messageId: m.id,
      senderName: m.senderName,
      timestamp: m.timestamp,
      tag: '对话片段',
    }));
}

export function generateLocalReport(input: LocalReportInput): Report {
  const now = input.now ?? Date.now();
  const {
    period,
    messages,
    prevMessages,
    scopeKey,
    scopeLabel,
    chatIds,
    previousReport,
    selfName,
    knownNames,
  } = input;
  const topics = buildTopics(messages);
  const keywords = extractKeywords(messages, 14);
  const prevText = prevMessages.map((m) => m.text).join('\n');
  const sentiment = buildSentimentSummary(messages, prevMessages, period.start, period.end);
  const progress = extractProgress(messages, { selfName, knownNames, limit: 7 });
  const keyPoints = extractKeyPoints(messages, prevText, 5);
  const risks = extractRisks(messages, 3);
  const newContent = extractNewContent(messages, prevMessages, prevMessages.length === 0 && !previousReport);
  let highlights = extractHighlights(messages, 4);
  if (highlights.length === 0) highlights = fallbackHighlights(messages, 4);
  const prevTemp =
    prevMessages.some((m) => m.text && m.type !== 'system')
      ? temperatureFromMessages(prevMessages)
      : undefined;
  const trend = buildTrend(period, messages, prevMessages, prevTemp, sentiment.temperature, topics, risks, progress, sentiment);
  const counts = countTypes(messages);
  const statusCounts = countBy(progress.map((p) => p.status));
  const activeChats = new Set(messages.map((m) => m.chatId)).size;
  const activeDays = new Set(messages.map((m) => toDateKey(m.timestamp))).size;
  const topicNames = topics.slice(0, 3).map((t) => `「${t.name}」`).join('、');

  // De-duplicate and keep a traceable source set.
  const evidenceIds = new Set<string>();
  for (const p of progress) p.evidenceIds.forEach((id) => evidenceIds.add(id));
  for (const k of keyPoints) k.evidenceIds.forEach((id) => evidenceIds.add(id));
  for (const h of highlights) evidenceIds.add(h.messageId);
  for (const m of [...messages].reverse()) {
    if (evidenceIds.size >= 48) break;
    if (m.type === 'text' && !isLowSignal(m.text)) evidenceIds.add(m.id);
  }
  const sourceMessageIds = [...evidenceIds];

  const empty = messages.length === 0;
  const weekOrPeriod = period.shortLabel;
  const done = statusCounts.done || 0;
  const doing = statusCounts.doing || 0;
  const blocked = statusCounts.blocked || 0;
  const todo = statusCounts.todo || 0;

  let headline: string;
  let overview: string;
  let keyTakeaway: string;
  if (empty) {
    headline = '这段时间没有聊天记录';
    overview = `「${scopeLabel}」在 ${weekOrPeriod} 内没有可以总结的消息。你可以换一个时间或聊天范围，也可以先导入新的聊天记录。`;
    keyTakeaway = '这段时间没有可总结的内容，可以换个时间再看看。';
  } else {
    const topName = topics[0]?.name || '日常沟通';
    const secondName = topics[1]?.name || '协作推进';
    if (period.type === 'day') {
      headline = done > 0
        ? `今天主要在聊「${topName}」，完成了 ${done} 项工作${blocked > 0 ? `，还有 ${blocked} 项遇到阻碍` : ''}。`
        : blocked > 0
          ? `今天主要在聊「${topName}」，有 ${blocked} 项工作遇到了阻碍。`
          : `今天主要在聊「${topName}」${progress.length > 0 ? `，有 ${progress.length} 项工作值得继续跟进。` : '。'}`;
    } else if (period.type === 'week') {
      headline = `这一周主要在聊「${topName}」，共整理了 ${progress.length} 项工作。`;
    } else if (period.type === 'month') {
      const month = new Date(period.start).getMonth() + 1;
      headline = `${month} 月主要在讨论「${topName}」和「${secondName}」，共整理了 ${progress.length} 项工作。`;
    } else if (period.type === 'year') {
      headline = `${new Date(period.start).getFullYear()} 年共保存了 ${messages.length} 条消息，聊得最多的是「${topName}」，共整理了 ${progress.length} 项工作。`;
    } else {
      headline = `这段时间主要在聊「${topName}」，共整理了 ${progress.length} 项工作。`;
    }
    const doingSentence = progress.length > 0
      ? `其中已完成 ${done} 项，正在进行 ${doing} 项${blocked > 0 ? `，有 ${blocked} 项遇到阻碍` : ''}${todo > 0 ? `，还有 ${todo} 项待处理` : ''}。`
      : '没有整理出明确的工作事项，内容以日常交流和消息同步为主。';
    overview = `${weekOrPeriod}一共有 ${messages.length} 条消息，来自 ${activeChats} 个聊天，涉及 ${activeDays} 天${topicNames ? `，聊得比较多的是 ${topicNames}` : ''}。${doingSentence}情绪温度为 ${sentiment.temperature}，整体聊天氛围是「${sentiment.toneLabel}」。`;
    if (risks.length > 0) overview += `需要留意的是：${risks[0]}。`;
    const firstDoing = progress.find((p) => p.status === 'doing');
    const firstBlocked = progress.find((p) => p.status === 'blocked');
    if (blocked > 0 && firstBlocked) {
      keyTakeaway = `建议先处理「${truncate(firstBlocked.title, 26)}」遇到的问题，再继续推进其他事情。`;
    } else if (done > 0) {
      keyTakeaway = `已经完成 ${done} 项，接下来重点推进「${truncate((firstDoing || progress.find((p) => p.status !== 'done'))?.title || '待确认的事情', 24)}」。`;
    } else if (progress.length > 0) {
      keyTakeaway = `下一步可以确认「${truncate(progress[0].title, 28)}」由谁负责，以及什么时候完成。`;
    } else {
      keyTakeaway = `这段时间主要在聊「${topName}」，下次可以接着聊清楚接下来要做什么。`;
    }
  }

  const report: Report = {
    id: `rpt_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    periodType: period.type,
    periodKey: period.key,
    scopeKey,
    chatIds,
    chatScopeLabel: scopeLabel,
    start: period.start,
    end: period.end,
    generatedAt: now,
    engine: 'local',
    messageCount: messages.length,
    deltaCount: input.deltaCount,
    previousReportId: previousReport?.id,
    sourceMaxTs: messages.reduce((max, m) => Math.max(max, m.timestamp), 0),
    coveredMessageIds: messages.map((m) => m.id),
    version: (previousReport?.version || 0) + 1,
    title: `${reportTitle(period)}${empty ? ' · 暂无记录' : ''}`,
    headline,
    overview,
    keyTakeaway,
    progress,
    keyPoints,
    newContent,
    risks,
    topics,
    keywords,
    trend,
    sentiment,
    highlights,
    sourceMessageIds,
    contextNote: input.contextNote,
  };
  void counts;
  void sentiment.previousTemperature;
  return report;
}

export function periodTypeLabel(type: PeriodInfo['type']): string {
  return PERIOD_TYPES.find((p) => p.value === type)?.label || type;
}

export function buildPrevPeriod(period: PeriodInfo): { start: number; end: number } {
  return previousPeriod(period);
}
