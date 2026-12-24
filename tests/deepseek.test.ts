import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createDemoWorkspace } from '../src/main/seed';
import { resolvePeriod } from '../src/shared/periods';
import {
  generateDeepSeekSummaryInWorkspace,
  generateDeepSeekChatSummaryInWorkspace,
  askDeepSeek,
  suggestRepliesDeepSeek,
} from '../src/main/intelligence';
import { chatJSON, maskSensitive, testDeepSeekConnection, type DeepSeekConfig } from '../src/main/deepseek';
import { migrateModelName } from '../src/main/store';
import { retrieveMessages } from '../src/main/engine/retrieval';

const NOW = new Date(2026, 11, 23, 10, 20, 0).getTime();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyu-ai-'));
const ws = createDemoWorkspace({
  now: NOW,
  mediaDir: path.join(root, 'media'),
  demoMediaSourceDir: path.join(process.cwd(), 'resources', 'demo-media'),
});
// Sensitive text used to verify client-side masking before any external call.
ws.messages.push({
  id: 'm_phone_check',
  chatId: 'c_zhou',
  senderId: 'u_zhou_ran',
  senderName: '周然',
  isSelf: false,
  timestamp: new Date(2026, 11, 23, 9, 59, 0).getTime(),
  type: 'text',
  text: '补充一下，联系人电话是 13812345678，邮箱 zhou@example.com。',
});

let server: http.Server;
let baseUrl = '';
let lastPrompt = '';
let callCount = 0;
let lastRequest: any = null;
let summaryEvidence = '';
let chatEvidence = '';
const todayPeriod = resolvePeriod('day', { anchorDate: '2026-12-23' });

function reply(res: any, payload: unknown) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }], usage: { total_tokens: 100 } }));
}

