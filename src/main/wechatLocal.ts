import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { zstdDecompressSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import type { MessageType, Workspace } from '../shared/types';
import type { ParsedChat, ParsedImport, ParsedMessage } from './importer';

const execFileAsync = promisify(execFile);

const PAGE_SIZE = 4096;
const SALT_SIZE = 16;
const RESERVE_SIZE = 80;
const IV_SIZE = 16;
const HMAC_SIZE = 64;
const SQLITE_HEADER = Buffer.from('SQLite format 3\0', 'binary');
const DEFAULT_DAYS = 30;
const MAX_TEXT = 6000;

export interface WechatImportOptions {
  dbDir?: string;
  days?: number;
  now?: number;
  python?: string;
  toolDir?: string;
  keysPath?: string;
  tmpRoot?: string;
}

export interface WechatImportResult {
  parsed: ParsedImport;
  days: number;
  dbDir: string;
  selfUsername: string;
  messageCount: number;
  chatCount: number;
}

interface KeyEntry {
  enc_key: string;
  salt?: string;
}

function normalizeRel(rel: string): string {
  return rel.split(path.sep).join('\\');
}

function isWechatDbaFile(file: string): boolean {
  return /^message_\d+\.db$/i.test(file);
}

/** Read the current data root that WeChat 4 stores in its config .ini files. */
function configDataRoots(): string[] {
  const roots: string[] = [];
  const dir = path.join(process.env.APPDATA || '', 'Tencent', 'xwechat', 'config');
  if (!dir || !fs.existsSync(dir)) return roots;
  let files: string[] = [];
  try { files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.ini')); } catch { return roots; }
  for (const file of files) {
    try {
      const text = fs.readFileSync(path.join(dir, file), 'utf8').replace(/^\uFEFF/, '').trim();
      if (!text || text.length > 400 || /[\r\n]/.test(text)) continue;
      const clean = text.replace(/^"|"$/g, '').replace(/^file:\/\//i, '');
      if (!clean) continue;
      roots.push(clean, path.join(clean, 'xwechat_files'));
    } catch { /* ignore unreadable config files */ }
  }
  return roots;
}

function candidateDataRoots(): string[] {
  const roots = new Set<string>();
  const addRoot = (root: string) => {
    const base = path.basename(root).toLowerCase();
    roots.add(base === 'xwechat_files' ? root : path.join(root, 'xwechat_files'));
  };
  for (const root of configDataRoots()) addRoot(root);
  const home = process.env.USERPROFILE || os.homedir();
  roots.add(path.join(home, 'Documents', 'xwechat_files'));
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const drive = `${letter}:\\`;
    if (!fs.existsSync(drive)) continue;
    roots.add(path.join(drive, 'xwechat_files'));
    addRoot(path.join(drive, 'WeChatData'));
    addRoot(path.join(drive, 'WeixinData'));
    try {
      for (const entry of fs.readdirSync(drive, { withFileTypes: true })) {
        if (entry.isDirectory()) addRoot(path.join(drive, entry.name));
      }
    } catch { /* unreadable drive root */ }
  }
  return [...roots];
}

export interface WechatDatabaseLocation {
  dbDir: string;
  accountDir: string;
  accountName: string;
  root: string;
  modifiedAt: number;
}

export function listWechatDatabases(): WechatDatabaseLocation[] {
  const override = process.env.SHIYU_WECHAT_DB_DIR;
  const dirs: string[] = override ? [override] : candidateDataRoots();
  const found: WechatDatabaseLocation[] = [];
  const seen = new Set<string>();
  for (const root of dirs) {
    let stat: fs.Stats;
    try { stat = fs.statSync(root); } catch { continue; }
    if (!stat.isDirectory()) continue;
    const base = path.basename(root).toLowerCase();
    const dbDirs: string[] = [];
    if (base === 'db_storage' || fs.existsSync(path.join(root, 'message', 'message_fts.db'))) {
      dbDirs.push(path.resolve(root));
    } else if (base === 'xwechat_files') {
      try {
        for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
          if (entry.isDirectory()) dbDirs.push(path.join(root, entry.name, 'db_storage'));
        }
      } catch { /* ignore */ }
    } else {
      dbDirs.push(path.join(root, 'db_storage'));
      if (fs.existsSync(path.join(root, 'xwechat_files'))) {
        try {
          for (const entry of fs.readdirSync(path.join(root, 'xwechat_files'), { withFileTypes: true })) {
            if (entry.isDirectory()) dbDirs.push(path.join(root, 'xwechat_files', entry.name, 'db_storage'));
          }
        } catch { /* ignore */ }
      }
    }
    for (const dbDir of dbDirs) {
      const fts = path.join(dbDir, 'message', 'message_fts.db');
      if (!fs.existsSync(fts)) continue;
      let modifiedAt = 0;
      try { modifiedAt = fs.statSync(fts).mtimeMs; } catch { /* ignore */ }
      try {
        for (const file of fs.readdirSync(path.join(dbDir, 'message'))) {
          if (!isWechatDbaFile(file)) continue;
          const mtime = fs.statSync(path.join(dbDir, 'message', file)).mtimeMs;
          if (mtime > modifiedAt) modifiedAt = mtime;
        }
      } catch { /* ignore */ }
      const resolved = path.resolve(dbDir);
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      found.push({
        dbDir: resolved,
        accountDir: path.dirname(resolved),
        accountName: path.basename(path.dirname(resolved)),
        root: path.dirname(path.dirname(resolved)),
        modifiedAt,
      });
    }
  }
  return found.sort((a, b) => b.modifiedAt - a.modifiedAt);
}

function resolveToolDir(explicit?: string): string {
  const candidates = [
    explicit,
    process.env.SHIYU_WECHAT_TOOL_DIR,
    process.resourcesPath ? path.join(process.resourcesPath, 'wechat-local') : undefined,
    path.resolve(__dirname, '..', 'tools', 'wechat-local'),
    path.resolve(process.cwd(), 'tools', 'wechat-local'),
  ].filter(Boolean) as string[];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'wcdb_key_tool_windows.py'))) return dir;
  }
  throw new Error('缺少本机微信读取组件，请重新安装或保留项目中的 tools/wechat-local 文件夹。');
}

