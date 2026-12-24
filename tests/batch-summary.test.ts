import { describe, expect, it } from 'vitest';
import type { ChatContext, ChatDigest, Message, SelfPortraitDoc, Workspace } from '../src/shared/types';
import { analyzeBatchCoverage, planBatchSummaryTasks } from '../src/shared/batchSummary';

const NOW = Date.UTC(2026, 11, 24, 8, 0, 0);
const chat = (id: string, name: string, kind: 'private' | 'group' = 'private') => ({
  id, platform: 'wechat' as const, name, kind, color: '#000',
});
const msg = (id: string, chatId: string, self: boolean, senderId: string, text: string, timestamp = NOW): Message => ({
  id, chatId, isSelf: self, senderId, senderName: self ? '我' : senderId, timestamp, type: 'text', text,
});
const ctx = (chatId: string, coveredMessageIds: string[], version = 1, extra: Partial<ChatContext> = {}): ChatContext => ({
  chatId, coveredUntil: NOW, coveredMessageCount: coveredMessageIds.length, coveredMessageIds,
  rollingSummary: '已有摘要', selfSummary: '关于你', facts: [], themes: [], updatedAt: NOW - 10,
  initialComplete: true, version, ...extra,
});
const digest = (chatId: string): ChatDigest => ({
  id: 'd_' + chatId, chatId, createdAt: NOW, engine: 'deepseek', mode: 'baseline', fromTs: 0, toTs: NOW,
  messageCount: 3, headline: '标题', summary: '摘要', keyPoints: [], newTopics: [], nextFocus: [],
  sentimentLabel: '平稳', temperature: 50, evidenceIds: [],
});
const portrait = (chatId: string, memberId: string | null, sourceCount: number) => ({
  chatId, memberId, note: '', analysis: { generatedAt: NOW, provider: 'deepseek' as const, model: 'mock', sourceCount, sampleCount: Math.max(1, sourceCount), items: [] },
});

function fixture() {
  const messages = [
    msg('m1', 'c1', true, 'me', '我喜欢读书'),
    msg('m2', 'c1', false, 'peer1', '我周六去爬山'),
    msg('m3', 'c1', false, 'peer1', '下周再看'),
    msg('m4', 'c2', true, 'me', '我明天开会'),
    msg('m5', 'c2', false, 'peerA', '我记得了'),
    msg('m6', 'c2', false, 'peerA', '周五一起吃饭'),
    msg('m7', 'c2', false, 'peerB', '我也去'),
    msg('m8', 'c3', false, 'unknown', '没有历史总结的聊天'),
  ];
  const contexts: Workspace['contexts'] = {
    c1: ctx('c1', ['m1', 'm2', 'm3'], 2, { memoryMap: { rootTitle: 'A', branches: [], generatedAt: NOW, fromContextVersion: 2 } }),
    c2: ctx('c2', ['m4', 'm5'], 2, { rollingSummary: '', memoryMap: { rootTitle: 'B', branches: [], generatedAt: NOW, fromContextVersion: 1 } }),
  };
  const selfPortrait: SelfPortraitDoc = {
    generatedAt: NOW, sourceChatCount: 1, sourceSummaryCount: 1, headline: '标题', overview: '总览',
    traits: [], strengths: [], growthAreas: [], relationships: [], communicationPatterns: [],
    replyPlaybook: { pauseSteps: [], angles: [], nextLines: [], techniques: [], avoid: [] }, practices: [],
  };
  const ws: Workspace = {
    version: 1, demo: false, selfId: 'me', selfName: '我',
    chats: [chat('c1', '阿一'), chat('c2', '小组', 'group'), chat('c3', '无总结')], messages,
    tasks: [], contexts, digests: [digest('c1')], reports: [], questions: [], exports: [],
    chatPortraits: [portrait('c1', null, 1), portrait('c1', 'peer1', 2), portrait('c2', 'peerA', 2)],
    selfPortrait, createdAt: NOW, updatedAt: NOW,
  };
  return ws;
}

describe('batch summary coverage and plan', () => {
  it('classifies summary, map, portrait and self-portrait coverage', () => {
    const c = analyzeBatchCoverage(fixture());
    expect(c.chats.c1).toMatchObject({ summary: 'ready', pendingMessageCount: 0, memoryMap: 'ready', myPortrait: 'ready', otherPortrait: 'ready', otherName: 'peer1' });
    expect(c.chats.c2).toMatchObject({ summary: 'pending', pendingMessageCount: 2, memoryMap: 'stale', myPortrait: 'missing', otherPortrait: 'ready', otherName: 'peerA' });
    expect(c.chats.c3).toMatchObject({ summary: 'missing', pendingMessageCount: 1, memoryMap: 'missing', myPortrait: 'blocked', otherPortrait: 'blocked' });
    expect(c.selfPortrait).toBe('ready');
    expect(c.sourceChatCount).toBe(1);
  });

  it('only plans missing/pending aspects and adds a summary prerequisite for a stale map', () => {
    const ws = fixture();
    const plan = planBatchSummaryTasks(ws, { chatIds: ['c1', 'c2', 'does-not-exist'], aspects: ['chatSummary', 'memoryMap', 'myPortrait', 'otherPortrait', 'selfPortrait'] });
    expect(plan.tasks.map((t) => t.id)).toEqual(['summary:c2', 'memoryMap:c2', 'myPortrait:c2', 'selfPortrait:global']);
    expect(plan.autoSummaryCount).toBe(0);
    expect(plan.uncoveredMessages).toBe(2);
    expect(planBatchSummaryTasks(ws, { chatIds: ['c3'], aspects: ['memoryMap'] }).tasks.map((t) => t.id)).toEqual(['summary:c3', 'memoryMap:c3']);
    expect(planBatchSummaryTasks(ws, { chatIds: ['c3'], aspects: ['memoryMap'] }).autoSummaryCount).toBe(1);
  });

  it('skips blocked portraits and deduplicates chat selection', () => {
    const ws = fixture();
    const plan = planBatchSummaryTasks(ws, { chatIds: ['c3', 'c3', 'c2'], aspects: ['otherPortrait', 'myPortrait'] });
    expect(plan.tasks.map((t) => t.id)).toEqual(['myPortrait:c2']);
    expect(planBatchSummaryTasks(ws, { chatIds: ['c3'], aspects: ['myPortrait', 'otherPortrait'] }).tasks).toEqual([]);
  });

  it('refreshExisting re-generates existing maps, portraits and self portrait without recounting fresh summaries', () => {
    const ws = fixture();
    const plan = planBatchSummaryTasks(ws, { chatIds: ['c1'], aspects: ['chatSummary', 'memoryMap', 'myPortrait', 'otherPortrait', 'selfPortrait'], refreshExisting: true });
    expect(plan.tasks.map((t) => t.id)).toEqual(['memoryMap:c1', 'myPortrait:c1', 'otherPortrait:c1', 'selfPortrait:global']);
    expect(plan.uncoveredMessages).toBe(0);
  });

  it('accepts a legacy context without coveredMessageIds as pending and preserves message-level dedupe', () => {
    const ws = fixture();
    ws.contexts.c1 = ctx('c1', [], 2);
    delete ws.contexts.c1.coveredMessageIds;
    const c = analyzeBatchCoverage(ws);
    expect(c.chats.c1.summary).toBe('pending');
    expect(c.chats.c1.pendingMessageCount).toBe(3);
  });
});
