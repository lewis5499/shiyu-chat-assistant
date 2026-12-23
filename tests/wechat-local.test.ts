import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { zstdCompressSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { listWechatDatabases, parseWechatDatabases } from '../src/main/wechatLocal';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyu-wechat-local-'));
const now = new Date(2026, 11, 23, 10, 20, 0).getTime();
const nowSec = Math.floor(now / 1000);
const md5 = (text: string) => crypto.createHash('md5').update(text).digest('hex');

afterAll(() => {
  delete process.env.SHIYU_WECHAT_DB_DIR;
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
});

function buildSyntheticWechat(): string {
  const decrypted = path.join(root, 'decrypted');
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
    expect(group.kind).toBe('group');
    expect(group.category).toBe('work');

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
});
