import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { zstdCompressSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { fetchWechatUpdates, listWechatChats, listWechatDatabases, macWechatDataRoots, mergeWechatUpdatesIntoWorkspace, parseWechatDatabases, prepareWechatLocalImport, snapshotWechatSignatures, wechatKeyToolName } from '../src/main/wechatLocal';
import type { Workspace } from '../src/shared/types';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyu-wechat-local-'));
const now = Date.UTC(2026, 11, 23, 2, 20, 0);
const nowSec = Math.floor(now / 1000);
const md5 = (text: string) => crypto.createHash('md5').update(text).digest('hex');

afterAll(() => {
  delete process.env.SHIYU_WECHAT_DB_DIR;
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
});

function buildSyntheticWechat(subdir = 'decrypted'): string {
  const decrypted = path.join(root, subdir);
  const messageDir = path.join(decrypted, 'message');
  const contactDir = path.join(decrypted, 'contact');
  fs.mkdirSync(messageDir, { recursive: true });
  fs.mkdirSync(contactDir, { recursive: true });

  const fts = new DatabaseSync(path.join(messageDir, 'message_fts.db'));
  fts.exec('create table name2id (username text)');
  fts.exec('create table message_fts_v4_0 (acontent text, message_local_id integer, sort_seq integer, local_type integer, session_id integer, sender_id integer, create_time integer)');
  const addName = fts.prepare('insert into name2id(rowid, username) values(?, ?)');
  addName.run(1, 'wxid_self');
  addName.run(2, 'wxid_friend');
  addName.run(3, '456@chatroom');
  const addFts = fts.prepare('insert into message_fts_v4_0(acontent, message_local_id, sort_seq, local_type, session_id, sender_id, create_time) values(?, ?, ?, ?, ?, ?, ?)');
  addFts.run('你好，明天见\u0008', 1, 1, 1, 2, 2, nowSec - 60);
  addFts.run('项目排期.pdf\u0008', 4, 4, 49, 2, 2, nowSec - 30);
  addFts.run('群里见', 1, 1, 1, 3, 2, nowSec - 20);
  fts.close();

  const contact = new DatabaseSync(path.join(contactDir, 'contact.db'));
  contact.exec('create table contact (username text, remark text, nick_name text, local_type integer)');
  const addContact = contact.prepare('insert into contact(username, remark, nick_name, local_type) values(?, ?, ?, ?)');
  addContact.run('wxid_self', '我', '我', 1);
  addContact.run('wxid_friend', '周然', '周然昵称', 1);
  addContact.run('456@chatroom', '', '项目群', 2);
  contact.close();

  const raw = new DatabaseSync(path.join(messageDir, 'message_0.db'));
  raw.exec('create table Name2Id (user_name text, is_session integer)');
  raw.prepare('insert into Name2Id(rowid, user_name, is_session) values(1, ?, 0)').run('wxid_self');
  raw.prepare('insert into Name2Id(rowid, user_name, is_session) values(2, ?, 0)').run('wxid_friend');
  const columns = 'local_id integer, local_type integer, real_sender_id integer, create_time integer, message_content blob';
  raw.exec(`create table "Msg_${md5('wxid_friend')}" (${columns})`);
  raw.exec(`create table "Msg_${md5('456@chatroom')}" (${columns})`);
  const add = (chat: string, localId: number, localType: number, sender: number, ts: number, content: Buffer | string) => {
    raw.prepare(`insert into "Msg_${md5(chat)}"(local_id, local_type, real_sender_id, create_time, message_content) values(?, ?, ?, ?, ?)`)
      .run(localId, localType, sender, ts, content);
  };
  add('wxid_friend', 1, 1, 2, nowSec - 60, Buffer.from('RAW文本不该覆盖FTS文本'));
  add('wxid_friend', 2, 3, 1, nowSec - 50, zstdCompressSync(Buffer.from('<msg><img /></msg>')));
  add('wxid_friend', 3, 34, 2, nowSec - 40, zstdCompressSync(Buffer.from('<msg><voicemsg voicelength="3200" /></msg>')));
  add('wxid_friend', 4, 49, 2, nowSec - 30, Buffer.from('<msg><appmsg><title>错误标题</title></appmsg></msg>'));
  add('wxid_friend', 5, 10000, 0, nowSec - 25, Buffer.from('周然撤回了一条消息'));
  add('wxid_friend', 6, 1, 2, nowSec - 40 * 86_400, Buffer.from('很久以前的消息'));
  add('wxid_friend', 7, 1, 1, nowSec - 10, Buffer.from('wxid_self:\n我自己发的'));
  add('456@chatroom', 1, 1, 2, nowSec - 20, Buffer.from('群里见'));
  raw.close();
  return decrypted;
}


describe('WeChat 4 local database parser', () => {
  it('reads text via FTS, media placeholders, system messages, self identity and recency window', () => {
    const dir = buildSyntheticWechat();
    const parsed = parseWechatDatabases(dir, 'wxid_self_b432', { days: 30, now });
    expect(parsed.sourceKind).toBe('wechat-local');
    expect(parsed.suggestedSelfId).toBe('wxid_self');
    expect(parsed.chats).toHaveLength(2);
    const friend = parsed.chats.find((chat) => chat.name === '周然')!;
    const group = parsed.chats.find((chat) => chat.name === '项目群')!;
    expect(friend.kind).toBe('private');
    expect(friend.category).toBe('personal');
    expect(friend.sourceUsername).toBe('wxid_friend');
    expect(group.kind).toBe('group');
    expect(group.category).toBe('work');
    expect(group.sourceUsername).toBe('456@chatroom');

    const texts = friend.messages.map((m) => m.text);
    expect(texts).toContain('你好，明天见');
    expect(texts).not.toContain('RAW文本不该覆盖FTS文本');
    expect(texts).toContain('我自己发的');
    expect(texts).toContain('周然撤回了一条消息');
    expect(texts).not.toContain('很久以前的消息');
    expect(friend.messages.find((m) => m.type === 'image')?.text).toBe('[图片]');
    expect(friend.messages.find((m) => m.type === 'voice')).toMatchObject({ text: '[语音] 3 秒', durationSec: 3 });
    expect(friend.messages.find((m) => m.type === 'file')).toMatchObject({ text: '[文件] 项目排期.pdf' });
    expect(friend.messages.find((m) => m.type === 'system')?.senderName).toBe('系统');
    expect(friend.messages.find((m) => m.text === '我自己发的')?.senderName).toBe('我');
    expect(friend.messages.every((m, index) => index === 0 || friend.messages[index - 1].timestamp <= m.timestamp)).toBe(true);
    expect(friend.messages.find((m) => m.text === '你好，明天见')?.senderName).toBe('周然');
    expect(group.messages).toHaveLength(1);
    expect(group.messages[0].senderId).toBe('wxid_friend');
    expect(parsed.warnings.join(' ')).toContain('图片、语音、视频和表情只保留文字提示');

    const onlyGroup = parseWechatDatabases(dir, 'wxid_self_b432', { startMs: now - 30 * 86_400_000, endMs: now, chatUsernames: ['456@chatroom'] });
    expect(onlyGroup.chats.map((chat) => chat.name)).toEqual(['项目群']);
    expect(onlyGroup.chats[0].messages).toHaveLength(1);
    expect(onlyGroup.formatLabel).toContain('2026/');

    const historical = parseWechatDatabases(dir, 'wxid_self_b432', {
      startMs: now - 41 * 86_400_000,
      endMs: now - 39 * 86_400_000,
      chatUsernames: ['wxid_friend'],
    });
    expect(historical.chats.map((chat) => chat.name)).toEqual(['周然']);
    expect(historical.chats[0].messages.map((message) => message.text)).toEqual(['很久以前的消息']);
  });

  it('merges polled messages into an imported chat, preserves self direction and skips duplicates', () => {
    const ws: Workspace = {
      version: 1, demo: false, selfId: 'wxid_self', selfName: '我',
      chats: [{ id: 'c_friend', platform: 'wechat', name: '周然', sourceUsername: 'wxid_friend', kind: 'private', color: '#000' }],
      messages: [{
        id: 'old_1', chatId: 'c_friend', senderId: 'wxid_friend', senderName: '周然', isSelf: false,
        timestamp: now - 1000, type: 'text', text: '原有消息',
      }],
      tasks: [], contexts: {}, digests: [], reports: [], questions: [], exports: [], createdAt: now, updatedAt: now,
    };
    const result = mergeWechatUpdatesIntoWorkspace(ws, [{
      name: '周然', kind: 'private', platform: 'wechat', sourceUsername: 'wxid_friend',
      messages: [
        { id: 'old_1', senderId: 'wxid_friend', senderName: '周然', timestamp: now - 1000, type: 'text', text: '原有消息' },
        { id: 'new_self', senderId: 'wxid_self', senderName: '我', timestamp: now + 1000, type: 'text', text: '我发出的新消息' },
        { id: 'new_other', senderId: 'wxid_friend', senderName: '周然', timestamp: now - 2000, type: 'text', text: '对方发来的新消息' },
      ],
    }, {
      name: '未导入的聊天', kind: 'group', platform: 'wechat', sourceUsername: 'not_in_workspace',
      messages: [{ id: 'unrelated', senderId: 'x', senderName: 'x', timestamp: now + 2000, type: 'text', text: '不该加入' }],
    }]);
    expect(result.added).toBe(2);
    expect(result.maxTimestamp).toBe(now + 1000);
    expect(ws.messages.map((m) => m.id)).toEqual(['new_other', 'old_1', 'new_self']);
    expect(ws.messages.find((m) => m.id === 'new_self')).toMatchObject({ isSelf: true, chatId: 'c_friend' });
    expect(ws.messages.find((m) => m.id === 'new_other')).toMatchObject({ isSelf: false, chatId: 'c_friend' });
    expect(ws.messages.some((m) => m.text === '不该加入')).toBe(false);
  });

  it('lists a direct db_storage override and detects the account directory', () => {
    const dbDir = path.join(root, 'G-WeChatData', 'xwechat_files', 'wxid_self_b432', 'db_storage');
    fs.mkdirSync(path.join(dbDir, 'message'), { recursive: true });
    fs.writeFileSync(path.join(dbDir, 'message', 'message_fts.db'), 'synthetic');
    process.env.SHIYU_WECHAT_DB_DIR = dbDir;
    try {
      const list = listWechatDatabases();
      expect(list).toHaveLength(1);
      expect(list[0].accountName).toBe('wxid_self_b432');
      expect(list[0].dbDir).toBe(path.resolve(dbDir));
    } finally {
      delete process.env.SHIYU_WECHAT_DB_DIR;
    }
  });

  it('detects macOS database roots and chooses the matching helper', () => {
    expect(wechatKeyToolName('win32')).toBe('wcdb_key_tool_windows.py');
    expect(wechatKeyToolName('darwin')).toBe('wcdb_key_tool_macos.py');
    expect(macWechatDataRoots('/Users/demo')).toContain(
      path.join('/Users/demo', 'Library', 'Containers', 'com.tencent.xinWeChat', 'Data', 'Documents', 'xwechat_files'),
    );
    expect(macWechatDataRoots('/Users/demo')).toContain(path.join('/Users/demo', 'Documents', 'xwechat_files'));
  });

  it('decrypts SQLCipher fixtures and returns chat lists and previews using explicit keys', async () => {
    const fixture = path.join(__dirname, 'fixtures', 'wechat');
    const dbDir = path.join(root, 'pipeline', 'xwechat_files', 'wxid_self_b432', 'db_storage');
    fs.cpSync(fixture, dbDir, { recursive: true });
    const keysPath = path.join(dbDir, 'keys.json');
    const list = await listWechatChats({ dbDir, keysPath });
    expect(list.accountName).toBe('wxid_self_b432');
    expect(list.selfUsername).toBe('wxid_self');
    expect(list.chats.map((chat) => chat.name)).toEqual(expect.arrayContaining(['周然', '项目群']));
    const prepared = await prepareWechatLocalImport({} as Workspace, {
      dbDir, keysPath, startMs: now - 30 * 86_400_000, endMs: now, chatUsernames: ['wxid_friend'], now,
    });
    expect(prepared.parsed.sourceKind).toBe('wechat-local');
    expect(prepared.parsed.chats.map((chat) => chat.name)).toEqual(['周然']);
    expect(prepared.messageCount).toBeGreaterThan(0);
    expect(prepared.parsed.chats[0].messages.map((message) => message.text)).toContain('你好，明天见');
    expect(prepared.parsed.chats[0].messages.map((message) => message.text)).not.toContain('很久以前的消息');
    const unchanged = await fetchWechatUpdates({
      dbDir, keysPath, accountName: 'wxid_self_b432', chatUsernames: ['wxid_friend'], cursorMs: now - 30 * 86_400_000,
      signatures: prepared.signatures, now,
    });
    expect(unchanged.messageCount).toBe(0);
    expect(unchanged.parsed).toBeNull();
  });

  it('detects changed encrypted shards and returns both received and sent updates', async () => {
    const fixture = path.join(__dirname, 'fixtures', 'wechat');
    const updatedFixture = path.join(__dirname, 'fixtures', 'wechat-updated');
    const dbDir = path.join(root, 'updated', 'xwechat_files', 'wxid_self_b432', 'db_storage');
    fs.cpSync(fixture, dbDir, { recursive: true });
    const keysPath = path.join(dbDir, 'keys.json');
    const signatures = snapshotWechatSignatures(dbDir);
    for (const file of ['message/message_0.db', 'message/message_fts.db']) {
      fs.copyFileSync(path.join(updatedFixture, file), path.join(dbDir, file));
      const future = new Date(Date.now() + 3000); fs.utimesSync(path.join(dbDir, file), future, future);
    }
    const current = snapshotWechatSignatures(dbDir);
    expect(current['message/message_0.db']).not.toBe(signatures['message/message_0.db']);
    const result = await fetchWechatUpdates({
      dbDir, keysPath, accountName: 'wxid_self_b432', chatUsernames: ['wxid_friend'],
      cursorMs: now - 60_000, signatures, now: now + 10_000,
    });
    expect(result.parsed?.chats).toHaveLength(1);
    const texts = result.parsed?.chats[0].messages.map((message) => message.text) || [];
    expect(texts).toEqual(expect.arrayContaining(['自动同步的新消息', '我发出的同步消息']));
    expect(result.parsed?.chats[0].messages.find((message) => message.text === '我发出的同步消息')?.senderId).toBe('wxid_self');
    expect(result.signatures).toEqual(current);
    expect(result.messageCount).toBe(8);
  });
});