function pythonCandidates(explicit?: string): { command: string; prefix: string[] }[] {
  const list: { command: string; prefix: string[] }[] = [];
  if (explicit) list.push({ command: explicit, prefix: ['-X', 'utf8'] });
  if (process.env.SHIYU_PYTHON) list.push({ command: process.env.SHIYU_PYTHON, prefix: ['-X', 'utf8'] });
  list.push({ command: 'python', prefix: ['-X', 'utf8'] });
  list.push({ command: 'py', prefix: ['-3', '-X', 'utf8'] });
  list.push({ command: 'python3', prefix: ['-X', 'utf8'] });
  return list;
}

async function runPython(script: string, args: string[], explicitPython?: string, timeout = 90_000): Promise<string> {
  let lastError: any = null;
  for (const candidate of pythonCandidates(explicitPython)) {
    try {
      const result = await execFileAsync(candidate.command, [...candidate.prefix, script, ...args], {
        timeout,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
      return String(result.stdout || '');
    } catch (error: any) {
      lastError = error;
      if (error?.code === 'ENOENT') continue;
      if (typeof error?.stdout === 'string' || typeof error?.stderr === 'string') {
        const detail = `${error.stdout || ''}\n${error.stderr || ''}`.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ').slice(0, 360);
        throw new Error(`本机微信读取失败。请确认微信已经登录并保持运行后重试。${detail ? `（${detail}）` : ''}`);
      }
      throw new Error(`本机微信读取失败：${error?.message || '未知原因'}`);
    }
  }
  throw new Error('读取本机微信需要 Python 3.10 或更高版本。请先安装 Python，然后再试一次。');
}

function verifyAndDecryptPage(page: Buffer, encKey: Buffer, macKey: Buffer, pageNo: number): Buffer {
  if (page.length !== PAGE_SIZE) throw new Error('微信数据库页面不完整。');
  if (pageNo === 1) {
    const mac = crypto.createHmac('sha512', macKey)
      .update(page.subarray(SALT_SIZE, PAGE_SIZE - RESERVE_SIZE + IV_SIZE))
      .update(Buffer.from([1, 0, 0, 0]))
      .digest();
    if (!crypto.timingSafeEqual(mac, page.subarray(PAGE_SIZE - HMAC_SIZE))) {
      throw new Error('微信数据库密钥校验没有通过，数据库可能正在被写入，请稍后重试。');
    }
  }
  const iv = page.subarray(PAGE_SIZE - RESERVE_SIZE, PAGE_SIZE - RESERVE_SIZE + IV_SIZE);
  const encrypted = pageNo === 1
    ? page.subarray(SALT_SIZE, PAGE_SIZE - RESERVE_SIZE)
    : page.subarray(0, PAGE_SIZE - RESERVE_SIZE);
  const decipher = crypto.createDecipheriv('aes-256-cbc', encKey, iv);
  decipher.setAutoPadding(false);
  const plain = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return pageNo === 1
    ? Buffer.concat([SQLITE_HEADER, plain, Buffer.alloc(RESERVE_SIZE)])
    : Buffer.concat([plain, Buffer.alloc(RESERVE_SIZE)]);
}

/**
 * Decrypt only the databases we actually read. The local key helper writes
 * per-database keys; decryption itself is done in Node so no extra files are
 * produced by a third-party decryptor.
 */
export function decryptWechatDatabase(sourcePath: string, targetPath: string, encKeyHex: string): void {
  const encKey = Buffer.from(encKeyHex, 'hex');
  if (encKey.length !== 32) throw new Error('微信数据库密钥格式不正确。');
  const size = fs.statSync(sourcePath).size;
  if (size < PAGE_SIZE) throw new Error('微信数据库文件太小或还没有写入。');
  const pages = Math.ceil(size / PAGE_SIZE);
  const readFd = fs.openSync(sourcePath, 'r');
  const writeFd = fs.openSync(targetPath, 'w');
  try {
    const first = Buffer.alloc(PAGE_SIZE);
    fs.readSync(readFd, first, 0, PAGE_SIZE, 0);
    const salt = first.subarray(0, SALT_SIZE);
    const macSalt = Buffer.from(salt.map((b) => b ^ 0x3a));
    const macKey = crypto.pbkdf2Sync(encKey, macSalt, 2, 32, 'sha512');
    for (let pageNo = 1; pageNo <= pages; pageNo += 1) {
      const page = Buffer.alloc(PAGE_SIZE);
      const read = fs.readSync(readFd, page, 0, PAGE_SIZE, (pageNo - 1) * PAGE_SIZE);
      if (read === 0) break;
      if (read < PAGE_SIZE) throw new Error('微信数据库页面不完整。');
      fs.writeSync(writeFd, verifyAndDecryptPage(page, encKey, macKey, pageNo));
      if (pageNo === pages) break;
    }
  } finally {
    try { fs.closeSync(readFd); } catch { /* ignore */ }
    try { fs.closeSync(writeFd); } catch { /* ignore */ }
  }
}

function decodeText(bytes: Uint8Array | null | undefined): string {
  if (!bytes || bytes.length === 0) return '';
  const buf = Buffer.from(bytes);
  if (buf[0] === 0x28 && buf[1] === 0xb5 && buf[2] === 0x2f && buf[3] === 0xfd) {
    try { return zstdDecompressSync(buf).toString('utf8'); } catch { return ''; }
  }
  return buf.toString('utf8');
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function xmlField(xml: string, tag: string): string {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(xml);
  return match ? decodeXmlEntities(match[1].replace(/<[^>]+>/g, '')).trim() : '';
}

function xmlAttr(xml: string, attr: string): string {
  const match = new RegExp(`\\b${attr}="([^"]*)"`, 'i').exec(xml);
  return match ? decodeXmlEntities(match[1]).trim() : '';
}

function cleanFtsText(value: string): string {
  return String(value || '').replace(/\u0008/g, '\n').replace(/\u0000/g, '').replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
}

function clampText(value: string): string {
  if (value.length <= MAX_TEXT) return value;
  return `${value.slice(0, MAX_TEXT - 20).trimEnd()}…（内容较长，已截断）`;
}

function stripTextPrefix(text: string, senderUsername: string): string {
  const prefix = `${senderUsername}:\n`;
  if (senderUsername && text.startsWith(prefix)) return text.slice(prefix.length);
  // Some older group rows store a different sender prefix; only accept a
  // wxid-shaped prefix, never ordinary prose followed by a newline.
  return text.replace(/^wxid_[a-zA-Z0-9_-]{5,80}:\n/, '');
}

function mapTypeAndText(baseType: number, subtype: number, xml: string, ftsText: string, senderUsername: string): {
  type: MessageType;
  text: string;
  url?: string;
  durationSec?: number;
} | null {
  if (baseType === 1) {
    const text = (ftsText || stripTextPrefix(xml, senderUsername)).trim();
    return { type: 'text', text: clampText(text || '[文字消息]') };
  }
  if (baseType === 49) {
    const title = xmlField(xml, 'title');
    const des = xmlField(xml, 'des');
    let text = ftsText || [title, des].filter(Boolean).join('\n');
    if (!text) text = title || '[卡片消息]';
    const urlMatch = /https?:\/\/[^\s<>"']+/i.exec(`${title} ${des} ${xml}`);
    const url = urlMatch ? urlMatch[0].replace(/&amp;/g, '&') : undefined;
    // File transfer records usually only contain the file name. Keep them as
    // file placeholders instead of pretending they are ordinary prose.
    if (/^[^\n]{1,180}\.(?:pdf|docx?|xlsx?|pptx?|zip|rar|7z|txt|csv|md|jpg|png|mp4|mov)$/i.test(text.trim())) {
      return { type: 'file', text: `[文件] ${clampText(text.trim())}`, url };
    }
    return { type: 'text', text: clampText(text), ...(url ? { url } : {}) };
  }
  if (baseType === 3) return { type: 'image', text: '[图片]' };
  if (baseType === 34) {
    const ms = Number(/\bvoicelength="(\d+)"/i.exec(xml)?.[1] || 0);
    return { type: 'voice', text: `[语音]${ms ? ` ${Math.max(1, Math.round(ms / 1000))} 秒` : ''}`, ...(ms ? { durationSec: Math.max(1, Math.round(ms / 1000)) } : {}) };
  }
  if (baseType === 43) return { type: 'video', text: '[视频]' };
  if (baseType === 47) return { type: 'sticker', text: '[表情]' };
  if (baseType === 48) {
    const poiname = xmlAttr(xml, 'poiname');
    const label = xmlAttr(xml, 'label');
    const address = xmlField(xml, 'label') || label;
    return { type: 'location', text: poiname || ftsText || address || '[位置]' };
  }
  if (baseType === 42) {
    const name = ftsText || xmlAttr(xml, 'nickname') || xmlField(xml, 'nickname');
    return { type: 'text', text: clampText(name ? `[联系人] ${name}` : '[联系人名片]') };
  }
  if (baseType === 10000) {
    const content = xmlField(xml, 'content') || ftsText || (xml && !xml.trim().startsWith('<') ? xml.trim() : '');
    return { type: 'system', text: clampText(content || '[系统消息]') };
  }
  if (baseType === 50) {
    const message = xmlField(xml, 'msg') || '通话记录';
    return { type: 'text', text: clampText(`[通话] ${message}`) };
  }
  if (baseType === 35) {
    // Subscription / push mail digest. These are newsletters, not personal chats.
    return null;
  }
  const placeholder = xmlField(xml, 'title') || xmlField(xml, 'content') || ftsText;
  return { type: 'text', text: clampText(placeholder || `[消息类型 ${baseType}，请更新拾语查看]`) };
}

export interface ParseWechatOptions {
  days?: number;
  now?: number;
}

/**
 * Parse decrypted WeChat 4 databases (which may be plaintext from an external
 * decryptor) into the same ParsedImport shape used by file import. Kept separate
 * from key extraction so it can be tested with synthetic databases.
 */
export function parseWechatDatabases(decryptedDir: string, accountName: string, opts: ParseWechatOptions = {}): ParsedImport {
  const now = opts.now ?? Date.now();
  const days = opts.days ?? DEFAULT_DAYS;
  const cutoffSec = Math.floor((now - days * 86_400_000) / 1000);
  const upperSec = Math.floor(now / 1000) + 120;
  const ftsPath = path.join(decryptedDir, 'message', 'message_fts.db');
  if (!fs.existsSync(ftsPath)) throw new Error('没有找到微信消息索引数据库。');

  const warnings: string[] = [];
  const fts = new DatabaseSync(ftsPath, { readOnly: true });
  let usernames: string[] = [];
  let idToUser = new Map<number, string>();
  let ftsTexts = new Map<string, string>();
  try {
    idToUser = new Map(fsUsers(fts));
    usernames = [...new Set(idToUser.values())];
    for (const row of (fts.prepare("select name from sqlite_master where type='table' order by name").all() as { name: string }[])) {
      if (!/^message_fts_v4_\d+$/.test(row.name)) continue;
      const stmt = fts.prepare(`select session_id, message_local_id, create_time, acontent from "${row.name}" where create_time >= ? and create_time <= ?`);
      for (const item of stmt.all(cutoffSec, upperSec) as any[]) {
        const username = idToUser.get(Number(item.session_id));
        if (!username) continue;
        const key = `${username}\u0000${Number(item.message_local_id)}\u0000${Number(item.create_time)}`;
        ftsTexts.set(key, cleanFtsText(String(item.acontent || '')));
      }
    }
  } finally {
    fts.close();
  }

  const contacts = new Map<string, { name: string; localType: number }>();
  try {
    const contactPath = path.join(decryptedDir, 'contact', 'contact.db');
    if (fs.existsSync(contactPath)) {
      const db = new DatabaseSync(contactPath, { readOnly: true });
      try {
        for (const row of db.prepare('select username, remark, nick_name, local_type from contact').all() as any[]) {
          const username = String(row.username || '');
          if (!username) continue;
          contacts.set(username, {
            name: String(row.remark || row.nick_name || '').trim(),
            localType: Number(row.local_type || 0),
          });
        }
      } finally { db.close(); }
    }
  } catch { warnings.push('读取联系人名称时遇到问题，部分聊天会显示账号编号。'); }

  const allNames = new Set(usernames);
  const md5ToUser = new Map<string, string>();
  for (const username of allNames) md5ToUser.set(crypto.createHash('md5').update(username).digest('hex'), username);
  const strippedAccount = accountName.replace(/_[0-9a-f]{4}$/i, '');
  const selfUsername = [accountName, strippedAccount].find((name) => allNames.has(name))
    || [...allNames].find((name) => name.startsWith(strippedAccount) && name.length <= strippedAccount.length + 5)
    || strippedAccount;

  const ignored = (username: string): boolean => {
    if (!username) return true;
    if (/^gh_/i.test(username)) return true;
    if (/@openim$/i.test(username)) return true;
    return ['brandsessionholder', 'weixin', 'floatbottle', 'fmessage', 'medianote', 'newsapp', 'notifymessage'].includes(username);
  };

  const chatMeta = new Map<string, { name: string; kind: 'group' | 'private'; messages: ParsedMessage[] }>();
  const seen = new Set<string>();
  const messageRoot = path.join(decryptedDir, 'message');
  const shardFiles = fs.readdirSync(messageRoot).filter(isWechatDbaFile).sort();
  let rawChatted = 0;

  for (const file of shardFiles) {
    const db = new DatabaseSync(path.join(messageRoot, file), { readOnly: true });
    const nameMap = new Map<number, string>();
    try {
      for (const row of db.prepare('select rowid, user_name from Name2Id').all() as any[]) {
        nameMap.set(Number(row.rowid), String(row.user_name || ''));
      }
      const tables = db.prepare("select name from sqlite_master where type='table' and name like 'Msg_%'").all() as { name: string }[];
      for (const table of tables) {
        const username = md5ToUser.get(table.name.slice(4));
        if (!username || ignored(username)) continue;
        const rows = db.prepare(`select local_id, local_type, real_sender_id, create_time, message_content from "${table.name}" where create_time >= ? and create_time <= ? order by create_time asc, local_id asc`).all(cutoffSec, upperSec) as any[];
        let meta = chatMeta.get(username);
        if (!meta) {
          const kind = username.endsWith('@chatroom') ? 'group' : 'private';
          const contact = contacts.get(username);
          const name = (contact?.name || username).trim() || username;
          meta = { name, kind, messages: [] };
          chatMeta.set(username, meta);
        }
        for (const row of rows) {
          const localId = Number(row.local_id);
          const timestamp = Number(row.create_time) * 1000;
          const key = `${username}\u0000${localId}\u0000${Math.floor(Number(row.create_time))}`;
          if (seen.has(key)) continue;
          seen.add(key);
          rawChatted += 1;
          const senderUsername = nameMap.get(Number(row.real_sender_id)) || '';
          const localType = Number(row.local_type);
          const baseType = localType % 4294967296;
          const subtype = Math.floor(localType / 4294967296);
          let xml = '';
          try { xml = decodeText(row.message_content); } catch { xml = ''; }
          const ftsText = ftsTexts.get(key) || '';
          const mapped = mapTypeAndText(baseType, subtype, xml, ftsText, senderUsername);
          if (!mapped) continue;
          const sender = senderUsername || 'unknown';
          const senderName = mapped.type === 'system'
            ? '系统'
            : sender === selfUsername
              ? (contacts.get(selfUsername)?.name || '我')
              : (contacts.get(sender)?.name || (sender === 'unknown' ? '未知成员' : sender));
          meta.messages.push({
            id: `wc_${path.basename(file, '.db')}_${crypto.createHash('md5').update(username).digest('hex').slice(0, 10)}_${localId}_${Number(row.create_time)}`,
            senderId: sender,
            senderName,
            timestamp,
            type: mapped.type,
            text: mapped.text,
            ...(mapped.url ? { url: mapped.url } : {}),
            ...(mapped.durationSec ? { durationSec: mapped.durationSec } : {}),
          });
        }
      }
    } finally { db.close(); }
  }

  const entries = [...chatMeta.entries()]
    .filter(([, meta]) => meta.messages.length > 0)
    .sort((a, b) => (b[1].messages[b[1].messages.length - 1]?.timestamp || 0) - (a[1].messages[a[1].messages.length - 1]?.timestamp || 0));
  const nameCounts = new Map<string, number>();
  for (const [, meta] of entries) nameCounts.set(meta.name, (nameCounts.get(meta.name) || 0) + 1);
  const chats: ParsedChat[] = entries
    .map(([username, meta]) => {
      const kind = meta.kind;
      const duplicate = (nameCounts.get(meta.name) || 0) > 1;
      return {
        name: duplicate ? `${meta.name}（${username.slice(-6)}）` : meta.name,
        kind,
        platform: 'wechat' as const,
        category: (kind === 'group' ? 'work' : 'personal') as 'work' | 'personal',
        messages: meta.messages,
      };
    });

  const allMessages = chats.flatMap((chat) => chat.messages);
  if (chats.length > 0 && days < 3650) warnings.push(`已读取最近 ${days} 天有记录的聊天；更早的历史本次没有导入。`);
  if (allMessages.some((m) => ['image', 'voice', 'video', 'sticker'].includes(m.type))) {
    warnings.push('图片、语音、视频和表情只保留文字提示，附件原件没有复制到拾语。');
  }
  if (rawChatted > 0 && allMessages.length === 0) warnings.push('这些聊天里暂无可显示的消息。');

  return {
    fileName: '微信本机数据库',
    formatLabel: `本机微信 · 最近 ${days} 天`,
    platform: 'wechat',
    chats,
    warnings,
    isShiyuArchive: false,
    sourceKind: 'wechat-local',
    suggestedSelfId: selfUsername,
  };
}

function fsUsers(db: DatabaseSync): [number, string][] {
  const rows = db.prepare('select rowid, username from name2id').all() as any[];
  return rows.map((row) => [Number(row.rowid), String(row.username || '')]);
}

function messageTimeSpan(messages: { timestamp: number }[]): { start: number; end: number } {
  let start = 0;
  let end = 0;
  for (const m of messages) {
    if (!start || m.timestamp < start) start = m.timestamp;
    if (m.timestamp > end) end = m.timestamp;
  }
  return { start, end };
}

/**
 * End-to-end local WeChat import: locate the active account, extract keys from
 * the running Weixin process with the bundled open-source helper, decrypt the
 * message shards needed for the chosen window, and convert to ParsedImport.
 */
export async function prepareWechatLocalImport(workspace: Workspace, opts: WechatImportOptions = {}): Promise<WechatImportResult> {
  void workspace;
  const days = Math.max(1, Math.floor(opts.days ?? DEFAULT_DAYS));
  const now = opts.now ?? Date.now();
  const locations = listWechatDatabases();
  const dbDir = opts.dbDir || locations[0]?.dbDir;
  if (!dbDir || !fs.existsSync(dbDir)) {
    throw new Error('没有找到本机微信数据库。请先打开并登录电脑版微信（4.x），或者用「选择文件」导入已导出的记录。');
  }
  const accountDir = path.dirname(path.resolve(dbDir));
  const accountName = path.basename(accountDir);
  const tmp = fs.mkdtempSync(path.join(opts.tmpRoot || os.tmpdir(), 'shiyu-wechat-'));
  try {
    let keysPath = opts.keysPath;
    const toolDir = resolveToolDir(opts.toolDir);
    if (!keysPath) {
      keysPath = path.join(tmp, 'all_keys.json');
      await runPython(path.join(toolDir, 'wcdb_key_tool_windows.py'), [
        'extract', '--db-dir', dbDir, '--output', keysPath,
      ], opts.python);
    }
    if (!fs.existsSync(keysPath)) throw new Error('没有读取到微信数据库密钥。');
    const keys = JSON.parse(fs.readFileSync(keysPath, 'utf8')) as Record<string, KeyEntry>;
    const outDir = path.join(tmp, 'decrypted');
    const messageRoot = path.join(dbDir, 'message');
    const shards = fs.readdirSync(messageRoot).filter(isWechatDbaFile).sort();
    const toDecrypt = ['message_fts.db', ...shards].map((f) => path.join('message', f));
    toDecrypt.push(path.join('contact', 'contact.db'));
    for (const rel of toDecrypt) {
      const source = path.join(dbDir, rel);
      if (!fs.existsSync(source)) continue;
      const normalized = normalizeRel(rel);
      const entry = keys[normalized] || keys[rel.replace(/\\/g, '/')];
      if (!entry?.enc_key) throw new Error('微信数据库密钥不齐，请保持微信运行后重试。');
      const target = path.join(outDir, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      try {
        decryptWechatDatabase(source, target, entry.enc_key);
      } catch (error) {
        const name = path.basename(rel);
        throw new Error(`${name} 读取失败：${(error as Error).message}`);
      }
    }
    const parsed = parseWechatDatabases(outDir, accountName, { days, now });
    const all = parsed.chats.flatMap((chat) => chat.messages);
    const span = messageTimeSpan(all);
    if (all.length === 0) throw new Error(`最近 ${days} 天没有读取到可显示的微信消息。可以稍后重试，或先用「选择文件」导入导出的记录。`);
    return {
      parsed: {
        ...parsed,
        warnings: [
          `当前登录账号，读取范围 ${span.start ? new Date(span.start).toLocaleDateString('zh-CN') : ''} 至 ${new Date(span.end).toLocaleDateString('zh-CN')}。`,
          ...parsed.warnings,
        ],
      },
      days,
      dbDir,
      selfUsername: String(parsed.suggestedSelfId || ''),
      messageCount: all.length,
      chatCount: parsed.chats.length,
    };
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp cleanup best effort */ }
  }
}
