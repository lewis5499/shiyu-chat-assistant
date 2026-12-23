import type {
  ChatContext,
  ChatDigest,
  ChatMemoryMapDoc,
  MemoryMapNode,
} from './types';
import { formatFullDateTime } from './periods';

function shortTitle(text: string, max = 28): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function evidenceOf(ids?: string[]): { evidenceIds?: string[] } {
  const unique = [...new Set((ids || []).filter(Boolean))].slice(0, 8);
  return unique.length ? { evidenceIds: unique } : {};
}

/**
 * Build an offline, expandable starting mind map from already saved summaries
 * and long-term memory. No AI/API is involved; AI can later regenerate a more
 * detailed layered map, or expand individual leaves on explicit user action.
 */
export function buildLocalMemoryMap(
  chatName: string,
  context: ChatContext | undefined,
  digests: ChatDigest[],
): ChatMemoryMapDoc {
  const ordered = [...digests].sort((a, b) => a.createdAt - b.createdAt);
  const latest = ordered[ordered.length - 1];
  const branches: MemoryMapNode[] = [];

  /* 1. 时间主线 */
  const timelineChildren: MemoryMapNode[] = ordered.map((digest, index) => {
    const childNodes: MemoryMapNode[] = digest.keyPoints.map((point, pointIndex) => ({
      id: `local-timeline-${index}-p${pointIndex}`,
      title: point.title,
      summary: point.detail,
      ...evidenceOf(point.evidenceIds),
    }));
    if (digest.newTopics.length > 0) {
      childNodes.push({ id: `local-timeline-${index}-topics`, title: '新聊到的话题', summary: digest.newTopics.join('、') });
    }
    if (digest.nextFocus.length > 0) {
      childNodes.push({ id: `local-timeline-${index}-focus`, title: '下次可以接着聊', summary: digest.nextFocus.join('；') });
    }
    return {
      id: `local-timeline-${index}`,
      title: `${formatFullDateTime(digest.createdAt).slice(0, 10)} · ${digest.headline}`,
      summary: digest.summary,
      ...evidenceOf(digest.evidenceIds),
      ...(childNodes.length ? { children: childNodes } : {}),
    };
  });
  if (timelineChildren.length === 0) {
    timelineChildren.push({ id: 'local-timeline-empty', title: '还没有总结记录', summary: '先手动点一次总结，这里会按时间出现每个阶段的变化。' });
  }
  branches.push({
    id: 'local-timeline',
    title: '时间主线',
    summary: ordered.length ? `按时间串起 ${ordered.length} 次总结，从 ${formatFullDateTime(ordered[0].createdAt).slice(0, 10)} 到 ${formatFullDateTime(latest!.createdAt).slice(0, 10)}。` : '还没有总结时间线。',
    children: timelineChildren,
  });

  /* 2. 事件主线 */
  const eventNodes: MemoryMapNode[] = [];
  const eventSeen = new Set<string>();
  ordered.slice().reverse().forEach((digest, digestIndex) => {
    digest.keyPoints.forEach((point, pointIndex) => {
      const key = point.title.trim();
      if (eventSeen.has(key)) return;
      eventSeen.add(key);
      eventNodes.push({
        id: `local-events-${digestIndex}-${pointIndex}`,
        title: point.title,
        summary: point.detail,
        ...evidenceOf(point.evidenceIds),
      });
    });
  });
  (context?.facts || []).filter((fact) => fact.kind === 'event').forEach((fact, index) => {
    const key = shortTitle(fact.text, 40);
    if (eventSeen.has(key)) return;
    eventSeen.add(key);
    eventNodes.push({
      id: `local-events-fact-${index}`,
      title: shortTitle(fact.text, 30),
      summary: fact.text,
      ...evidenceOf(fact.sourceMessageId ? [fact.sourceMessageId] : []),
    });
  });
  branches.push({
    id: 'local-events',
    title: '事件主线',
    summary: eventNodes.length ? '重要事件、转折、约定和状态变化（按最近出现排序）。' : '还没有归纳出明确事件。',
    children: eventNodes.length ? eventNodes.slice(0, 18) : [{ id: 'local-events-empty', title: '暂无明确事件', summary: '可以在纠偏对话框或手动总结里补充。' }],
  });

  /* 3. 人物与关系 */
  const peopleNodes = (context?.facts || []).filter((fact) => fact.kind === 'person').map((fact, index) => ({
    id: `local-people-${index}`,
    title: shortTitle(fact.text, 30),
    summary: fact.text,
    ...evidenceOf(fact.sourceMessageId ? [fact.sourceMessageId] : []),
  }));
  branches.push({
    id: 'local-people',
    title: '人物与关系',
    summary: peopleNodes.length ? `长期记忆里的 ${peopleNodes.length} 条人物与关系线索。` : '还没有人物与关系的长期记忆。',
    children: peopleNodes.length ? peopleNodes.slice(0, 16) : [{ id: 'local-people-empty', title: '暂无人物线索', summary: '下次手动总结或纠偏时，可以请 AI 多记录人物与关系。' }],
  });

  /* 4. 关于你 */
  const selfText = context?.selfSummary || latest?.selfSummary || '';
  const selfChildren: MemoryMapNode[] = ordered
    .filter((digest) => digest.selfSummary)
    .map((digest, index) => ({
      id: `local-self-${index}`,
      title: `${formatFullDateTime(digest.createdAt).slice(0, 10)} · 关于你`,
      summary: digest.selfSummary,
    }));
  branches.push({
    id: 'local-self',
    title: '关于你',
    summary: selfText || '还没有单独总结“你”；下次手动总结或 AI 纠偏时会补上。',
    children: selfChildren.length ? selfChildren : (selfText ? [{ id: 'local-self-current', title: '当前关于你的总结', summary: selfText }] : [{ id: 'local-self-empty', title: '等待补充', summary: '在聊天里点「纠偏」直接告诉 AI 你的近况和想法。' }]),
  });

  /* 5. 偏好与习惯 */
  const preferenceNodes = (context?.facts || []).filter((fact) => fact.kind === 'preference').map((fact, index) => ({
    id: `local-preferences-${index}`,
    title: shortTitle(fact.text, 30),
    summary: fact.text,
    ...evidenceOf(fact.sourceMessageId ? [fact.sourceMessageId] : []),
  }));
  branches.push({
    id: 'local-preferences',
    title: '偏好与习惯',
    summary: preferenceNodes.length ? `${preferenceNodes.length} 条长期偏好、口味、作息或雷点。` : '还没有偏好与习惯的长期记忆。',
    children: preferenceNodes.length ? preferenceNodes.slice(0, 16) : [{ id: 'local-preferences-empty', title: '暂无偏好记录', summary: '可以在总结或纠偏对话里补充。' }],
  });

  /* 6. 话题脉络 */
  const topicNodes: MemoryMapNode[] = [];
  const topicSeen = new Set<string>();
  (context?.themes || []).forEach((theme, index) => {
    if (!theme || topicSeen.has(theme)) return;
    topicSeen.add(theme);
    topicNodes.push({ id: `local-topics-theme-${index}`, title: theme, summary: '长期常聊话题' });
  });
  ordered.slice().reverse().forEach((digest, digestIndex) => {
    digest.newTopics.forEach((topic, topicIndex) => {
      if (!topic || topicSeen.has(topic)) return;
      topicSeen.add(topic);
      topicNodes.push({ id: `local-topics-new-${digestIndex}-${topicIndex}`, title: topic, summary: '近期新聊到的话题' });
    });
  });
  (context?.facts || []).filter((fact) => fact.kind === 'topic').forEach((fact, index) => {
    topicNodes.push({ id: `local-topics-fact-${index}`, title: shortTitle(fact.text, 30), summary: fact.text });
  });
  branches.push({
    id: 'local-topics',
    title: '话题脉络',
    summary: topicNodes.length ? `${topicNodes.length} 个长期与近期话题。` : '还没有话题记录。',
    children: topicNodes.length ? topicNodes.slice(0, 20) : [{ id: 'local-topics-empty', title: '暂无话题', summary: '总结后会按常聊话题归纳到这里。' }],
  });

  /* 7. 后续跟进 */
  const focusSeen = new Set<string>();
  const focusNodes: MemoryMapNode[] = [];
  ordered.slice().reverse().forEach((digest, digestIndex) => {
    digest.nextFocus.forEach((item, index) => {
      if (!item || focusSeen.has(item)) return;
      focusSeen.add(item);
      focusNodes.push({ id: `local-follow-${digestIndex}-${index}`, title: shortTitle(item, 34), summary: item });
    });
  });
  branches.push({
    id: 'local-followups',
    title: '后续跟进',
    summary: focusNodes.length ? `${focusNodes.length} 件下次可以接着聊或需要确认的事。` : '暂时没有明确的后续跟进事项。',
    children: focusNodes.length ? focusNodes.slice(0, 12) : [{ id: 'local-follow-empty', title: '暂无待跟进', summary: '有新总结后这里会出现待确认、待兑现的事。' }],
  });

  /* 8. 人工纠偏（有才显示） */
  if (context?.correctionNotes?.length) {
    branches.push({
      id: 'local-corrections',
      title: '人工纠偏',
      summary: '这些是你明确纠正过的内容，优先级高于旧总结和聊天原文。',
      children: context.correctionNotes.slice(-10).map((note, index) => ({
        id: `local-correction-${index}`,
        title: `纠偏 ${index + 1}`,
        summary: note.text,
      })),
    });
  }

  return {
    rootTitle: `${chatName} · 记忆导图`,
    branches,
    generatedAt: Date.now(),
  };
}
