import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createDemoWorkspace } from '../src/main/seed';
import { AppStore, validateWorkspace } from '../src/main/store';
import {
  generateLocalChatSummaryInWorkspace,
  generateLocalSummaryInWorkspace,
} from '../src/main/reporting';
import {
  askDeepSeek,
  correctDeepSeekChatSummaryInWorkspace,
  generateDeepSeekChatSummaryInWorkspace,
  generateDeepSeekSummaryInWorkspace,
} from '../src/main/intelligence';
import { retrieveMessages } from '../src/main/engine/retrieval';
import type { DeepSeekConfig } from '../src/main/deepseek';
import { resolvePeriod } from '../src/shared/periods';
import { reportDeltaMessages } from '../src/shared/coverage';
import type { Message, Workspace } from '../src/shared/types';

const NOW = new Date(2026, 11, 23, 10, 20, 0).getTime();
const DAY = resolvePeriod('day', { anchorDate: '2026-12-23' });
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyu-review-'));
const DEMO_MEDIA = path.join(process.cwd(), 'resources', 'demo-media');
const tempDirs: string[] = [];
const servers: http.Server[] = [];

afterAll(() => {
  for (const dir of tempDirs) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch { /* ignore */ }
  for (const server of servers) { try { server.closeAllConnections(); server.close(); } catch { /* ignore */ } }
});

function demoWorkspace(tag: string): Workspace {
  return createDemoWorkspace({
    now: NOW,
    mediaDir: path.join(ROOT, `${tag}-media`),
    demoMediaSourceDir: DEMO_MEDIA,
  });
}

async function mockServer(handler: (system: string, user: string) => unknown): Promise<{ config: DeepSeekConfig; prompts: string[] }> {
  const prompts: string[] = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    let parsed: any = {};
    try { parsed = JSON.parse(body); } catch { /* ignore */ }
    const system = parsed.messages?.[0]?.content || '';
    const user = parsed.messages?.[1]?.content || '';
    prompts.push(`${system}\n${user}`);
    const payload = handler(system, user);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server address unavailable');
  return {
    config: { baseUrl: `http://127.0.0.1:${address.port}`, model: 'mock', apiKey: 'sk-test-review', mask: true, timeoutMs: 5_000 },
    prompts,
  };
}

describe('review regression: sensitive data is masked in every prompt field', () => {
  it('does not send raw phone/email from report stats, prior report, sender or chat names', async () => {
    const ws = demoWorkspace('mask');
    ws.chats[0].name = '项目 13812345678';
    ws.messages.push({
      id: 'm_pii_review', chatId: 'g_xingyun', senderId: 'u_pii', senderName: '周然 13900001111',
      isSelf: false, timestamp: NOW - 70_000, type: 'text',
      text: '明天前把客户电话13812345678和邮箱zhou@example.com发给陈屿确认。',
    });
    const server = await mockServer(() => ({}));
    const first = await generateDeepSeekSummaryInWorkspace(ws, DAY, 'all', server.config, { now: NOW });
    const firstPrompts = server.prompts.join('\n');
    expect(firstPrompts).not.toContain('13812345678');
    expect(firstPrompts).not.toContain('zhou@example.com');
    expect(firstPrompts).not.toContain('13900001111');
    expect(firstPrompts).toContain('138****5678');

    // Make sure the old report itself carries PII; the incremental prompt must mask it too.
    first.report.overview += ' 联系人电话 13700001111，邮箱 zhou2@example.com。';
    first.report.progress[0].detail += ' 邮箱 zhou2@example.com。';
    ws.messages.push({
      id: 'm_pii_review_2', chatId: 'g_xingyun', senderId: 'u_pii', senderName: '周然 13900002222',
      isSelf: false, timestamp: NOW - 60_000, type: 'text', text: '补充一个联系方式 13900003333。',
    });
    await generateDeepSeekSummaryInWorkspace(ws, DAY, 'all', server.config, { now: NOW + 1000 });
    const allPrompts = server.prompts.join('\n');
    expect(allPrompts).not.toContain('13700001111');
    expect(allPrompts).not.toContain('zhou2@example.com');
    expect(allPrompts).not.toContain('13900002222');
    expect(allPrompts).not.toContain('13900003333');
  });
});

