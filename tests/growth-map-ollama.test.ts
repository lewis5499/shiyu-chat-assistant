import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createDemoWorkspace } from '../src/main/seed';
import { AppStore, validateWorkspace } from '../src/main/store';
import { buildLocalMemoryMap } from '../src/shared/memoryMap';
import {
  expandDeepSeekChatMemoryMapNodeInWorkspace,
  generateDeepSeekChatMemoryMapInWorkspace,
} from '../src/main/memoryMapAI';
import { generateDeepSeekSelfPortraitInWorkspace } from '../src/main/selfPortraitAI';
import { generateDeepSeekChatSummaryInWorkspace } from '../src/main/intelligence';
import { chatJSON, fetchOllamaModels, testOllamaConnection, type DeepSeekConfig } from '../src/main/deepseek';
import type { MemoryMapNode, Workspace } from '../src/shared/types';

const NOW = new Date(2026, 11, 23, 10, 20, 0).getTime();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyu-growth-'));
const DEMO_MEDIA = path.join(process.cwd(), 'resources', 'demo-media');
const servers: http.Server[] = [];

afterAll(() => {
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch { /* ignore */ }
  for (const server of servers) { try { server.closeAllConnections(); server.close(); } catch { /* ignore */ } }
});

function demoWorkspace(): Workspace {
  return createDemoWorkspace({ now: NOW, mediaDir: path.join(ROOT, 'media'), demoMediaSourceDir: DEMO_MEDIA });
}

function findLeaf(nodes: MemoryMapNode[]): MemoryMapNode | null {
  for (const node of nodes) {
    if (!node.children?.length) return node;
    const found = findLeaf(node.children);
    if (found) return found;
  }
  return null;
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
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(handler(system, user)) } }] }));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server address unavailable');
  return {
    config: { baseUrl: `http://127.0.0.1:${address.port}`, model: 'mock', apiKey: 'sk-test-growth', mask: true, timeoutMs: 5000 },
    prompts,
  };
}

describe('memory map: local baseline, AI layers and leaf expansion', () => {
  it('builds an expandable multi-angle map and AI-generated layers persisted on the context', async () => {
    const ws = demoWorkspace();
    const context = ws.contexts.c_zhou;
    expect(context).toBeTruthy();
    context.correctionNotes = [{ id: 'note-map-1', text: '这些不是风险，只是玩笑。', createdAt: NOW - 1000 }];

    const local = buildLocalMemoryMap('周然', context, ws.digests.filter((digest) => digest.chatId === 'c_zhou'));
    const titles = local.branches.map((branch) => branch.title);
    for (const title of ['时间主线', '事件主线', '人物与关系', '关于你', '偏好与习惯', '话题脉络', '后续跟进', '人工纠偏']) {
      expect(titles).toContain(title);
    }
    const timeline = local.branches.find((branch) => branch.title === '时间主线')!;
    expect(timeline.children!.length).toBeGreaterThan(0);
    expect(timeline.children![0].children!.length).toBeGreaterThan(0);

    const server = await mockServer((system, user) => {
      if (system.includes('长期记忆整理师') && user.includes('继续向下展开')) {
        return { children: [{ title: '更细的现场', summary: '补充：当时只是开玩笑，没有再提风险。' }] };
      }
      if (system.includes('长期记忆整理师')) {
        return {
          rootTitle: '周然 · 记忆导图',
          branches: [
            {
              title: '时间主线', summary: '从合作到熟悉。', children: [
                { title: '阶段一 · 初识', summary: '开始一起推进项目。', children: [{ title: '第一次改稿', summary: '一起确认了范围。' }] },
                { title: '阶段二 · 磨合', summary: '沟通方式逐渐熟悉。', children: [{ title: '节奏对齐', summary: '约定了反馈时间。' }] },
              ],
            },
            { title: '事件主线', summary: '两次重要节点。', children: [{ title: '版本评审', summary: '约定周三前确认。' }] },
            { title: '人物与关系', summary: '彼此信任的搭档。', children: [{ title: '对方', summary: '直接、看重承诺。' }, { title: '你', summary: '愿意承担推进。' }] },
            { title: '关于你', summary: '你在合作里主动补位。', children: [{ title: '你的角色', summary: '协调者，也容易先答应。' }] },
            { title: '偏好与习惯', summary: '喜欢直接沟通。', children: [{ title: '反馈方式', summary: '先给结论再补原因。' }] },
            { title: '话题脉络', summary: '项目、考试与见面。', children: [{ title: '项目推进', summary: '反复出现的主题。' }] },
            { title: '后续跟进', summary: '周三前确认评审。', children: [{ title: '确认时间', summary: '提前一天再确认。' }] },
            { title: '人工纠偏', summary: '用户明确更正。', children: [{ title: '不是风险', summary: '只是玩笑。' }] },
          ],
        };
      }
      return {};
    });
    const map = await generateDeepSeekChatMemoryMapInWorkspace(ws, 'c_zhou', server.config, { now: NOW });
    expect(map.branches.map((branch) => branch.title)).toContain('时间主线');
    expect(map.branches).toHaveLength(8);
    expect(ws.contexts.c_zhou.memoryMap?.rootTitle).toContain('记忆导图');
    expect(server.prompts.join('\n')).toContain('这些不是风险');
    expect(server.prompts.join('\n')).toContain('时间主线');
    expect(validateWorkspace(structuredClone(ws))).toBeTruthy();

    const leaf = findLeaf(map.branches)!;
    const beforeChildren = leaf.children?.length || 0;
    await expandDeepSeekChatMemoryMapNodeInWorkspace(ws, 'c_zhou', leaf.id, server.config, { now: NOW + 500 });
    const expanded = findLeaf(ws.contexts.c_zhou.memoryMap!.branches)!;
    expect(ws.contexts.c_zhou.memoryMap!.branches.length).toBe(8);
    expect(JSON.stringify(ws.contexts.c_zhou.memoryMap!.branches)).toContain('更细的现场');
    expect(beforeChildren).toBe(0);
    expect(findLeaf(ws.contexts.c_zhou.memoryMap!.branches)).toBeTruthy();
    expect(expanded).toBeTruthy();
    expect(validateWorkspace(structuredClone(ws))).toBeTruthy();

    // A later incremental chat summary must not drop the saved mind map or the
    // expanded detail; these live on the context alongside rolling memory.
    ws.messages.push({ id: 'm_map_follow_1', chatId: 'c_zhou', senderId: 'self', senderName: '我', isSelf: true, timestamp: NOW + 900, type: 'text', text: '明天再确认。' });
    const laterServer = await mockServer(() => ({}));
    await generateDeepSeekChatSummaryInWorkspace(ws, 'c_zhou', laterServer.config, { now: NOW + 1000 });
    expect(ws.contexts.c_zhou.memoryMap).toBeTruthy();
    expect(JSON.stringify(ws.contexts.c_zhou.memoryMap)).toContain('更细的现场');
    expect(validateWorkspace(structuredClone(ws))).toBeTruthy();
  });
});

