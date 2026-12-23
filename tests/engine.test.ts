import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDemoWorkspace } from '../src/main/seed';
import {
  resolvePeriod,
  shiftPeriod,
  previousPeriod,
  findReport,
  toDateKey,
} from '../src/shared/periods';
import {
  generateLocalSummaryInWorkspace,
  generateLocalChatSummaryInWorkspace,
  chatMessages,
} from '../src/main/reporting';
import { emptyContext, newMessagesForContext } from '../src/main/engine/localChat';
import { retrieveMessages, localAnswer } from '../src/main/engine/retrieval';
import { buildSentimentSummary, messageSentiment } from '../src/main/engine/analytics';

const NOW = new Date(2026, 11, 23, 10, 20, 0).getTime();

function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyu-test-'));
  const ws = createDemoWorkspace({
    now: NOW,
    mediaDir: path.join(root, 'media'),
    demoMediaSourceDir: path.join(process.cwd(), 'resources', 'demo-media'),
  });
  return { ws, root };
}

describe('period math', () => {
  it('resolves day/week/month/year/custom periods consistently', () => {
    const day = resolvePeriod('day', { anchorDate: '2026-12-23' });
    expect(day.key).toBe('2026-12-23');
    expect(new Date(day.start).getDate()).toBe(23);
    expect(new Date(day.end).getDate()).toBe(24);

    const week = resolvePeriod('week', { anchorDate: '2026-12-23' });
    expect(week.key).toBe('2026-W52');
    expect(new Date(week.start).getDay()).toBe(1);
    expect(new Date(week.end - 1).getDay()).toBe(0);

    const month = resolvePeriod('month', { anchorDate: '2026-12-23' });
    expect(month.key).toBe('2026-12');
    expect(new Date(month.start).getMonth()).toBe(11);
    expect(new Date(month.end).getMonth()).toBe(0);
    expect(new Date(month.end).getFullYear()).toBe(2027);

    const year = resolvePeriod('year', { anchorDate: '2026-12-23' });
    expect(year.key).toBe('2026');
    expect(new Date(year.start).getMonth()).toBe(0);
    expect(new Date(year.end).getFullYear()).toBe(2027);

    const custom = resolvePeriod('custom', { customStart: '2026-12-10', customEnd: '2026-12-15' });
    expect(custom.key).toBe('custom:20261210-20261215');
    expect(new Date(custom.end - 1).getDate()).toBe(15);
  });

  it('shifts periods without gaps or overlaps', () => {
    const week = resolvePeriod('week', { anchorDate: '2026-12-23' });
    const prev = resolvePeriod('week', shiftPeriod(week, -1));
    expect(prev.end).toBe(week.start);
    const before = previousPeriod(week);
    expect(before.start).toBe(prev.start);
    expect(before.end).toBe(prev.end);
  });
});