describe('review regression: exact message coverage', () => {
  it('detects an older message imported after a report and a chat context were summarized', () => {
    const ws = demoWorkspace('coverage');
    const report = ws.reports.find((r) => r.periodKey === DAY.key && r.scopeKey === 'all');
    expect(report?.coveredMessageIds).toBeTruthy();
    expect(report!.coveredMessageIds).toContain(ws.messages.find((m) => m.chatId === 'g_xingyun' && m.timestamp >= DAY.start && m.timestamp < DAY.end)!.id);
    const beforeVersion = report!.version;
    const beforeCount = report!.messageCount;
    const older = DAY.start + 30_000;
    ws.messages.push({
      id: 'm_backfilled_report', chatId: 'g_xingyun', senderId: 'u_older', senderName: '林知夏',
      isSelf: true, timestamp: older, type: 'text', text: '需要补充确认一条更早的版本发布事项。',
    });
    expect(reportDeltaMessages(ws.messages.filter((m) => m.timestamp >= DAY.start && m.timestamp < DAY.end), report)).toHaveLength(1);
    const outcome = generateLocalSummaryInWorkspace(ws, DAY, 'all', { now: NOW + 1000 });
    expect(outcome.reused).toBe(false);
    expect(outcome.report.version).toBe(beforeVersion + 1);
    expect(outcome.report.messageCount).toBe(beforeCount + 1);
    expect(outcome.report.coveredMessageIds).toContain('m_backfilled_report');

    const beforeContext = ws.contexts.c_zhou;
    expect(beforeContext.coveredMessageIds).toBeTruthy();
    const chatBeforeVersion = beforeContext.version;
    ws.messages.push({
      id: 'm_backfilled_chat', chatId: 'c_zhou', senderId: 'u_older_chat', senderName: '周然',
      isSelf: false, timestamp: DAY.start + 40_000, type: 'text', text: '补一条更早的聊天：明天前把评审议程发我。',
    });
    const chatOutcome = generateLocalChatSummaryInWorkspace(ws, 'c_zhou', { now: NOW + 2000 });
    expect(chatOutcome.unchanged).toBe(false);
    expect(ws.contexts.c_zhou.version).toBe(chatBeforeVersion + 1);
    expect(ws.contexts.c_zhou.coveredMessageIds).toContain('m_backfilled_chat');
  });

  it('rebuilds a legacy context that has no coveredMessageIds instead of showing it as up to date', () => {
    const ws = demoWorkspace('legacy-context');
    const ctx = ws.contexts.c_zhou;
    delete ctx.coveredMessageIds;
    const before = ctx.version;
    const outcome = generateLocalChatSummaryInWorkspace(ws, 'c_zhou', { now: NOW + 1000 });
    expect(outcome.unchanged).toBe(false);
    expect(ws.contexts.c_zhou.version).toBe(before + 1);
    expect(ws.contexts.c_zhou.coveredMessageIds?.length).toBe(ws.messages.filter((m) => m.chatId === 'c_zhou').length);
  });
});