beforeAll(async () => {
  const todayMsgs = ws.messages.filter(
    (m) => m.timestamp >= todayPeriod.start && m.timestamp < todayPeriod.end,
  );
  summaryEvidence = todayMsgs.find((m) => m.text.includes('RC2 昨晚'))?.id || todayMsgs[0].id;
  chatEvidence = todayMsgs.find((m) => m.chatId === 'c_zhou' && m.text.includes('栖木咨询'))?.id || todayMsgs[0].id;
  server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'deepseek-flash' }, { id: 'deepseek-v4-pro' }] }));
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    callCount += 1;
    const parsed = JSON.parse(body);
    lastRequest = parsed;
    const system = parsed.messages?.[0]?.content || '';
    const user = parsed.messages?.[1]?.content || '';
    lastPrompt = user;
    if (system.includes('资深对话分析师')) {
      reply(res, {
        title: '12月23日 · 发布评审冲刺日报',
        headline: 'AI：发布评审冲刺，SSO 时间需要先对齐',
        overview: 'AI 摘要：团队完成 RC2、设计与埋点收口，同时识别出 SSO 联调顺延带来的排期风险。',
        keyTakeaway: '先确认 SSO 联调时间，再开 15:00 评审。',
        progress: [
          { title: '确认 SSO 联调新时间', detail: '企业版 SSO 接口联调顺延两天，需重新确认灰度窗口。', status: 'blocked', owner: '陈屿', dueLabel: '周四', project: '版本发布', evidenceIds: [summaryEvidence] },
          { title: '准备发布评审', detail: '评审前走查灰度回滚脚本和监控看板。', status: 'doing', owner: '陈屿', dueLabel: '今天 15:00', project: '版本发布', evidenceIds: [summaryEvidence] },
          { title: 'RC2 打包与回归', detail: 'RC2 打好包，1 万条压测通过。', status: 'done', owner: '陈屿', project: '版本发布', evidenceIds: [summaryEvidence] },
        ],
        keyPoints: [
          { title: 'SSO 联调顺延', detail: '企业版 SSO 接口联调顺延两天，可能影响灰度窗口。', category: '风险', importance: 'high', isNew: true, evidenceIds: [summaryEvidence] },
          { title: '设计和埋点收口', detail: '最终版空状态插画、发布海报和埋点看板 v2 已定稿/上线。', category: '进展', importance: 'high', isNew: true, evidenceIds: [summaryEvidence] },
        ],
        newContent: ['新风险：SSO 接口联调时间变化'],
        risks: ['SSO 联调顺延可能影响周四灰度窗口'],
        trendForecast: { direction: 'stable', forecast: 'AI 预测：明天消息量保持稳定，关注评审后的待办变化。', drivers: ['SSO 依赖待确认'], risk: 'medium' },
        sentimentNote: '整体积极务实，排期变化带来少量压力。',
        highlights: [{ title: '先保窗口不调整', tag: '关键决策', text: '先不调整发布窗口，评审重点过 SSO 和灰度回滚。', messageId: summaryEvidence }],
      });
      return;
    }
    if (system.includes('会话记忆管理员')) {
      reply(res, {
        headline: 'AI：栖木反馈升级，今天优先级更清晰',
        summary: '本轮增量里，周然同步栖木的三项签约前诉求；我方已确认十点前给排序。建议同时跟进迁移清单。',
        keyPoints: [
          { title: '栖木三项诉求', detail: '权限分级、导出速度、移动端查看是签约前最关心的三件事。', isNew: true, evidenceIds: [chatEvidence] },
          { title: '十点前排序', detail: '林知夏会在十点前给顾宁一个排序。', isNew: false, evidenceIds: [chatEvidence] },
        ],
        newTopics: ['栖木咨询签约前诉求'],
        nextFocus: ['上午十点前给顾宁优先级排序', '下午四点参加栖木演示'],
        facts: [{ text: '栖木咨询最关心权限分级、导出速度和移动端查看。', kind: 'event', sourceMessageId: chatEvidence }],
        themes: ['栖木咨询', '权限分级', '发布准备'],
        rollingSummary: '周然持续同步栖木咨询需求；对方签约前重点关注权限分级、导出速度与移动端查看。林知夏承诺十点前给出优先级排序。',
        highlights: [{ text: '权限分级、导出速度、移动端查看，是他们签约前最关心的三件事。', messageId: chatEvidence }],
      });
      return;
    }
    if (system.includes('检索问答助手')) {
      reply(res, {
        answer: '最值得跟进的是栖木咨询的三项签约前诉求：权限分级、导出速度和移动端查看。[1][2] 同时，企业版 SSO 接口联调顺延两天，需要先确认新的灰度窗口。[2]',
        cited: [1, 2],
        followUps: ['这三项诉求分别由谁负责？', 'SSO 联调新的时间定了吗？', '栖木试点的数据表现如何？'],
      });
      return;
    }
    if (system.includes('回复顾问')) {
      reply(res, {
        drafts: [
          { text: '收到，我十点前把这三项的优先级排好发你，下午四点我们带着方案一起和栖木聊。', rationale: '回应诉求并给出明确时间。' },
          { text: '明白，权限分级先放首批，导出速度和移动端我今天拉陈屿确认。', rationale: '直接给出处理顺序。' },
          { text: '好，我先排个优先级；迁移校验清单两点前发你，演示时一起过。', rationale: '补充后续动作。' },
        ],
      });
      return;
    }
    reply(res, {});
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function config(mask = true): DeepSeekConfig {
  return { baseUrl, model: 'deepseek-flash', apiKey: 'sk-test-secret-key', mask, timeoutMs: 5000 };
}

