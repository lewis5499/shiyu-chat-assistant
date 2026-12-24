import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { zstdDecompressSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import type { Message, MessageType, WechatChatInfo, WechatChatList, Workspace } from '../shared/types';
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
  /** Explicit local-time millisecond bounds (override days). startMs 0 means all history. */
  startMs?: number;
  endMs?: number;
  /** Only import these WeChat usernames (private contacts or @chatroom groups). */
  chatUsernames?: string[];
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
  accountName: string;
  selfUsername: string;
  messageCount: number;
  chatCount: number;
  startMs: number;
  endMs: number;
  /** File snapshot taken before decrypting, used as the polling baseline. */
  signatures: Record<string, string>;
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

/** macOS WeChat 4.x stores the per-account databases inside its sandbox container. */
export function macWechatDataRoots(home: string): string[] {
  return [
    path.join(home, 'Library', 'Containers', 'com.tencent.xinWeChat', 'Data', 'Documents', 'xwechat_files'),
    path.join(home, 'Documents', 'xwechat_files'),
    path.join(home, 'xwechat_files'),
  ];
}

function candidateDataRoots(): string[] {
  const roots = new Set<string>();
  const addRoot = (root: string) => {
    const base = path.basename(root).toLowerCase();
    roots.add(base === 'xwechat_files' ? root : path.join(root, 'xwechat_files'));
  };
  if (process.platform === 'darwin') {
    for (const root of macWechatDataRoots(os.homedir())) addRoot(root);
    return [...roots];
  }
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

function ignoredUsername(username: string): boolean {
  if (!username) return true;
  if (/^gh_/i.test(username)) return true;
  if (/@openim$/i.test(username)) return true;
  return ['brandsessionholder', 'weixin', 'floatbottle', 'fmessage', 'medianote', 'newsapp', 'notifymessage'].includes(username);
}

/**
 * A cheap file signature used by auto-sync. New/changed WeChat message shards
 * change the mtime/size, so polling can skip decrypting anything when idle.
 */
export function snapshotWechatSignatures(dbDir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const remember = (rel: string) => {
    try {
      const stat = fs.statSync(path.join(dbDir, rel));
      out[rel.split(path.sep).join('/')] = `${Math.floor(stat.mtimeMs)}:${stat.size}`;
    } catch { /* deleted or unreadable */ }
  };
  try {
    for (const file of fs.readdirSync(path.join(dbDir, 'message'))) {
      if (isWechatDbaFile(file) || file === 'message_fts.db') remember(path.join('message', file));
    }
  } catch { /* ignore */ }
  remember(path.join('contact', 'contact.db'));
  return out;
}

const wechatKeyCache = new Map<string, { keys: Record<string, KeyEntry>; at: number }>();

export function clearWechatKeyCache(): void {
  wechatKeyCache.clear();
}

export function wechatKeyToolName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'darwin' ? 'wcdb_key_tool_macos.py' : 'wcdb_key_tool_windows.py';
}

/** Extract the per-account WCDB keys once and keep them only in main-process memory. */
async function getWechatKeys(dbDir: string, opts: WechatImportOptions, force = false): Promise<Record<string, KeyEntry>> {
  const key = path.resolve(dbDir);
  const explicitKeyFile = opts.keysPath || process.env.SHIYU_WECHAT_KEYS_FILE;
  if (explicitKeyFile) {
    const explicit = JSON.parse(fs.readFileSync(explicitKeyFile, 'utf8')) as Record<string, KeyEntry>;
    wechatKeyCache.set(key, { keys: explicit, at: Date.now() });
    return explicit;
  }
  const cached = wechatKeyCache.get(key);
  if (!force && cached && Date.now() - cached.at < 30 * 60_000) return cached.keys;
  const tmp = fs.mkdtempSync(path.join(opts.tmpRoot || os.tmpdir(), 'shiyu-wechat-keys-'));
  try {
    const toolDir = resolveToolDir(opts.toolDir);
    const keysPath = path.join(tmp, 'all_keys.json');
    const helperName = wechatKeyToolName();
    const helperArgs = ['extract', '--db-dir', dbDir, '--output', keysPath];
    // On macOS the initial LLDB capture needs an interactive WeChat re-login and can wait
    // 180 seconds. Automatic reads must never hang: use the cached passphrase (or the
    // legacy raw-key scan) here; the one-time setup guide performs the interactive capture.
    if (helperName === 'wcdb_key_tool_macos.py') helperArgs.push('--legacy-only');
    await runPython(path.join(toolDir, helperName), helperArgs, opts.python, helperName === 'wcdb_key_tool_macos.py' ? 240_000 : 90_000);
    if (!fs.existsSync(keysPath)) throw new Error('没有读取到微信数据库密钥。');
    const keys = JSON.parse(fs.readFileSync(keysPath, 'utf8')) as Record<string, KeyEntry>;
    wechatKeyCache.set(key, { keys, at: Date.now() });
    return keys;
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

export function resolveToolDir(explicit?: string): string {
  const helperName = wechatKeyToolName();
  const candidates = [
    explicit,
    process.env.SHIYU_WECHAT_TOOL_DIR,
    process.resourcesPath ? path.join(process.resourcesPath, 'wechat-local') : undefined,
    path.resolve(__dirname, '..', 'tools', 'wechat-local'),
    path.resolve(process.cwd(), 'tools', 'wechat-local'),
  ].filter(Boolean) as string[];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, helperName))) return dir;
  }
  throw new Error(`缺少本机微信读取组件 ${helperName}，请重新安装或保留项目中的 tools/wechat-local 文件夹。`);
}