describe('review regression: long AI summaries process every chunk', () => {
  it('splits, compresses and merges a very long chat without dropping middle chunks', async () => {
    const ws: Workspace = {
      version: 1, demo: false, selfId: 'self', selfName: '我',
      chats: [{ id: 'c_long', platform: 'wechat', name: '长聊天', kind: 'group', category: 'work', color: '#3678ee' }],
      messages: [], tasks: [], contexts: {}, digests: [], reports: [], questions: [], exports: [],
      createdAt: NOW, updatedAt: NOW,
    };
    for (let i = 0; i < 600; i += 1) {
      ws.messages.push({
        id: `m_long_${i}`, chatId: 'c_long', senderId: i % 2 ? 'self' : 'u_other',
        senderName: i % 2 ? '我' : '周然', isSelf: i % 2 === 1, timestamp: NOW - (600 - i) * 1000,
        type: 'text', text: `标记${i}：` + '需要在本周确认发布事项和负责人安排。'.repeat(60),
      });
    }
    const bigText = '长期事实与偏好'.repeat(38);
    const server = await mockServer((system, user) => {
      if (system.includes('你正在分次阅读')) {
        const ids = [...user.matchAll(/\[(m_long_\d+)\]/g)].map((match) => match[1]);
        return {
          overview: '本段摘要'.repeat(20),
          facts: ids.slice(0, 8).map((id) => ({ text: bigText, kind: 'preference', evidenceIds: [id] })),
          events: ids.slice(8, 14).map((id) => ({ text: bigText, evidenceIds: [id] })),
          topics: ['长聊天主题', '第二个主题'],
          highlights: ids.slice(0, 3).map((id) => ({ text: '值得回看的原话', evidenceId: id })),
          signals: ['后续还要继续确认'],
        };
      }
      if (system.includes('更完整、去重后的阶段摘要')) {
        return { overview: '合并后的阶段摘要', facts: [{ text: bigText, kind: 'topic', evidenceIds: ['m_long_0'] }], events: [], topics: ['长聊天主题'], highlights: [], signals: [] };
      }
      return {};
    });
    const progress: string[] = [];
    const result = await generateDeepSeekChatSummaryInWorkspace(
      ws,
      'c_long',
      { ...server.config, model: 'deepseek-flash' },
      { now: NOW, onProgress: (item) => progress.push(`${item.stage}:${item.current}/${item.total}`) },
    );
    expect(result.unchanged).toBe(false);
    expect(result.digest?.messageCount).toBe(600);
    expect(ws.contexts.c_long.coveredMessageIds).toHaveLength(600);
    const all = server.prompts.join('\n');
    expect(all).toContain('标记0：');
    expect(all).toContain('标记300：');
    expect(all).toContain('标记599：');
    expect(server.prompts.filter((p) => p.includes('请阅读以下聊天片段')).length).toBeGreaterThan(10);
    expect(server.prompts.some((p) => p.includes('更完整、去重后的阶段摘要'))).toBe(true);
    expect(progress.some((p) => p.startsWith('chunk:'))).toBe(true);
    expect(progress.some((p) => p.startsWith('merge:'))).toBe(true);
    expect(progress.at(-1)).toBe('final:1/1');
  });
});

describe('review regression: inline citation markers are preserved', () => {
  it('keeps both the inline [1] and [2] sources even when the model omits one from cited', async () => {
    const ws = demoWorkspace('citations');
    const month = resolvePeriod('month', { anchorDate: '2026-12-23' });
    const req = {
      question: '这个月客户反馈里最值得跟进的三件事是什么？', start: month.start, end: month.end,
      chatIds: null, scopeLabel: '所有聊天 · 2026年12月',
    };
    const retrieval = retrieveMessages(ws.messages, req.question, { start: req.start, end: req.end, chatIds: null }, ws.chats, 14);
    expect(retrieval.sources.length).toBeGreaterThanOrEqual(2);
    const server = await mockServer((system) => {
      if (system.includes('检索问答助手')) return { answer: '第一条事实[1]，第二条事实[2]。', cited: [2], followUps: [] };
      return {};
    });
    const answer = await askDeepSeek(ws, req, retrieval, { ...server.config, mask: false }, NOW);
    expect(answer.answer).toContain('[1]');
    expect(answer.answer).toContain('[2]');
    expect(answer.citedMessageIds[0]).toBe(retrieval.sources[0].id);
    expect(answer.citedMessageIds[1]).toBe(retrieval.sources[1].id);
  });
});

