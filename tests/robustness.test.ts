import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { afterAll, describe, expect, it } from 'vitest';
import { AppStore, validateWorkspace } from '../src/main/store';
import { createDemoWorkspace } from '../src/main/seed';
import {
  capWorkspaceDigests,
  generateLocalChatSummaryInWorkspace,
  generateLocalSummaryInWorkspace,
} from '../src/main/reporting';
import { resolvePeriod, toDateKey } from '../src/shared/periods';
import { chatJSON, DeepSeekError } from '../src/main/deepseek';
import type { Message, Workspace } from '../src/shared/types';

const FIXED_NOW = new Date(2026, 11, 23, 11, 0, 0).getTime();
const DEMO_MEDIA = path.join(process.cwd(), 'resources', 'demo-media');
const tempDirs: string[] = [];
const servers: http.Server[] = [];

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  for (const server of servers) {
    try { server.closeAllConnections(); server.close(); } catch { /* ignore */ }
  }
});

describe('store durability', () => {
  it('restores the last valid backup when workspace.json is corrupt, then keeps a broken copy', () => {
    const dataDir = path.join(tempDir('shiyu-store-'), 'data');
    const make = () => new AppStore({ dataDir, demoMediaSourceDir: DEMO_MEDIA, now: FIXED_NOW });
    const first = make();
    first.init();
    first.resetDemo();
    expect(first.getWorkspace().messages.length).toBe(515);
    // A later startup copies the explicit demo state into the backup snapshot.
    make().init();
    expect(fs.existsSync(first.workspaceBackupPath)).toBe(true);

    fs.writeFileSync(first.workspacePath, '{not valid json', 'utf8');
    const second = make();
    second.init();
    expect(second.getWorkspace().messages.length).toBe(515);
    expect(second.getWorkspace().chats.length).toBe(8);
    const broken = fs.readdirSync(dataDir).filter((name) => name.startsWith('workspace.json.broken-'));
    expect(broken.length).toBeGreaterThan(0);
  });

  it('rejects malformed restores without replacing the current workspace', () => {
    const store = new AppStore({ dataDir: path.join(tempDir('shiyu-validate-'), 'data'), demoMediaSourceDir: DEMO_MEDIA, now: FIXED_NOW });
    store.init();
    store.resetDemo();
    const before = store.getWorkspace();
    const bad = structuredClone(before) as any;
    bad.messages[0].timestamp = 'not-a-number';
    expect(() => store.replaceWorkspace(bad)).toThrow(/格式不完整/);
    expect(store.getWorkspace()).toBe(before);
    expect(store.getWorkspace().messages[0].timestamp).toBeTypeOf('number');
    expect(() => validateWorkspace({})).toThrow(/格式不完整/);
  });

  it('writes json atomically, fsyncs it and leaves no temp file behind', () => {
    const dataDir = path.join(tempDir('shiyu-atomic-'), 'data');
    const store = new AppStore({ dataDir, demoMediaSourceDir: DEMO_MEDIA, now: FIXED_NOW });
    store.init();
    store.resetDemo();
    store.save();
    expect(JSON.parse(fs.readFileSync(store.workspacePath, 'utf8')).messages.length).toBe(515);
    expect(fs.readdirSync(dataDir).some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it('refreshes the automatic backup after every save', () => {
    const dataDir = path.join(tempDir('shiyu-auto-backup-'), 'data');
    const store = new AppStore({ dataDir, demoMediaSourceDir: DEMO_MEDIA, now: FIXED_NOW });
    store.init();
    store.getWorkspace().selfName = '自动备份标记';
    store.save();
    const backup = JSON.parse(fs.readFileSync(store.workspaceBackupPath, 'utf8'));
    expect(backup.selfName).toBe('自动备份标记');
    expect(backup.updatedAt).toBe(store.getWorkspace().updatedAt);
  });

  it('starts empty and only loads sample data after an explicit request', () => {
    const dataDir = path.join(tempDir('shiyu-empty-start-'), 'data');
    const make = () => new AppStore({ dataDir, demoMediaSourceDir: DEMO_MEDIA, now: FIXED_NOW });
    const store = make();
    store.init();
    expect(store.getWorkspace()).toMatchObject({ demo: false, chats: [], messages: [], tasks: [], reports: [] });
    expect(store.getWorkspace().demoExplicit).toBeUndefined();

    store.resetDemo();
    expect(store.getWorkspace().messages.length).toBe(515);
    expect(store.getWorkspace().demo).toBe(true);
    expect(store.getWorkspace().demoExplicit).toBe(true);

    const reopened = make();
    reopened.init();
    expect(reopened.getWorkspace().messages.length).toBe(515);
    expect(reopened.getWorkspace().demo).toBe(true);
  });

  it('drops an automatically generated legacy demo workspace on startup', () => {
    const dataDir = path.join(tempDir('shiyu-legacy-demo-'), 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const legacy = createDemoWorkspace({
      now: FIXED_NOW,
      mediaDir: path.join(dataDir, 'media'),
      demoMediaSourceDir: DEMO_MEDIA,
    });
    delete legacy.demoExplicit;
    fs.writeFileSync(path.join(dataDir, 'workspace.json'), JSON.stringify(legacy));
    fs.writeFileSync(path.join(dataDir, 'workspace.backup.json'), JSON.stringify(legacy));
    const store = new AppStore({ dataDir, demoMediaSourceDir: DEMO_MEDIA, now: FIXED_NOW });
    store.init();
    expect(store.getWorkspace().messages).toHaveLength(0);
    expect(store.getWorkspace().demo).toBe(false);
    expect(store.getWorkspace().demoExplicit).toBeUndefined();
    expect(fs.readdirSync(store.mediaDir)).toEqual([]);
  });

  it('keeps real user data from a backup when the main file is an old auto demo', () => {
    const dataDir = path.join(tempDir('shiyu-legacy-demo-backup-'), 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const legacy = createDemoWorkspace({
      now: FIXED_NOW,
      mediaDir: path.join(dataDir, 'media'),
      demoMediaSourceDir: DEMO_MEDIA,
    });
    delete legacy.demoExplicit;
    const real = structuredClone(legacy);
    real.demo = false;
    real.selfName = '真实备份';
    fs.writeFileSync(path.join(dataDir, 'workspace.json'), JSON.stringify(legacy));
    fs.writeFileSync(path.join(dataDir, 'workspace.backup.json'), JSON.stringify(real));
    const store = new AppStore({ dataDir, demoMediaSourceDir: DEMO_MEDIA, now: FIXED_NOW });
    store.init();
    expect(store.getWorkspace().demo).toBe(false);
    expect(store.getWorkspace().messages).toHaveLength(515);
    expect(store.getWorkspace().selfName).toBe('真实备份');
  });
});

describe('long-running workspace behaviour', () => {
  it('keeps report, task, context and digest history bounded through repeated updates', () => {
    const root = tempDir('shiyu-longrun-');
    const ws = createDemoWorkspace({ now: FIXED_NOW, mediaDir: path.join(root, 'media'), demoMediaSourceDir: DEMO_MEDIA });
    const day = resolvePeriod('day', { anchorDate: toDateKey(FIXED_NOW) });
    const initialDigests = ws.digests.length;
    const startVersion = ws.reports.find((r) => r.periodKey === day.key && r.scopeKey === 'all')?.version || 0;
    const cycles = 210;
    const started = Date.now();

    for (let i = 0; i < cycles; i += 1) {
      const at = FIXED_NOW + (i + 1) * 1000;
      ws.messages.push({
        id: `stress_${i}`,
        chatId: 'g_xingyun',
        senderId: 'self',
        senderName: ws.selfName,
        isSelf: true,
        timestamp: at,
        type: 'text',
        text: `第 ${i + 1} 轮：周然负责在明天前把评审材料发出来，陈屿确认 SSO 联调时间。`,
      });
      const summary = generateLocalSummaryInWorkspace(ws, day, 'all', { now: at });
      expect(summary.reused).toBe(false);
      expect(ws.reports.filter((r) => r.periodKey === day.key && r.scopeKey === 'all').length).toBe(1);
      expect(summary.report.version).toBe(startVersion + i + 1);
      const chat = generateLocalChatSummaryInWorkspace(ws, 'g_xingyun', { now: at });
      expect(chat.unchanged).toBe(false);
    }

    expect(ws.reports.length).toBe(4);
    expect(ws.tasks.length).toBeLessThanOrEqual(140);
    expect(ws.digests.length).toBeLessThan(initialDigests + cycles + 30);
    const perChat = new Map<string, number>();
    for (const digest of ws.digests) perChat.set(digest.chatId, (perChat.get(digest.chatId) || 0) + 1);
    expect(Math.max(...perChat.values())).toBeLessThanOrEqual(80);
    expect(Date.now() - started).toBeLessThan(30_000);
  }, 60_000);

  it('caps digest history while keeping the newest entries', () => {
    const root = tempDir('shiyu-digest-');
    const ws = createDemoWorkspace({ now: FIXED_NOW, mediaDir: path.join(root, 'media'), demoMediaSourceDir: DEMO_MEDIA });
    const template = ws.digests[0];
    ws.digests = [];
    for (let i = 0; i < 500; i += 1) {
      ws.digests.push({ ...template, id: `cd_${i}`, createdAt: i, chatId: `chat_${i % 3}` });
    }
    capWorkspaceDigests(ws);
    expect(ws.digests.length).toBe(240);
    expect(ws.digests.some((d) => d.id === 'cd_499')).toBe(true);
    expect(ws.digests.some((d) => d.id === 'cd_0')).toBe(false);
  });

  it('handles a larger day (8,000 messages) without throwing or keeping unbounded evidence', () => {
    const root = tempDir('shiyu-heavy-');
    const ws: Workspace = {
      version: 1, demo: false, selfId: 'self', selfName: '我', chats: [], messages: [], tasks: [],
      contexts: {}, digests: [], reports: [], questions: [], exports: [], createdAt: FIXED_NOW, updatedAt: FIXED_NOW,
    };
    const names = ['我', '周然', '陈屿', '许妍', '顾宁', '林知夏'];
    for (let c = 0; c < 10; c += 1) {
      ws.chats.push({ id: `c${c}`, platform: c % 2 ? 'wechat' : 'qq', name: `测试群 ${c + 1}`, kind: 'group', category: 'work', color: '#3678ee' });
    }
    for (let i = 0; i < 8000; i += 1) {
      const self = i % 3 === 0;
      const msg: Message = {
        id: `bulk_${i}`, chatId: `c${i % 10}`, senderId: self ? 'self' : `u${i % 5}`,
        senderName: self ? '我' : names[1 + (i % 5)], isSelf: self,
        timestamp: FIXED_NOW - (8000 - i) * 1000, type: 'text',
        text: self
          ? `我会在明天前确认第 ${i % 37} 个发布事项，并同步客户反馈。`
          : `第 ${i % 53} 个版本测试通过，陈屿负责跟进灰度回滚脚本，客户很满意。`,
      };
      ws.messages.push(msg);
    }
    const started = Date.now();
    const day = resolvePeriod('day', { anchorDate: toDateKey(FIXED_NOW) });
    const result = generateLocalSummaryInWorkspace(ws, day, 'all', { now: FIXED_NOW });
    expect(result.report.messageCount).toBe(8000);
    expect(result.report.sourceMessageIds.length).toBeLessThanOrEqual(48);
    expect(result.report.progress.length).toBeLessThanOrEqual(7);
    expect(ws.tasks.length).toBeLessThanOrEqual(140);
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 60_000);
});

describe('DeepSeek network timeout', () => {
  it('turns a stalled response body into a friendly timeout error', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{"choices":[');
      setTimeout(() => { try { res.end(']}'); } catch { /* ignore */ } }, 1500);
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('unexpected server address');
    let caught: unknown;
    try {
      await chatJSON(
        { baseUrl: `http://127.0.0.1:${address.port}`, model: 'deepseek-chat', apiKey: 'sk-test', timeoutMs: 80 },
        'test',
        'test',
      );
    } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(DeepSeekError);
    expect((caught as Error).message).toMatch(/超时/);
  });
});