describe('self portrait across chats', () => {
  it('generates a cross-chat portrait with both identities, strengths, growth areas, reply angles and next lines', async () => {
    const ws = demoWorkspace();
    const server = await mockServer((system) => {
      if (system.includes('自我成长教练')) {
        return {
          headline: '在意关系，也在学着说清楚',
          overview: '从多个聊天看，你愿意主动照顾对方的感受，也常常先答应再想自己的时间；当你把需要说清楚时，关系会更稳。',
          deepDives: [{ dimension: '人格面具与阴影（荣格视角）', lens: '荣格视角', insight: '你重视关系稳定，也看重被理解和保有自己时间。', evidence: '周然聊天中你先确认对方时间，再补上自己的安排。', mechanism: '先照顾气氛能降低冲突，但容易推迟表达自己的边界。', nuance: '在紧急或高确定性的任务里你会更早说清条件。', impact: '好处是可靠，代价是事后压力变大。', action: '下次先说出自己的时间范围再答应。' }],
          futureOutlook: { trajectory: '未来的主线是把“照顾关系”和“表达自己”放在同一张桌面上；压力大的月份更容易回到先答应后委屈的旧循环。', turningPoints: ['项目协作开始 → 你第一次把时间边界说清楚'], scenarios: [{ horizon: '未来 3–6 个月', title: '更稳的合作节奏', ifThen: '如果你在答应前先确认时间，那么合作会更稳；如果继续先答应，压力会积累。', signals: '更早说出限制、事后抱怨减少' }], compass: ['答应前先看一眼日程，把需要说清楚。'] },
          traits: [{ title: '先照顾气氛', summary: '你常先接住对方的情绪，再表达自己的看法。' }],
          strengths: [{ title: '愿意主动推进', summary: '你会把悬着的事情往前推。', example: '在项目聊天里先给出时间点。' }],
          growthAreas: [{ title: '过早承诺', summary: '有时还没确认自己的时间就先答应，之后容易压力大。', example: '先说“我看下时间，今晚答复你”。' }],
          relationships: [{ chat: '周然', otherIdentity: '直接、看重进度的合作对象', yourIdentity: '主动补位、想让事情顺利的人', dynamic: '你负责推进，他负责校准；容易把责任都揽过来。' }],
          communicationPatterns: ['先共情再提要求', '不确定时先答应'],
          replyPlaybook: {
            pauseSteps: ['先分清事实和感受', '确认自己的时间与边界', '再选说法'],
            angles: [{ name: '先确认事实', hint: '问清对方的具体时间点再回答。' }, { name: '表达边界', hint: '说出自己能承担的范围。' }],
            nextLines: [{ when: '对方催一个还没确认的时间', say: '我今晚八点前确认好时间给你，先不先答应你。', why: '既回应期待，也不过度承诺。' }],
            techniques: [{ name: '我句式', how: '说“我有点赶，想先确认一下”，而不是“你怎么总催”。' }],
            avoid: ['别在没看日程前就说“没问题”'],
          },
          practices: [{ title: '这周只练一次延迟答应', summary: '遇到邀请先说“我看下时间，晚点答复你”。', example: '至少用在一次非紧急邀约上。' }],
        };
      }
      return {};
    });
    const portrait = await generateDeepSeekSelfPortraitInWorkspace(ws, server.config, { now: NOW });
    expect(portrait.headline).toContain('在意关系');
    expect(portrait.sourceChatCount).toBeGreaterThan(0);
    expect(portrait.sourceSummaryCount).toBeGreaterThan(0);
    expect(portrait.strengths[0].title).toContain('主动');
    expect(portrait.growthAreas[0].title).toContain('承诺');
    expect(portrait.relationships[0].otherIdentity).toContain('合作对象');
    expect(portrait.relationships[0].yourIdentity).toContain('补位');
    expect(portrait.replyPlaybook.angles.length).toBeGreaterThan(0);
    expect(portrait.replyPlaybook.nextLines[0].say).toContain('确认');
    expect(portrait.practices[0].title).toContain('延迟答应');
    expect(portrait.deepDives?.[0]).toMatchObject({ lens: '荣格视角' });
    expect(portrait.deepDives?.[0].mechanism).toContain('降低冲突');
    expect(portrait.futureOutlook?.scenarios[0].horizon).toContain('未来');
    expect(portrait.futureOutlook?.compass).toHaveLength(1);
    expect(ws.selfPortrait?.headline).toContain('在意关系');
    expect(server.prompts.join('\n')).toContain('自我成长');
    expect(server.prompts.join('\n')).toContain('二者');
    expect(validateWorkspace(structuredClone(ws))).toBeTruthy();
  });
});