describe('review regression: strict validation and backup restore', () => {
  it('rejects nested malformed report, digest and context entries', () => {
    const ws = demoWorkspace('validation');
    const badProgress = structuredClone(ws) as any;
    badProgress.reports[0].progress = [null];
    expect(() => validateWorkspace(badProgress)).toThrow(/格式不完整/);
    const badTrend = structuredClone(ws) as any;
    badTrend.reports[0].trend = {};
    expect(() => validateWorkspace(badTrend)).toThrow(/格式不完整/);
    const badDigest = structuredClone(ws) as any;
    badDigest.digests[0].keyPoints = [null];
    expect(() => validateWorkspace(badDigest)).toThrow(/格式不完整/);
    const badContext = structuredClone(ws) as any;
    badContext.contexts[Object.keys(badContext.contexts)[0]].facts = [null];
    expect(() => validateWorkspace(badContext)).toThrow(/格式不完整/);
  });

  it('restores from the backup when workspace.json is missing rather than overwriting it with demo data', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyu-missing-main-'));
    tempDirs.push(dir);
    const dataDir = path.join(dir, 'data');
    const make = () => new AppStore({ dataDir, demoMediaSourceDir: DEMO_MEDIA, now: NOW });
    const first = make();
    first.init();
    first.getWorkspace().selfName = '备份标记';
    first.save();
    const second = make();
    second.init();
    fs.rmSync(second.workspacePath);
    const third = make();
    third.init();
    expect(third.getWorkspace().selfName).toBe('备份标记');
  });
});

describe('chat corrections: AI dialog rewrites all fields and keeps feedback for later', () => {
  it('rewrites summary, self section, points and memory from user feedback, then feeds the feedback into the next manual summary', async () => {
    const ws: Workspace = {
      version: 1, demo: false, selfId: 'self', selfName: '我',
      chats: [{ id: 'c_fix', platform: 'wechat', name: '纠偏测试', kind: 'private', category: 'personal', color: '#3678ee' }],
      messages: [{ id: 'm_fix_1', chatId: 'c_fix', senderId: 'self', senderName: '我', isSelf: true, timestamp: NOW - 2000, type: 'text', text: '我最近在准备考试。' }],
      tasks: [], contexts: {}, digests: [], reports: [], questions: [], exports: [], createdAt: NOW, updatedAt: NOW,
    };
    generateLocalChatSummaryInWorkspace(ws, 'c_fix', { now: NOW });
    const messageCountBefore = ws.messages.length;
    const feedback = '这些不是风险，只是开玩笑；我还没有决定去杭州，只是在考虑；也请多总结我自己的状态。';
    const server = await mockServer((system) => {
      if (system.includes('正在按用户的人工纠偏反馈修订')) {
        return {
          reply: '已按你的反馈重写：删去不实的风险，补上了关于你的近况和真实想法。',
          headline: '纠偏后的标题',
          summary: '纠偏后的摘要：对方和“你”的情况都写清楚了。',
          selfSummary: '关于你：你最近在准备考试，还没有决定去杭州。',
          keyPoints: [{ title: '修正后的要点', detail: '只是玩笑，不是风险', isNew: false, evidenceIds: [] }],
          newTopics: ['考试计划'],
          nextFocus: ['下次确认考试时间'],
          facts: [
            { text: '关于你：我最近在准备考试。', kind: 'person' },
            { text: '用户说去杭州只是考虑，并未决定。', kind: 'event' },
          ],
          themes: ['考试', '杭州'],
          rollingSummary: '纠偏后的上下文：你在准备考试，杭州只是考虑。',
        };
      }
      return {};
    });
    const result = await correctDeepSeekChatSummaryInWorkspace(ws, 'c_fix', feedback, server.config, { now: NOW + 1000 });
    expect(ws.messages).toHaveLength(messageCountBefore);
    expect(server.prompts.join('\n')).toContain(feedback);
    expect(server.prompts.join('\n')).toContain('当前总结');
    expect(result.reply).toContain('重写');
    expect(result.digest.editedAt).toBe(NOW + 1000);
    expect(result.digest.headline).toBe('纠偏后的标题');
    expect(result.digest.summary).toContain('对方和“你”');
    expect(result.digest.selfSummary).toContain('准备考试');
    expect(result.digest.keyPoints.map((point) => point.title)).toEqual(['修正后的要点']);
    expect(result.digest.newTopics).toEqual(['考试计划']);
    expect(result.digest.nextFocus).toEqual(['下次确认考试时间']);
    expect(result.context.selfSummary).toContain('最近在准备考试');
    expect(result.context.rollingSummary).toContain('杭州只是考虑');
    expect(result.context.facts.map((fact) => fact.text)).toContain('用户说去杭州只是考虑，并未决定。');
    expect(result.context.themes).toEqual(['考试', '杭州']);
    expect(result.context.version).toBe(2);
    expect(ws.contexts.c_fix.correctionNotes?.[0].text).toContain('不是风险');
    expect(ws.contexts.c_fix.correctionTurns?.map((turn) => turn.role)).toEqual(['user', 'assistant']);
    expect(ws.contexts.c_fix.correctionTurns?.[0].text).toBe(feedback);
    expect(ws.contexts.c_fix.correctionTurns?.[1].text).toContain('重写');
    expect(validateWorkspace(structuredClone(ws))).toBeTruthy();

    ws.messages.push({ id: 'm_fix_2', chatId: 'c_fix', senderId: 'u_other', senderName: '对方', isSelf: false, timestamp: NOW + 2000, type: 'text', text: '明天见。' });
    const nextServer = await mockServer(() => ({}));
    await generateDeepSeekChatSummaryInWorkspace(ws, 'c_fix', nextServer.config, { now: NOW + 3000 });
    const prompt = nextServer.prompts.join('\n');
    expect(prompt).toContain('用户人工纠偏');
    expect(prompt).toContain('不是风险');
    expect(prompt).toContain('已有关于“你”的总结');
    expect(prompt).toContain('最近在准备考试');
    expect(prompt).toContain('selfSummary');
    expect(ws.contexts.c_fix.correctionNotes?.[0].text).toContain('不是风险');
    expect(ws.contexts.c_fix.selfSummary).toContain('最近在准备考试');
  });
});

