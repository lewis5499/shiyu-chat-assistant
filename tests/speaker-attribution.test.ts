import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  correctDeepSeekChatSummaryInWorkspace,
  generateDeepSeekChatSummaryInWorkspace,
  suggestRepliesDeepSeek,
} from '../src/main/intelligence';
import { sourcesAsPrompt } from '../src/main/engine/retrieval';
import type { DeepSeekConfig } from '../src/main/deepseek';
import type { Workspace } from '../src/shared/types';

const NOW = new Date(2026, 11, 24, 9, 30, 0).getTime();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyu-speaker-'));
const servers: http.Server[] = [];

afterAll(() => {
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch { /* ignore */ }
  for (const server of servers) { try { server.closeAllConnections(); server.close(); } catch { /* ignore */ } }
});

function shortExchangeWorkspace(): Workspace {
  const messages = [
    { id: 'm_spk_1', isSelf: true, senderName: '我本人', text: '嗯', ts: 0 },
    { id: 'm_spk_2', isSelf: false, senderName: '她', text: '好', ts: 1000 },
    { id: 'm_spk_3', isSelf: true, senderName: '我本人', text: '明天见', ts: 2000 },
    { id: 'm_spk_4', isSelf: false, senderName: '她', text: '好，晚安', ts: 3000 },
    { id: 'm_spk_5', isSelf: true, senderName: '我本人', text: '晚安', ts: 4000 },
  ].map((item) => ({
    id: item.id,
    chatId: 'c_spk',
    senderId: item.isSelf ? 'self' : 'u_her',
    senderName: item.senderName,
    isSelf: item.isSelf,
    timestamp: NOW - 10_000 + item.ts,
    type: 'text' as const,
    text: item.text,
  }));
  return {
    version: 1, demo: false, selfId: 'self', selfName: '我本人',
    chats: [{ id: 'c_spk', platform: 'wechat', name: '她', kind: 'private', category: 'personal', color: '#3678ee' }],
    messages, tasks: [], contexts: {}, digests: [], reports: [], questions: [], exports: [], createdAt: NOW, updatedAt: NOW,
  };
}

async function mockServer(): Promise<{ config: DeepSeekConfig; prompts: string[] }> {
  const prompts: string[] = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    let parsed: any = {};
    try { parsed = JSON.parse(body); } catch { /* ignore */ }
    prompts.push(`${parsed.messages?.[0]?.content || ''}\n${parsed.messages?.[1]?.content || ''}`);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '{}' } }] }));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server address unavailable');
  return { config: { baseUrl: `http://127.0.0.1:${address.port}`, model: 'mock', apiKey: 'sk-test-speaker', mask: true, timeoutMs: 5000 }, prompts };
}

describe('built-in speaker-attribution prompt for short alternating exchanges', () => {
  it('labels every transcript line with an explicit role and places the hard rules next to the transcript', async () => {
    const ws = shortExchangeWorkspace();
    const server = await mockServer();
    await generateDeepSeekChatSummaryInWorkspace(ws, 'c_spk', server.config, { now: NOW });
    const prompt = server.prompts.join('\n');

    // Every line carries a machine-written role tag; self vs other never relies on tone/length.
    expect(prompt).toContain('[m_spk_1]');
    expect(prompt).toContain('【本人（你）】我本人: 嗯');
    expect(prompt).toContain('【对方】她: 好');
    expect(prompt).toContain('【本人（你）】我本人: 明天见');
    expect(prompt).toContain('【对方】她: 好，晚安');
    expect(prompt).toContain('【本人（你）】我本人: 晚安');
    const selfTagged = (prompt.match(/【本人（你）】/g) || []).length;
    const otherTagged = (prompt.match(/【对方】/g) || []).length;
    expect(selfTagged).toBeGreaterThanOrEqual(4);
    expect(otherTagged).toBeGreaterThanOrEqual(3);

    // The enhanced built-in prompt: role labels outrank tone, nicknames, message length and gender.
    expect(prompt).toContain('【说话人归属硬规则');
    expect(prompt).toContain('不得把两人对调');
    expect(prompt).toContain('连续多条短消息');
    expect(prompt).toContain('绝不能根据句子长短、语气、称呼');
    expect(prompt).toContain('selfNotes 和“关于你”只能从【本人（你）】的行提取');
    expect(prompt).toContain('以带标签的原文为准');
    expect(prompt).toContain('不要复制旧的错误归属');
    expect(prompt).toContain('人工纠偏');
    expect(prompt).toContain('不要凭感觉猜测');
  });

  it('carries the same rules into reply, ask-source and correction prompts', async () => {
    const ws = shortExchangeWorkspace();
    const server = await mockServer();
    await generateDeepSeekChatSummaryInWorkspace(ws, 'c_spk', server.config, { now: NOW });

    const reply = await suggestRepliesDeepSeek(ws, { chatId: 'c_spk', intent: '', tone: '简洁' }, server.config, NOW + 10);
    expect(reply.drafts.length).toBe(3);
    const replyPrompt = server.prompts[server.prompts.length - 1];
    expect(replyPrompt).toContain('【说话人归属硬规则');
    expect(replyPrompt).toContain('【对方】她: 好，晚安');
    expect(replyPrompt).toContain('你要回应的是【对方】最后说出的内容');
    expect(replyPrompt).toContain('styleSamples 全部是你本人过去说话的样子');

    const sources = sourcesAsPrompt(ws.messages, new Map([['c_spk', '她']]));
    expect(sources.text).toContain('【本人（你）】我本人');
    expect(sources.text).toContain('【对方】她');
    expect(sources.text).not.toContain('我本人（本人）');

    await correctDeepSeekChatSummaryInWorkspace(ws, 'c_spk', '你弄反了：那句“嗯”是我说的，不是她说的。', server.config, { now: NOW + 20 });
    const correctionPrompt = server.prompts[server.prompts.length - 1];
    expect(correctionPrompt).toContain('【说话人归属硬规则');
    expect(correctionPrompt).toContain('如果反馈指出说话人归属错了');
    expect(correctionPrompt).toContain('你弄反了：那句“嗯”是我说的');
    expect(correctionPrompt).toContain('不能只在 reply 里说明或只改一句话');
  });
});