describe('demo dataset & local intelligence', () => {
  it('builds a full, categorized demo workspace with seeded reports and contexts', () => {
    const { ws } = makeWorkspace();
    expect(ws.chats.length).toBe(8);
    expect(ws.messages.length).toBeGreaterThan(400);
    expect(ws.tasks.length).toBeGreaterThan(5);
    expect(ws.reports.length).toBeGreaterThanOrEqual(4);
    expect(ws.digests.length).toBeGreaterThan(5);
    expect(ws.questions.length).toBe(0);
    expect(Object.keys(ws.contexts).length).toBeGreaterThan(5);
    expect(ws.contexts.g_design).toBeUndefined();
    expect(ws.messages.some((m) => m.type === 'image')).toBe(true);
    expect(ws.messages.some((m) => m.type === 'voice')).toBe(true);
    expect(ws.messages.some((m) => m.type === 'file')).toBe(true);
    expect(ws.messages.some((m) => m.type === 'link')).toBe(true);
    expect(ws.messages.some((m) => m.type === 'location')).toBe(true);
    expect(ws.messages.some((m) => m.type === 'sticker')).toBe(true);
    const today = ws.reports.find((r) => r.periodType === 'day');
    expect(today?.headline).toContain('发布评审');
    expect(today?.progress.length).toBeGreaterThan(2);
    expect(today?.keyPoints.length).toBeGreaterThan(0);
    expect(today?.topics.length).toBeGreaterThan(0);
    expect(today?.highlights.length).toBeGreaterThan(0);
    expect(today?.sentiment.temperature).toBeGreaterThan(40);
  });

  it('incrementally updates a chat context without re-reading already-covered messages', () => {
    const { ws } = makeWorkspace();
    const contextBefore = ws.contexts.c_zhou;
    expect(contextBefore.initialComplete).toBe(true);
    const pending = newMessagesForContext(chatMessages(ws, 'c_zhou'), contextBefore);
    expect(pending.length).toBeGreaterThan(0);
    const res = generateLocalChatSummaryInWorkspace(ws, 'c_zhou', { now: NOW + 1000 });
    expect(res.unchanged).toBe(false);
    expect(res.digest?.mode).toBe('incremental');
    expect(res.digest?.messageCount).toBe(pending.length);
    expect(ws.contexts.c_zhou.coveredMessageCount).toBe(contextBefore.coveredMessageCount + pending.length);
    const again = generateLocalChatSummaryInWorkspace(ws, 'c_zhou', { now: NOW + 2000 });
    expect(again.unchanged).toBe(true);
  });

  it('creates a first-time baseline across the full history for an untouched chat', () => {
    const { ws } = makeWorkspace();
    const res = generateLocalChatSummaryInWorkspace(ws, 'g_design', { now: NOW + 1000 });
    expect(res.unchanged).toBe(false);
    expect(res.digest?.mode).toBe('baseline');
    expect(res.digest?.messageCount).toBe(chatMessages(ws, 'g_design').length);
    expect(res.context.initialComplete).toBe(true);
  });

  it('generates custom-range reports and reuses an up-to-date local report', () => {
    const { ws } = makeWorkspace();
    const period = resolvePeriod('custom', { customStart: '2026-12-01', customEnd: '2026-12-15' });
    const first = generateLocalSummaryInWorkspace(ws, period, 'work', { now: NOW });
    expect(first.reused).toBe(false);
    expect(first.report.messageCount).toBeGreaterThan(10);
    expect(first.report.chatScopeLabel).toBe('工作聊天');
    expect(first.report.periodType).toBe('custom');
    expect(first.report.sentiment.daily.length).toBe(15);
    const second = generateLocalSummaryInWorkspace(ws, period, 'work', { now: NOW + 5000 });
    expect(second.reused).toBe(true);
    expect(findReport(ws.reports, period.key, 'work')?.id).toBe(first.report.id);
  });

  it('retrieves evidence for a custom period and produces a local answer', () => {
    const period = resolvePeriod('month', { anchorDate: '2026-12-23' });
    const { ws } = makeWorkspace();
    const retrieval = retrieveMessages(
      ws.messages,
      '这个月客户反馈里最值得跟进的三件事是什么？',
      { start: period.start, end: period.end, chatIds: null },
      ws.chats,
      12,
    );
    expect(retrieval.sources.length).toBeGreaterThan(0);
    expect(retrieval.matchedCount).toBeGreaterThan(0);
    const answer = localAnswer('这个月客户反馈里最值得跟进的三件事是什么？', retrieval, ws.messages, '全部会话', period.label, ws.chats);
    expect(answer.answer.length).toBeGreaterThan(40);
    expect(answer.citedMessageIds.length).toBeGreaterThan(0);
  });

  it('estimates sentiment from text only, including casual expressions and simple negation', () => {
    const messages = [
      { id: 's1', type: 'text', text: '哈哈，太可爱了，好喜欢', timestamp: NOW },
      { id: 's2', type: 'text', text: '今天好烦，想哭', timestamp: NOW },
      { id: 's3', type: 'text', text: '嗯，好的', timestamp: NOW },
      { id: 's4', type: 'image', text: '[图片]', timestamp: NOW },
      { id: 's5', type: 'sticker', text: '[表情]', timestamp: NOW },
    ] as any;
    expect(messageSentiment('哈哈，太可爱了')).toBeGreaterThan(0.1);
    expect(messageSentiment('今天好烦，想哭')).toBeLessThan(-0.1);
    expect(messageSentiment('不开心')).toBeLessThan(0);
    const summary = buildSentimentSummary(messages, [], NOW, NOW + 1);
    expect(summary.positive).toBeGreaterThan(0);
    expect(summary.negative).toBeGreaterThan(0);
    expect(summary.positive + summary.neutral + summary.negative).toBeLessThanOrEqual(100);
    expect(summary.positive + summary.neutral + summary.negative).toBeGreaterThanOrEqual(99);
  });
});