describe('clear app data: only the app copy is deleted', () => {
  it('clears workspace, backup and copied media, keeps settings, and never touches external WeChat or exported files', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyu-clear-main-'));
    tempDirs.push(dir);
    const dataDir = path.join(dir, 'appdata');
    const store = new AppStore({ dataDir, demoMediaSourceDir: DEMO_MEDIA, now: NOW });
    store.init();
    const ws = store.getWorkspace();
    ws.chats.push({ id: 'c_local_copy', platform: 'wechat', name: '拾语里的副本', kind: 'private', category: 'personal', color: '#3678ee' });
    ws.messages.push({ id: 'm_local_copy', chatId: 'c_local_copy', senderId: 'self', senderName: '我', isSelf: true, timestamp: NOW, type: 'text', text: '只存在拾语里的副本' });
    store.save();
    const mediaFile = path.join(store.mediaDir, 'copied.jpg');
    fs.mkdirSync(store.mediaDir, { recursive: true });
    fs.writeFileSync(mediaFile, 'app-copy');
    store.updateSettings({ provider: 'ollama', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', ollamaBaseUrl: 'http://127.0.0.1:11434', ollamaModel: 'qwen3:8b', maskBeforeSend: true });

    // These stand in for original WeChat files and a user-exported archive that
    // live outside the app data directory. clearAll must never touch them.
    const externalWechat = path.join(dir, 'WeChatFiles', 'wxid_x', 'db_storage', 'message.db');
    fs.mkdirSync(path.dirname(externalWechat), { recursive: true });
    fs.writeFileSync(externalWechat, 'ORIGINAL-WECHAT-DATA');
    const exportedZip = path.join(dir, 'exports', 'archive.zip');
    fs.mkdirSync(path.dirname(exportedZip), { recursive: true });
    fs.writeFileSync(exportedZip, 'ORIGINAL-EXPORT');

    const after = store.clearAll();
    expect(after.chats).toHaveLength(0);
    expect(after.messages).toHaveLength(0);
    expect(after.contexts).toEqual({});
    expect(fs.existsSync(mediaFile)).toBe(false);
    expect(fs.readFileSync(externalWechat, 'utf8')).toBe('ORIGINAL-WECHAT-DATA');
    expect(fs.readFileSync(exportedZip, 'utf8')).toBe('ORIGINAL-EXPORT');
    expect(store.getPublicSettings().provider).toBe('ollama');
    expect(store.getPublicSettings().ollamaModel).toBe('qwen3:8b');
    const backup = JSON.parse(fs.readFileSync(store.workspaceBackupPath, 'utf8'));
    expect(backup.chats).toHaveLength(0);
    expect(backup.messages).toHaveLength(0);
    expect(validateWorkspace(structuredClone(after))).toBeTruthy();
  });
});