function pythonCandidates(explicit?: string): { command: string; prefix: string[] }[] {
  const list: { command: string; prefix: string[] }[] = [];
  if (explicit) list.push({ command: explicit, prefix: ['-X', 'utf8'] });
  if (process.env.SHIYU_PYTHON) list.push({ command: process.env.SHIYU_PYTHON, prefix: ['-X', 'utf8'] });
  list.push({ command: 'python', prefix: ['-X', 'utf8'] });
  list.push({ command: 'py', prefix: ['-3', '-X', 'utf8'] });
  list.push({ command: 'python3', prefix: ['-X', 'utf8'] });
  // Electron launched from Finder does not get Homebrew's PATH on macOS.
  if (process.platform === 'darwin') {
    for (const command of ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3']) {
      list.push({ command, prefix: ['-X', 'utf8'] });
    }
  }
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
        const macHint = process.platform === 'darwin'
          ? 'macOS 首次使用请先运行 tools/wechat-local/setup-macos-wechat.command（说明见 docs/SHIYU-1.3.md）完成一次「微信密钥初始化」，之后会自动读取；并确认已授予拾语完全磁盘访问权限。'
          : '请确认微信已经登录并保持运行后重试。';
        throw new Error(`本机微信读取失败。${macHint}${detail ? `（${detail}）` : ''}`);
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
export async function decryptWechatDatabase(sourcePath: string, targetPath: string, encKeyHex: string): Promise<void> {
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
      // Yield periodically so polling/import decryption does not freeze the main process.
      if (pageNo % 192 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
      if (pageNo === pages) break;
    }
  } finally {
    try { fs.closeSync(readFd); } catch { /* ignore */ }
    try { fs.closeSync(writeFd); } catch { /* ignore */ }
  }
}