describe('local Ollama provider', () => {
  it('sends Ollama native JSON chat requests and reports models/connection accurately', async () => {
    const requests: any[] = [];
    const server = http.createServer(async (req, res) => {
      if (req.url === '/api/tags') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'qwen3:8b' }, { name: 'deepseek-r1:32b' }] }));
        return;
      }
      if (req.url === '/api/chat') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const parsed = JSON.parse(body);
        requests.push(parsed);
        if (parsed.model === 'legacy:1b' && parsed.think !== undefined) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'unknown field "think"' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: { role: 'assistant', content: '{"answer":"来自本地模型","ok":true}' }, done: true, prompt_eval_count: 12, eval_count: 8 }));
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('server address unavailable');
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const config: DeepSeekConfig = { provider: 'ollama', baseUrl, model: 'qwen3:8b', apiKey: '', mask: true, timeoutMs: 5000, numCtx: 32768 };
    const result = await chatJSON<{ answer: string; ok: boolean }>(config, '系统提示', '用户提示');
    expect(result).toEqual({ answer: '来自本地模型', ok: true });
    expect(requests[0].model).toBe('qwen3:8b');
    expect(requests[0].format).toBe('json');
    expect(requests[0].stream).toBe(false);
    expect(requests[0].think).toBe(false);
    expect(requests[0].options.num_ctx).toBe(32768);
    expect(requests[0].options.temperature).toBeGreaterThan(0);
    expect(requests[0].messages[0].role).toBe('system');

    // Older Ollama builds reject the `think` field; the client retries once
    // without it so those installations remain compatible.
    const legacyResult = await chatJSON<{ answer: string; ok: boolean }>({ ...config, model: 'legacy:1b' }, '系统提示', '用户提示');
    expect(legacyResult.ok).toBe(true);
    const legacyRequests = requests.filter((item) => item.model === 'legacy:1b');
    expect(legacyRequests).toHaveLength(2);
    expect(legacyRequests[0].think).toBe(false);
    expect(legacyRequests[1].think).toBeUndefined();
    expect(legacyRequests[1].format).toBe('json');

    const models = await fetchOllamaModels(baseUrl);
    expect(models.ok).toBe(true);
    expect(models.models).toContain('qwen3:8b');
    const okTest = await testOllamaConnection({ baseUrl, model: 'qwen3:8b' });
    expect(okTest.ok).toBe(true);
    expect(okTest.message).toContain('已安装');
    const missingTest = await testOllamaConnection({ baseUrl, model: 'not-installed:1b' });
    expect(missingTest.ok).toBe(false);
    expect(missingTest.message).toContain('ollama pull');
    const offlineTest = await testOllamaConnection({ baseUrl: 'http://127.0.0.1:1', model: 'qwen3:8b' });
    expect(offlineTest.ok).toBe(false);

    const store = new AppStore({ dataDir: path.join(ROOT, 'ollama-store'), demoMediaSourceDir: DEMO_MEDIA, now: NOW });
    store.init();
    const saved = store.updateSettings({ provider: 'ollama', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', ollamaBaseUrl: baseUrl, ollamaModel: 'qwen3:8b', maskBeforeSend: true });
    expect(saved.provider).toBe('ollama');
    expect(saved.aiReady).toBe(true);
    expect(saved.ollamaModel).toBe('qwen3:8b');
    const reloaded = new AppStore({ dataDir: path.join(ROOT, 'ollama-store'), demoMediaSourceDir: DEMO_MEDIA, now: NOW });
    reloaded.init();
    expect(reloaded.getPublicSettings().provider).toBe('ollama');
    expect(reloaded.getPublicSettings().aiReady).toBe(true);
  });
});
