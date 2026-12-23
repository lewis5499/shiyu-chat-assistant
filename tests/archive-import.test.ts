import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import AdmZip from 'adm-zip';
import { createDemoWorkspace } from '../src/main/seed';
import { buildArchive } from '../src/main/archive';
import { commitParsedImport, parseCsv, parseImportFile } from '../src/main/importer';

const NOW = new Date(2026, 11, 23, 10, 20, 0).getTime();
const DEMO_SRC = path.join(process.cwd(), 'resources', 'demo-media');

function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function demo(root: string) {
  return createDemoWorkspace({
    now: NOW,
    mediaDir: path.join(root, 'media'),
    demoMediaSourceDir: DEMO_SRC,
  });
}

describe('one-click categorized archive', () => {
  it('exports text, media and indexes by category and preserves reports and tasks', () => {
    const root = tempDir('shiyu-archive-');
    const ws = demo(root);
    const output = path.join(root, 'out', 'archive.zip');
    const record = buildArchive(ws, path.join(root, 'media'), { scopeLabel: '全部会话' }, output);
    expect(fs.existsSync(output)).toBe(true);
    expect(record.messageCount).toBe(ws.messages.length);
    expect(record.mediaCount).toBeGreaterThan(8);
    expect(record.missingCount).toBe(0);
    expect(record.size).toBeGreaterThan(500_000);

    const zip = new AdmZip(output);
    const names = zip.getEntries().map((e) => e.entryName);
    expect(names).toContain('00_归档总览.md');
    expect(names).toContain('索引/消息明细.csv');
    expect(names).toContain('索引/媒体附件.csv');
    expect(names).toContain('索引/分类统计.json');
    expect(names).toContain('索引/会话列表.csv');
    expect(names).toContain('01_文字记录/按会话/周然.md');
    expect(names).toContain('01_文字记录/全部文字_按时间.txt');
    expect(names).toContain('02_图片/记录.md');
    expect(names).toContain('03_语音/记录.md');
    expect(names).toContain('05_文件/记录.md');
    expect(names).toContain('06_表情/记录.md');
    expect(names).toContain('07_链接/记录.md');
    expect(names).toContain('08_位置/记录.md');
    expect(names).toContain('11_AI总结/全部报告.md');
    expect(names).toContain('11_AI总结/工作台账.csv');
    expect(names.some((n) => n.startsWith('02_图片/') && n.endsWith('.png'))).toBe(true);
    expect(names.some((n) => n.startsWith('03_语音/') && n.endsWith('.wav'))).toBe(true);
    const stats = JSON.parse(zip.getEntry('索引/分类统计.json')!.getData().toString('utf8'));
    expect(stats.categories.find((c: any) => c.type === 'image').count).toBe(ws.messages.filter((m) => m.type === 'image').length);
    expect(stats.categories.find((c: any) => c.type === 'voice').count).toBeGreaterThan(0);
    const csv = parseCsv(zip.getEntry('索引/消息明细.csv')!.getData().toString('utf8'));
    expect(csv[0]).toContain('消息ID');
    expect(csv.length - 1).toBe(ws.messages.length);
  });

  it('honours chat/date filters and can omit media files while keeping the index', () => {
    const root = tempDir('shiyu-archive-filter-');
    const ws = demo(root);
    const start = new Date(2026, 11, 23, 0, 0, 0).getTime();
    const end = new Date(2026, 11, 24, 0, 0, 0).getTime();
    const output = path.join(root, 'filtered.zip');
    const rec = buildArchive(
      ws,
      path.join(root, 'media'),
      { chatIds: ['c_zhou'], start, end, includeMedia: false },
      output,
    );
    expect(rec.mediaCount).toBe(0);
    const zip = new AdmZip(output);
    const names = zip.getEntries().map((e) => e.entryName);
    expect(names.some((n) => n.startsWith('02_图片/') && n.endsWith('.png'))).toBe(false);
    expect(names).toContain('索引/媒体附件.csv');
    expect(rec.messageCount).toBe(ws.messages.filter((m) => m.chatId === 'c_zhou' && m.timestamp >= start && m.timestamp < end).length);
  });
});