async function decryptSelectedFiles(
  dbDir: string,
  outDir: string,
  keys: Record<string, KeyEntry>,
  rels: string[],
  label: string,
): Promise<void> {
  for (const rel of rels) {
    const source = path.join(dbDir, rel);
    if (!fs.existsSync(source)) continue;
    const entry = keys[normalizeRel(rel)] || keys[rel.replace(/\\/g, '/')];
    if (!entry?.enc_key) throw new Error(`${label}的数据库密钥不齐，请保持微信运行后重试。`);
    const target = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try {
      await decryptWechatDatabase(source, target, entry.enc_key);
    } catch (error) {
      const name = path.basename(rel);
      throw new Error(`${name} 读取失败：${(error as Error).message}`);
    }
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
  startMs?: number;
  endMs?: number;
  chatUsernames?: string[];
}

/**
 * Parse decrypted WeChat 4 databases (which may be plaintext from an external
 * decryptor) into the same ParsedImport shape used by file import. Kept separate
 * from key extraction so it can be tested with synthetic databases.
 */
export function parseWechatDatabases(decryptedDir: string, accountName: string, opts: ParseWechatOptions = {}): ParsedImport {
  const now = opts.now ?? Date.now();
  const defaultDays = opts.days ?? DEFAULT_DAYS;
  const endMs = opts.endMs ?? now;
  const isDaysMode = opts.startMs === undefined && opts.endMs === undefined;
  const startMs = opts.startMs ?? (endMs - defaultDays * 86_400_000);
  const allHistory = opts.startMs !== undefined && opts.startMs <= 0;
  const cutoffSec = Math.floor(Math.max(0, startMs) / 1000);
  const upperSec = Math.ceil(endMs / 1000) + 1;
  const chatFilter = opts.chatUsernames ? new Set(opts.chatUsernames) : null;
  const dayLabel = (value: number) => new Date(value).toLocaleDateString('zh-CN');
  const rangeLabel = allHistory ? '全部历史' : isDaysMode ? `最近 ${defaultDays} 天` : `${dayLabel(startMs)}–${dayLabel(endMs)}`;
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
        if (chatFilter && !chatFilter.has(username)) continue;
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
        if (!username || ignoredUsername(username)) continue;
        if (chatFilter && !chatFilter.has(username)) continue;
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
        sourceUsername: username,
        kind,
        platform: 'wechat' as const,
        category: (kind === 'group' ? 'work' : 'personal') as 'work' | 'personal',
        messages: meta.messages,
      };
    });

  const allMessages = chats.flatMap((chat) => chat.messages);
  if (chats.length > 0) {
    if (allHistory) warnings.push('已读取全部历史记录。');
    else if (isDaysMode) warnings.push(`已读取${rangeLabel}有记录的聊天；更早的历史本次没有导入。`);
    else warnings.push(`已读取${rangeLabel}有记录的聊天；范围外的记录本次没有导入。`);
  }
  if (allMessages.some((m) => ['image', 'voice', 'video', 'sticker'].includes(m.type))) {
    warnings.push('图片、语音、视频和表情只保留文字提示，附件原件没有复制到拾语。');
  }
  if (rawChatted > 0 && allMessages.length === 0) warnings.push('这些聊天里暂无可显示的消息。');

  return {
    fileName: '微信本机数据库',
    formatLabel: `本机微信 · ${rangeLabel}`,
    platform: 'wechat',
    chats,
    warnings,
    isShiyuArchive: false,
    sourceKind: 'wechat-local',
    suggestedSelfId: selfUsername,
    suggestedSelfName: contacts.get(selfUsername)?.name || '我',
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
  const now = opts.now ?? Date.now();
  const defaultDays = Math.max(1, Math.floor(opts.days ?? DEFAULT_DAYS));
  const hasCustomRange = opts.startMs !== undefined || opts.endMs !== undefined;
  const endMs = opts.endMs ?? now;
  const startMs = opts.startMs ?? (endMs - defaultDays * 86_400_000);
  const allHistory = opts.startMs !== undefined && opts.startMs <= 0;
  const rangeLabel = allHistory ? '全部历史' : hasCustomRange ? `${new Date(startMs).toLocaleDateString('zh-CN')}–${new Date(endMs).toLocaleDateString('zh-CN')}` : `最近 ${defaultDays} 天`;
  const days = Math.max(1, Math.ceil((endMs - Math.max(0, startMs)) / 86_400_000));
  const locations = listWechatDatabases();
  const dbDir = opts.dbDir || locations[0]?.dbDir;
  if (!dbDir || !fs.existsSync(dbDir)) {
    throw new Error('没有找到本机微信数据库。请先打开并登录电脑版微信（4.x），或者用「选择文件」导入已导出的记录。');
  }
  const accountDir = path.dirname(path.resolve(dbDir));
  const accountName = path.basename(accountDir);
  const signatures = snapshotWechatSignatures(dbDir);
  const tmp = fs.mkdtempSync(path.join(opts.tmpRoot || os.tmpdir(), 'shiyu-wechat-'));
  try {
    const keys = opts.keysPath
      ? JSON.parse(fs.readFileSync(opts.keysPath, 'utf8')) as Record<string, KeyEntry>
      : await getWechatKeys(dbDir, opts);
    const outDir = path.join(tmp, 'decrypted');
    const messageRoot = path.join(dbDir, 'message');
    const shards = fs.readdirSync(messageRoot).filter(isWechatDbaFile).sort();
    const toDecrypt = ['message_fts.db', ...shards].map((f) => path.join('message', f));
    toDecrypt.push(path.join('contact', 'contact.db'));
    await decryptSelectedFiles(dbDir, outDir, keys, toDecrypt, '微信');
    const parsed = parseWechatDatabases(outDir, accountName, hasCustomRange
      ? { startMs: opts.startMs ?? startMs, endMs, chatUsernames: opts.chatUsernames, now }
      : { days: defaultDays, chatUsernames: opts.chatUsernames, now });
    const all = parsed.chats.flatMap((chat) => chat.messages);
    const span = messageTimeSpan(all);
    if (all.length === 0) throw new Error(`${allHistory ? '全部历史' : rangeLabel}里没有读取到可显示的微信消息。可以调整时间范围或聊天对象后重试，或先用「选择文件」导入导出的记录。`);
    const selectedCount = opts.chatUsernames ? new Set(opts.chatUsernames).size : 0;
    return {
      parsed: {
        ...parsed,
        warnings: [
          `当前登录账号，读取范围：${rangeLabel}${selectedCount ? `；已选 ${selectedCount} 个聊天` : ''}。`,
          ...parsed.warnings,
        ],
      },
      days,
      dbDir,
      accountName,
      selfUsername: String(parsed.suggestedSelfId || ''),
      messageCount: all.length,
      chatCount: parsed.chats.length,
      startMs: allHistory ? 0 : startMs,
      endMs,
      signatures,
    };
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp cleanup best effort */ }
  }
}