describe('DeepSeek integration', () => {
  it('masks phone, email and identity numbers before sending', () => {
    const masked = maskSensitive('电话 13812345678，邮箱 zhou@example.com，身份证 330106199001011234。');
    expect(masked).not.toContain('13812345678');
    expect(masked).not.toContain('zhou@example.com');
    expect(masked).not.toContain('330106199001011234');
    expect(masked).toContain('138****5678');
  });

  it('tests the configured endpoint and API key', async () => {
    const res = await testDeepSeekConnection(config());
    expect(res.ok).toBe(true);
    const bad = await testDeepSeekConnection({ ...config(), apiKey: '' });
    expect(bad.ok).toBe(false);
  });

  it('generates a merged DeepSeek report with evidence, metrics and fallback-safe structure', async () => {
    callCount = 0;
    const result = await generateDeepSeekSummaryInWorkspace(ws, todayPeriod, 'all', config(true), { now: NOW + 1000 });
    expect(result.reused).toBe(false);
    expect(result.report.engine).toBe('deepseek');
    expect(result.report.model).toBe('deepseek-flash');
    expect(result.report.headline).toContain('AI：');
    expect(result.report.progress[0].status).toBe('blocked');
    expect(result.report.progress[0].evidenceIds).toEqual([summaryEvidence]);
    expect(result.report.progress[0].owner).toBe('陈屿');
    expect(result.report.topics.length).toBeGreaterThan(0); // numeric analytics still come from local engine
    expect(result.report.sentiment.temperature).toBeGreaterThan(0);
    expect(result.report.trend.predictedMessages).toBeGreaterThan(0);
    expect(result.report.sourceMessageIds).toContain(summaryEvidence);
    expect(lastPrompt).not.toContain('13812345678');
    expect(lastPrompt).toContain('138****5678');
    expect(callCount).toBe(1);
    expect(lastRequest.thinking).toEqual({ type: 'disabled' });
    expect(lastRequest.temperature).toBeDefined();
    expect(lastRequest.max_tokens).toBe(8192);
    expect(lastRequest.response_format).toEqual({ type: 'json_object' });
    // Reuses the stored DeepSeek report when no new message arrived.
    const again = await generateDeepSeekSummaryInWorkspace(ws, todayPeriod, 'all', config(), { now: NOW + 2000 });
    expect(again.reused).toBe(true);
    expect(again.report.id).toBe(result.report.id);
  });

  it('uses the new official model names with explicit thinking modes', async () => {
    lastRequest = null;
    await chatJSON({ ...config(), model: 'deepseek-v4-pro' }, '只输出 json', '{"ok":true}');
    expect(lastRequest.model).toBe('deepseek-v4-pro');
    expect(lastRequest.thinking).toEqual({ type: 'enabled' });
    expect(lastRequest.temperature).toBeUndefined();
    expect(lastRequest.max_tokens).toBeUndefined();
    expect(lastRequest.response_format).toEqual({ type: 'json_object' });

    lastRequest = null;
    await chatJSON(config(), '只输出 json', '{"ok":true}');
    expect(lastRequest.model).toBe('deepseek-flash');
    expect(lastRequest.thinking).toEqual({ type: 'disabled' });
    expect(lastRequest.temperature).toBeDefined();
    expect(lastRequest.max_tokens).toBe(4096);

    lastRequest = null;
    await chatJSON({ ...config(), model: 'mock-gateway-model' }, '只输出 json', '{"ok":true}');
    expect(lastRequest.model).toBe('mock-gateway-model');
    expect(lastRequest.thinking).toBeUndefined();
    expect(lastRequest.max_tokens).toBe(4096);

    expect(migrateModelName('deepseek-chat')).toBe('deepseek-flash');
    expect(migrateModelName('deepseek-reasoner')).toBe('deepseek-v4-pro');
    expect(migrateModelName('deepseek-flash')).toBe('deepseek-flash');
  });

  it('updates one chat context with a DeepSeek incremental digest', async () => {
    const result = await generateDeepSeekChatSummaryInWorkspace(ws, 'c_zhou', config(), { now: NOW + 3000 });
    expect(result.unchanged).toBe(false);
    expect(result.digest?.engine).toBe('deepseek');
    expect(result.digest?.mode).toBe('incremental');
    expect(result.digest?.keyPoints.length).toBeGreaterThan(0);
    expect(result.digest?.keyPoints[0].evidenceIds).toContain(chatEvidence);
    expect(result.context.initialComplete).toBe(true);
    expect(result.context.version).toBeGreaterThan(1);
    expect(result.context.facts.some((f) => f.text.includes('栖木'))).toBe(true);
    expect(result.context.rollingSummary).toContain('栖木');
  });

  it('answers a scoped question with citations that map back to message ids', async () => {
    const month = resolvePeriod('month', { anchorDate: '2026-12-23' });
    const req = {
      question: '这个月客户反馈里最值得跟进的三件事是什么？',
      start: month.start,
      end: month.end,
      chatIds: null,
      scopeLabel: '全部会话',
    };
    const retrieval = retrieveMessages(ws.messages, req.question, { start: req.start, end: req.end, chatIds: null }, ws.chats, 14);
    const qa = await askDeepSeek(ws, req, retrieval, config(), NOW + 4000);
    expect(qa.engine).toBe('deepseek');
    expect(qa.answer.length).toBeGreaterThan(50);
    expect(qa.citedMessageIds.length).toBe(2);
    expect(qa.citedMessageIds[0]).toBe(retrieval.sources[0].id);
    expect(qa.citedMessageIds[1]).toBe(retrieval.sources[1].id);
    expect(qa.followUps.length).toBe(3);
  });

  it('suggests three replies in the selected tone', async () => {
    const res = await suggestRepliesDeepSeek(ws, { chatId: 'c_zhou', intent: '先回应栖木的三项诉求，十点前给排序', tone: '简洁' }, config(), NOW + 5000);
    expect(res.engine).toBe('deepseek');
    expect(res.drafts.length).toBe(3);
    expect(res.drafts[0].text).toContain('十点前');
    expect(res.tone).toBe('简洁');
  });
});