describe('parse and restore archives', () => {
  it('re-imports a ShiYu archive with messages, chats and media', () => {
    const root = tempDir('shiyu-roundtrip-');
    const ws = demo(root);
    const zipPath = path.join(root, 'archive.zip');
    buildArchive(ws, path.join(root, 'media'), {}, zipPath);
    const { parsed, preview } = parseImportFile(zipPath, ws);
    expect(preview.isShiyuArchive).toBe(true);
    expect(parsed.chats.length).toBe(ws.chats.length);
    expect(preview.messageCount).toBe(ws.messages.length);
    expect(preview.mediaCount).toBeGreaterThan(5);
    expect(preview.suggestedSelfId).toBeTruthy();

    const destRoot = tempDir('shiyu-roundtrip-dest-');
    const empty = demo(destRoot);
    empty.messages = [];
    empty.chats = [];
    empty.contexts = {};
    empty.digests = [];
    empty.reports = [];
    empty.tasks = [];
    empty.questions = [];
    const res = commitParsedImport(empty, path.join(destRoot, 'media'), parsed, {
      selfSenderId: preview.suggestedSelfId || '',
      replaceDemo: true,
      now: NOW,
    });
    expect(res.importedMessages).toBe(ws.messages.length);
    expect(res.workspace.messages.length).toBe(ws.messages.length);
    expect(res.workspace.chats.length).toBe(ws.chats.length);
    expect(res.workspace.demo).toBe(false);
    const image = res.workspace.messages.find((m) => m.type === 'image' && m.mediaRef);
    expect(image).toBeTruthy();
    expect(fs.existsSync(path.join(destRoot, 'media', image!.mediaRef!))).toBe(true);
    expect(res.workspace.messages.filter((m) => m.isSelf).length).toBe(ws.messages.filter((m) => m.isSelf).length);
  });

  it('reads common WeChat-style TXT exports with multi-line content and media placeholders', () => {
    const root = tempDir('shiyu-txt-');
    const ws = demo(root);
    const txt = [
      '2026-12-23 09:00:00 陈屿：早，今天评审材料我再看一遍。',
      '第二行补充：重点核对 API 部分。',
      '2026-12-23 09:01:00 我：收到',
      '2026-12-23 09:02:00 陈屿：[图片]',
      '2026-12-23 09:03:00 我：[文件: 发布检查清单.xlsx]',
    ].join('\n');
    const p = path.join(root, '微信_陈屿_2026-12-23.txt');
    fs.writeFileSync(p, txt, 'utf8');
    const { parsed, preview } = parseImportFile(p, ws);
    expect(preview.formatLabel).toBe('TXT 聊天记录');
    expect(preview.platform).toBe('wechat');
    expect(preview.messageCount).toBe(4);
    expect(preview.senders.find((s) => s.name === '我')).toBeTruthy();
    expect(preview.suggestedSelfId).toBeTruthy();
    expect(parsed.chats[0].messages[0].text).toContain('第二行补充');
    expect(parsed.chats[0].messages[2].type).toBe('image');
    expect(parsed.chats[0].messages[3].type).toBe('file');
  });

  it('reads ChatLab JSON and QQ Chat Exporter JSON', () => {
    const root = tempDir('shiyu-json-');
    const ws = demo(root);
    const chatlab = {
      chatlab: { version: '0.0.2', exportedAt: 1798000000 },
      meta: { name: '星云临时讨论', platform: 'qq', type: 'group' },
      members: [
        { platformId: '10001', accountName: '陈屿', groupNickname: '陈屿' },
        { platformId: '20002', accountName: '我' },
      ],
      messages: [
        { sender: '10001', accountName: '陈屿', groupNickname: '陈屿', timestamp: 1797984000, type: 0, content: '发布评审下午三点开始。' },
        { sender: '10001', accountName: '陈屿', timestamp: 1797984060, type: 1, content: '[Image: schedule.png]' },
        { sender: '20002', accountName: '我', timestamp: 1797984120, type: 0, content: '收到，我准时参加。' },
      ],
    };
    const clPath = path.join(root, 'chatlab.json');
    fs.writeFileSync(clPath, JSON.stringify(chatlab), 'utf8');
    const a = parseImportFile(clPath, ws);
    expect(a.preview.formatLabel).toMatch(/ChatLab/);
    expect(a.preview.platform).toBe('qq');
    expect(a.preview.chatKind).toBe('group');
    expect(a.preview.messageCount).toBe(3);
    expect(a.preview.suggestedSelfId).toBe('20002');
    expect(a.preview.typeCounts.image).toBe(1);
    expect(a.parsed.chats[0].messages[2].isSelf).toBe(true);

    const qce = {
      metadata: { name: 'QQChatExporter', version: '6.4.3' },
      chatInfo: { name: '研发对接群', type: 'group', selfUid: 'u_me', selfName: '林知夏' },
      statistics: {},
      messages: [
        {
          id: 'qce-1', timestamp: 1797984000000, time: '2026-12-23 09:00:00', type: 'type_1',
          sender: { uid: 'u_chen', name: '陈屿' },
          content: { text: '新版本已经打包好了。' },
          recalled: false, system: false,
        },
        {
          id: 'qce-2', timestamp: 1797984060000, time: '2026-12-23 09:01:00', type: 'type_2',
          sender: { uid: 'u_chen', name: '陈屿' },
          content: { text: '', resources: [{ type: 'image', filename: 'release.png' }], elements: [{ type: 'image', data: {} }] },
        },
        {
          id: 'qce-3', timestamp: 1797984120000, time: '2026-12-23 09:02:00', type: 'type_1',
          sender: { uid: 'u_me', name: '林知夏' },
          content: { text: '收到。' },
        },
      ],
    };
    const qcePath = path.join(root, 'QQChatExporter_研发对接群.json');
    fs.writeFileSync(qcePath, JSON.stringify(qce), 'utf8');
    const b = parseImportFile(qcePath, ws);
    expect(b.preview.formatLabel).toMatch(/QQ Chat Exporter/);
    expect(b.preview.chatName).toBe('研发对接群');
    expect(b.preview.suggestedSelfId).toBe('u_me');
    expect(b.preview.typeCounts.image).toBe(1);
    expect(b.parsed.chats[0].messages[1].mediaName).toBe('release.png');
    expect(b.parsed.chats[0].messages[2].isSelf).toBe(true);
  });
});