function resolveSelfUsername(accountName: string, usernames: Iterable<string>): string {
  const names = new Set(usernames);
  const stripped = accountName.replace(/_[0-9a-f]{4}$/i, '');
  return [accountName, stripped].find((name) => names.has(name))
    || [...names].find((name) => name.startsWith(stripped) && name.length <= stripped.length + 5)
    || stripped;
}

/**
 * List chats (private contacts + groups) from the local WeChat full-text index.
 * Used by the pre-import picker; counts come from indexed text/card records.
 */
export async function listWechatChats(opts: WechatImportOptions = {}): Promise<WechatChatList> {
  const locations = listWechatDatabases();
  const dbDir = opts.dbDir || locations[0]?.dbDir;
  if (!dbDir || !fs.existsSync(dbDir)) {
    throw new Error('没有找到本机微信数据库。请先打开并登录电脑版微信（4.x）。');
  }
  const accountName = path.basename(path.dirname(path.resolve(dbDir)));
  const tmp = fs.mkdtempSync(path.join(opts.tmpRoot || os.tmpdir(), 'shiyu-wechat-list-'));
  try {
    const keys = await getWechatKeys(dbDir, opts);
    const outDir = path.join(tmp, 'decrypted');
    await decryptSelectedFiles(
      dbDir,
      outDir,
      keys,
      [path.join('message', 'message_fts.db'), path.join('contact', 'contact.db')],
      '微信',
    );
    const fts = new DatabaseSync(path.join(outDir, 'message', 'message_fts.db'), { readOnly: true });
    const stats = new Map<number, { count: number; start: number; end: number }>();
    let idToUser = new Map<number, string>();
    try {
      idToUser = new Map(fsUsers(fts));
      const tables = (fts.prepare("select name from sqlite_master where type='table' order by name").all() as { name: string }[])
        .filter((row) => /^message_fts_v4_\d+$/.test(row.name));
      for (const table of tables) {
        const rows = fts.prepare(`select session_id, count(*) as n, min(create_time) as mn, max(create_time) as mx from "${table.name}" group by session_id`).all() as any[];
        for (const row of rows) {
          const sid = Number(row.session_id);
          const entry = stats.get(sid) || { count: 0, start: Number.MAX_SAFE_INTEGER, end: 0 };
          entry.count += Number(row.n) || 0;
          entry.start = Math.min(entry.start, Number(row.mn) * 1000 || Number.MAX_SAFE_INTEGER);
          entry.end = Math.max(entry.end, Number(row.mx) * 1000 || 0);
          stats.set(sid, entry);
        }
      }
    } finally { fts.close(); }

    const contacts = new Map<string, string>();
    try {
      const contactDb = new DatabaseSync(path.join(outDir, 'contact', 'contact.db'), { readOnly: true });
      try {
        for (const row of contactDb.prepare('select username, remark, nick_name from contact').all() as any[]) {
          contacts.set(String(row.username || ''), String(row.remark || row.nick_name || '').trim());
        }
      } finally { contactDb.close(); }
    } catch { /* names fall back to usernames */ }

    const chats: WechatChatInfo[] = [];
    for (const [sid, stat] of stats) {
      const username = idToUser.get(sid);
      if (!username || ignoredUsername(username)) continue;
      const kind = username.endsWith('@chatroom') ? 'group' : 'private';
      chats.push({
        username,
        name: contacts.get(username) || username,
        kind,
        count: stat.count,
        start: Number.isFinite(stat.start) ? stat.start : 0,
        end: stat.end,
      });
    }
    chats.sort((a, b) => b.end - a.end);
    return {
      accountName,
      dbDir,
      selfUsername: resolveSelfUsername(accountName, idToUser.values()),
      chats,
    };
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

export interface WechatUpdateOptions {
  dbDir: string;
  keysPath?: string;
  accountName: string;
  chatUsernames: string[];
  cursorMs: number;
  signatures?: Record<string, string>;
  now?: number;
  python?: string;
  toolDir?: string;
  tmpRoot?: string;
}

export interface WechatUpdateResult {
  parsed: ParsedImport | null;
  signatures: Record<string, string>;
  cursorMs: number;
  messageCount: number;
}

/**
 * Incrementally read new messages for already-imported chats. Only shards whose
 * mtime/size changed since the stored snapshot are decrypted.
 */
export async function fetchWechatUpdates(opts: WechatUpdateOptions): Promise<WechatUpdateResult> {
  const now = opts.now ?? Date.now();
  const current = snapshotWechatSignatures(opts.dbDir);
  const previous = opts.signatures || {};
  const rawFiles = Object.keys(current).filter((rel) => /^message\/message_\d+\.db$/.test(rel));
  const changedShards = rawFiles.filter((rel) => previous[rel] !== current[rel]);
  if (changedShards.length === 0 || opts.chatUsernames.length === 0) {
    return { parsed: null, signatures: current, cursorMs: opts.cursorMs, messageCount: 0 };
  }
  const tmp = fs.mkdtempSync(path.join(opts.tmpRoot || os.tmpdir(), 'shiyu-wechat-sync-'));
  try {
    const keys = await getWechatKeys(opts.dbDir, { dbDir: opts.dbDir, keysPath: opts.keysPath, python: opts.python, toolDir: opts.toolDir, tmpRoot: opts.tmpRoot });
    const outDir = path.join(tmp, 'decrypted');
    const rels = [
      path.join('message', 'message_fts.db'),
      path.join('contact', 'contact.db'),
      ...changedShards.map((rel) => rel.split('/').join(path.sep)),
    ];
    await decryptSelectedFiles(opts.dbDir, outDir, keys, rels, '微信');
    const parsed = parseWechatDatabases(outDir, opts.accountName, {
      startMs: Math.max(0, opts.cursorMs - 120_000),
      endMs: now,
      chatUsernames: opts.chatUsernames,
      now,
    });
    const messages = parsed.chats.flatMap((chat) => chat.messages);
    const maxTimestamp = messages.reduce((max, message) => Math.max(max, message.timestamp), opts.cursorMs);
    return {
      parsed,
      signatures: current,
      cursorMs: Math.max(opts.cursorMs, now - 120_000, maxTimestamp),
      messageCount: messages.length,
    };
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

/**
 * Pure merge step for polled messages. Keeps workspace mutations testable without
 * touching Electron or the real WeChat databases.
 */
export function mergeWechatUpdatesIntoWorkspace(
  ws: Workspace,
  chats: ParsedChat[],
): { added: number; maxTimestamp: number; addedMessages: Message[] } {
  const chatIdByUser = new Map<string, string>();
  for (const chat of ws.chats) if (chat.sourceUsername) chatIdByUser.set(chat.sourceUsername, chat.id);
  const existingIds = new Set(ws.messages.map((message) => message.id));
  let added = 0;
  let maxTimestamp = 0;
  const addedMessages: Message[] = [];
  for (const parsedChat of chats) {
    const username = parsedChat.sourceUsername;
    if (!username) continue;
    const chatId = chatIdByUser.get(username);
    if (!chatId) continue;
    for (const message of parsedChat.messages) {
      if (!message.id || existingIds.has(message.id)) continue;
      existingIds.add(message.id);
      const row: Message = {
        id: message.id,
        chatId,
        senderId: message.senderId,
        senderName: message.senderName,
        isSelf: message.senderId === ws.selfId,
        timestamp: message.timestamp,
        type: message.type,
        text: message.text,
        ...(message.url ? { url: message.url } : {}),
        ...(message.durationSec ? { durationSec: message.durationSec } : {}),
      };
      ws.messages.push(row);
      addedMessages.push(row);
      added += 1;
      maxTimestamp = Math.max(maxTimestamp, message.timestamp);
    }
  }
  if (added > 0) {
    ws.messages.sort((a, b) => a.timestamp - b.timestamp);
    ws.updatedAt = Date.now();
  }
  return { added, maxTimestamp, addedMessages };
}
