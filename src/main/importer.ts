import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import iconv from 'iconv-lite';
import { parse as parseHtml } from 'node-html-parser';
import type {
  Chat,
  ChatKind,
  ImportPreview,
  Message,
  MessageType,
  Platform,
  Workspace,
} from '../shared/types';
import { pad2 } from '../shared/periods';
import type { Workspace as WS } from '../shared/types';
import { safeFileName, TYPE_LABELS } from './archive';

export interface ParsedMessage {
  id?: string;
  senderId: string;
  senderName: string;
  timestamp: number;
  type: MessageType;
  text: string;
  isSelf?: boolean;
  mediaName?: string;
  mediaRef?: string;
  durationSec?: number;
  url?: string;
  localPath?: string;
  archivePath?: string;
}

export interface ParsedChat {
  name: string;
  /** Original WeChat account/group id when this chat came from the local database. */
  sourceUsername?: string;
  kind: ChatKind;
  platform: Platform;
  category?: 'work' | 'personal';
  messages: ParsedMessage[];
}

export interface ParsedImport {
  fileName: string;
  formatLabel: string;
  platform: Platform;
  chats: ParsedChat[];
  warnings: string[];
  isShiyuArchive: boolean;
  sourceKind?: 'wechat-local';
  archivePath?: string;
  archiveSelfId?: string;
  archiveSelfName?: string;
  mediaCount?: number;
  suggestedSelfId?: string | null;
  suggestedSelfName?: string;
}

const MEDIA_TYPES: MessageType[] = ['image', 'voice', 'video', 'file', 'sticker'];

function hash(input: string, len = 12): string {
  return crypto.createHash('sha1').update(input).digest('hex').slice(0, len);
}

function decodeText(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8');
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return iconv.decode(buf.subarray(2), 'utf16-le');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return iconv.decode(buf.subarray(2), 'utf16-be');
  const utf = buf.toString('utf8');
  const bad = (utf.match(/\uFFFD/g) || []).length;
  if (bad > 3 || bad / Math.max(1, utf.length) > 0.002) {
    try {
      const gb = iconv.decode(buf, 'gb18030');
      if ((gb.match(/\uFFFD/g) || []).length < bad) return gb;
    } catch {
      // fall back to utf8
    }
  }
  return utf;
}

export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.replace(/\r$/, ''));
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell.replace(/\r$/, ''));
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }
  return rows;
}

export function parseTimestamp(value: unknown, fallback?: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string') {
    const s = value.trim();
    if (/^\d{10,13}$/.test(s)) {
      const n = Number(s);
      return n < 1e12 ? n * 1000 : n;
    }
    const m = s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0)).getTime();
    const parsed = Date.parse(s);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback ?? Date.now();
}

function typeFromLabel(raw: string): MessageType {
  const s = raw.trim().toLowerCase();
  if (/^(text|文字|文本|消息|0)$/.test(s)) return 'text';
  if (/^(image|图片|照片|1)$/.test(s)) return 'image';
  if (/^(voice|audio|语音|2)$/.test(s)) return 'voice';
  if (/^(video|视频|短视频|3)$/.test(s)) return 'video';
  if (/^(file|文件|附件|4)$/.test(s)) return 'file';
  if (/^(sticker|emoji|表情|动画表情|5)$/.test(s)) return 'sticker';
  if (/^(link|链接|卡片|7)$/.test(s)) return 'link';
  if (/^(location|位置|定位|8)$/.test(s)) return 'location';
  if (/^(system|系统|系统消息|80|81)$/.test(s)) return 'system';
  if (/^(other|其他|未知|99)$/.test(s)) return 'other';
  return 'text';
}

function chatlabType(type: unknown): MessageType {
  if (typeof type === 'string') return typeFromLabel(type);
  const n = Number(type);
  if (n === 0) return 'text';
  if (n === 1) return 'image';
  if (n === 2) return 'voice';
  if (n === 3) return 'video';
  if (n === 4) return 'file';
  if (n === 5) return 'sticker';
  if (n === 7) return 'link';
  if (n === 8) return 'location';
  if (n >= 80 && n <= 99) return 'system';
  return 'other';
}

function detectMediaPlaceholder(text: string): { type: MessageType; name?: string } | null {
  const t = text.trim();
  if (/^\[(图片|image|image:|图片消息)\]/i.test(t)) return { type: 'image' };
  if (/^\[(语音|voice|audio)\]/i.test(t)) return { type: 'voice' };
  if (/^\[(视频|video)\]/i.test(t)) return { type: 'video' };
  if (/^\[(动画表情|表情|sticker|emoji)\]/i.test(t)) return { type: 'sticker' };
  if (/^\[(位置|location)\]/i.test(t)) return { type: 'location' };
  if (/^\[(链接|link|链接消息)\]/i.test(t)) return { type: 'link' };
  const file = t.match(/^\[(?:文件|file|附件)[:：]?\s*(.*?)\]$/i);
  if (file) return { type: 'file', name: file[1] || undefined };
  const imgName = t.match(/^\[(?:图片|image)[:：]\s*(.*?)\]$/i);
  if (imgName) return { type: 'image', name: imgName[1] || undefined };
  return null;
}

function extractUrl(text: string): string | undefined {
  const m = text.match(/https?:\/\/[^\s<>"']+/);
  return m ? m[0].replace(/[),.;，。；]+$/, '') : undefined;
}

function sendersOf(chats: ParsedChat[]): { id: string; name: string; count: number }[] {
  const map = new Map<string, { id: string; name: string; count: number }>();
  for (const chat of chats) {
    for (const m of chat.messages) {
      const key = `${m.senderId}`;
      const old = map.get(key);
      if (old) old.count += 1;
      else map.set(key, { id: m.senderId, name: m.senderName, count: 1 });
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

function chooseSuggestedSelf(senders: { id: string; name: string; count: number }[], selfName: string): string | null {
  return senders.find((s) => ['我', 'me', 'self', '自己'].includes(s.name.toLowerCase()))?.id
    || senders.find((s) => s.name === selfName)?.id
    || null;
}

function makeParsedPreview(
  parsed: Omit<ParsedImport, 'mediaCount'>,
  workspace: Workspace,
): { parsed: ParsedImport; preview: ImportPreview } {
  const allMsgs = parsed.chats.flatMap((c) => c.messages).sort((a, b) => a.timestamp - b.timestamp);
  const senders = sendersOf(parsed.chats);
  const counts: Record<string, number> = {};
  for (const m of allMsgs) counts[m.type] = (counts[m.type] || 0) + 1;
  const mediaCount = allMsgs.filter((m) => MEDIA_TYPES.includes(m.type)).length;
  const suggested = parsed.suggestedSelfId
    ?? (parsed.isShiyuArchive ? parsed.archiveSelfId ?? null : chooseSuggestedSelf(senders, workspace.selfName));
  const withCounts: ParsedImport = { ...parsed, mediaCount, suggestedSelfId: suggested };
  const suggestedSelfName = parsed.suggestedSelfName || senders.find((sender) => sender.id === suggested)?.name;
  const firstChat = parsed.chats[0];
  const preview: ImportPreview = {
    token: '',
    fileName: parsed.fileName,
    formatLabel: parsed.formatLabel,
    platform: parsed.platform,
    chatName: parsed.chats.length === 1
      ? firstChat?.name || parsed.fileName
      : `${parsed.chats.length} 个聊天（${parsed.chats.slice(0, 2).map((c) => c.name).join('、')}${parsed.chats.length > 2 ? '…' : ''}）`,
    chatKind: parsed.chats.length === 1 ? firstChat.kind : 'group',
    chatCount: parsed.chats.length,
    messageCount: allMsgs.length,
    senders: senders.slice(0, 60),
    suggestedSelfId: suggested,
    ...(suggestedSelfName ? { suggestedSelfName } : {}),
    start: allMsgs[0]?.timestamp ?? 0,
    end: allMsgs[allMsgs.length - 1]?.timestamp ?? 0,
    typeCounts: counts,
    sample: allMsgs.slice(0, 8).map((m) => ({ senderName: m.senderName, timestamp: m.timestamp, type: m.type, text: m.text })),
    warnings: parsed.warnings,
    mediaCount,
    isShiyuArchive: parsed.isShiyuArchive,
    replaceableChatCount: workspace.chats.length,
  };
  return { parsed: withCounts, preview };
}

// ------------------------- ChatLab -------------------------
function fromChatLab(obj: any, fileName: string): ParsedImport | null {
  if (!obj || typeof obj !== 'object' || !obj.chatlab || !obj.meta || !Array.isArray(obj.messages)) return null;
  const members = Array.isArray(obj.members) ? obj.members : [];
  const memberMap = new Map<string, any>();
  for (const m of members) if (m && m.platformId !== undefined) memberMap.set(String(m.platformId), m);
  const meta = obj.meta;
  const platform: Platform = /qq/i.test(String(meta.platform)) ? 'qq' : /wechat|weixin|微信/i.test(String(meta.platform)) ? 'wechat' : 'other';
  const kind: ChatKind = /group/i.test(String(meta.type)) ? 'group' : 'private';
  const chatName = String(meta.name || path.basename(fileName, path.extname(fileName)));
  const messages: ParsedMessage[] = [];
  let suggestedSelfId: string | null = null;
  for (const msg of obj.messages) {
    if (!msg || typeof msg !== 'object') continue;
    const member = memberMap.get(String(msg.sender));
    let senderName = msg.groupNickname || msg.accountName || member?.groupNickname || member?.accountName || String(msg.sender ?? '未知');
    let isSelf = msg.isSelf === true || msg.self === true || msg.role === 'self';
    if (isSelf && msg.sender !== undefined) suggestedSelfId = String(msg.sender);
    if (!isSelf) {
      const role = member?.role || msg.role;
      if (role === 'self' || role === 'me') isSelf = true;
    }
    if (!isSelf && member?.accountName && ['我', 'Me', 'me'].includes(member.accountName)) isSelf = true;
    if (isSelf) suggestedSelfId = String(msg.sender);
    const type = chatlabType(msg.type);
    let text = msg.content === null || msg.content === undefined ? '' : String(msg.content);
    let mediaName: string | undefined;
    if (type === 'image') {
      const mm = text.match(/\[(?:Image|图片|image)[:：]?\s*(.*?)\]/i);
      if (mm && mm[1]) mediaName = mm[1];
    }
    if (!text) text = `[${type}]`;
    const ts = parseTimestamp(msg.timestamp);
    messages.push({
      id: msg.id ? `cl_${String(msg.id)}` : undefined,
      senderId: msg.sender !== undefined ? String(msg.sender) : `cl_${hash(senderName, 8)}`,
      senderName,
      timestamp: ts,
      type,
      text,
      isSelf,
      mediaName,
      ...(type === 'link' ? { url: msg.url || extractUrl(text) } : {}),
    });
  }
  return {
    fileName,
    formatLabel: `ChatLab ${obj.chatlab.version || ''} JSON`.trim(),
    platform,
    chats: [{ name: chatName, kind, platform, messages }],
    warnings: obj.chatlab.version && !String(obj.chatlab.version).startsWith('0.0.') ? ['检测到较新的 ChatLab 版本，已按 v0.0.2 字段做兼容读取。'] : [],
    isShiyuArchive: false,
    suggestedSelfId,
  };
}

// ------------------------- QQChatExporter -------------------------
function qceType(msg: any): MessageType {
  if (msg.system || msg.recalled) return 'system';
  const rawType = String(msg.type || msg.messageType || '').toLowerCase();
  const content = msg.content || {};
  const resources: any[] = Array.isArray(content.resources) ? content.resources : [];
  const elements: any[] = Array.isArray(content.elements) ? content.elements : [];
  const resourceType = String(resources[0]?.type || '').toLowerCase();
  if (resourceType === 'image') return 'image';
  if (resourceType === 'video') return 'video';
  if (resourceType === 'audio') return 'voice';
  if (resourceType === 'file') return 'file';
  const elementTypes = elements.map((e) => String(e?.type || '').toLowerCase());
  if (elementTypes.some((t) => ['image', 'pic'].includes(t))) return 'image';
  if (elementTypes.some((t) => ['video'].includes(t))) return 'video';
  if (elementTypes.some((t) => ['audio', 'voice', 'ptt'].includes(t))) return 'voice';
  if (elementTypes.some((t) => ['file'].includes(t))) return 'file';
  if (elementTypes.some((t) => ['market_face', 'face', 'sticker', 'mface'].includes(t))) return 'sticker';
  if (elementTypes.some((t) => ['location'].includes(t))) return 'location';
  if (elementTypes.some((t) => ['json', 'link', 'ark', 'card'].includes(t))) return 'link';
  if (/type_(\d+)/.test(rawType)) {
    const n = Number(rawType.match(/type_(\d+)/)![1]);
    if (n === 1 || n === 0) return 'text';
    if (n === 2) return 'image';
    if (n === 3) return 'file';
    if (n === 4) return 'voice';
    if (n === 5) return 'video';
    if (n === 6) return 'sticker';
    if (n === 7) return 'location';
    if (n === 8) return 'link';
    if (n === 9) return 'file';
  }
  return 'text';
}

function fromQce(obj: any, fileName: string): ParsedImport | null {
  if (!obj || typeof obj !== 'object' || !obj.chatInfo || !Array.isArray(obj.messages) || !obj.metadata) return null;
  const info = obj.chatInfo || {};
  const kind: ChatKind = /group|discuss/i.test(String(info.type || info.chatType || '')) ? 'group' : 'private';
  const chatName = String(info.name || info.title || path.basename(fileName, path.extname(fileName)));
  const selfId = info.selfUid !== undefined ? String(info.selfUid) : info.selfUin !== undefined ? String(info.selfUin) : undefined;
  const selfName = info.selfName ? String(info.selfName) : undefined;
  const messages: ParsedMessage[] = [];
  for (const raw of obj.messages) {
    if (!raw || typeof raw !== 'object') continue;
    const sender = raw.sender || {};
    const senderId = String(sender.uid ?? sender.uin ?? sender.id ?? 'unknown');
    const senderName = String(sender.groupCard || sender.remark || sender.name || sender.nickname || senderId);
    const ts = parseTimestamp(raw.timestamp ?? raw.time);
    const content = raw.content || {};
    let type = qceType(raw);
    if (raw.recalled) type = 'system';
    const resources: any[] = Array.isArray(content.resources) ? content.resources : [];
    const elements: any[] = Array.isArray(content.elements) ? content.elements : [];
    let text = typeof content.text === 'string' ? content.text : '';
    if (!text) {
      const texts = elements.map((e) => e?.data?.text || e?.data?.content || (typeof e?.data === 'string' ? e.data : '')).filter((x) => typeof x === 'string' && x.trim());
      text = texts.join(' ');
    }
    const res = resources[0];
    let mediaName: string | undefined;
    let localPath: string | undefined;
    let url: string | undefined;
    if (res && typeof res === 'object') {
      mediaName = res.filename ? String(res.filename) : undefined;
      if (res.localPath && fs.existsSync(String(res.localPath))) localPath = String(res.localPath);
      if (typeof res.url === 'string') url = res.url;
    }
    if (type === 'link') {
      url = url || extractUrl(text) || (elements.find((e) => e?.data?.url)?.data?.url as string | undefined);
    }
    if (!text) {
      text = raw.recalled ? '[已撤回]' : res?.filename ? `[${type}] ${res.filename}` : type === 'text' ? '' : `[${type}]`;
    }
    if (!text && type === 'text') continue;
    const isSelf = !!selfId && senderId === selfId;
    messages.push({
      id: raw.id ? `qce_${String(raw.id)}` : undefined,
      senderId,
      senderName,
      timestamp: ts,
      type,
      text,
      isSelf,
      mediaName,
      localPath,
      ...(url ? { url } : {}),
    });
  }
  return {
    fileName,
    formatLabel: `QQ Chat Exporter ${obj.metadata?.version ? `v${obj.metadata.version}` : ''} JSON`.trim(),
    platform: 'qq',
    chats: [{ name: chatName, kind, platform: 'qq', messages }],
    warnings: messages.length === 0 ? ['没有从导出文件中读到消息，可能消息为空或被过滤。'] : [],
    isShiyuArchive: false,
    suggestedSelfId: selfId || null,
    archiveSelfId: selfId,
    archiveSelfName: selfName,
  };
}

// ------------------------- Generic JSON -------------------------
function fromGenericObject(obj: any, fileName: string): ParsedImport | null {
  if (!obj || typeof obj !== 'object') return null;
  const messages = Array.isArray(obj) ? obj : Array.isArray(obj.messages) ? obj.messages : null;
  if (!messages) return null;
  const baseName = path.basename(fileName, path.extname(fileName));
  const meta = !Array.isArray(obj) ? obj.meta || obj.chat || obj.chatInfo || {} : {};
  const platform: Platform = /qq/i.test(String(meta.platform || '')) ? 'qq' : /wechat|weixin|微信/i.test(String(meta.platform || '')) ? 'wechat' : /qq/i.test(fileName) ? 'qq' : /微信|wechat/i.test(fileName) ? 'wechat' : 'other';
  const chatName = String(meta.name || meta.title || baseName);
  const kind: ChatKind = /group/i.test(String(meta.type || meta.kind || '')) ? 'group' : 'private';
  const selfHints = new Set<string>();
  if (obj.selfId) selfHints.add(String(obj.selfId));
  if (obj.selfName) selfHints.add(String(obj.selfName));
  const out: ParsedMessage[] = [];
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    const s = m.sender;
    const senderId = String(
      (typeof s === 'object' && s ? s.id ?? s.uid ?? s.uin ?? s.name : s)
      ?? m.senderId ?? m.from ?? m.author ?? m.username ?? 'unknown',
    );
    const senderName = String(
      (typeof s === 'object' && s ? s.name ?? s.nickname ?? s.groupCard ?? s.displayName : s)
      ?? m.senderName ?? m.fromName ?? m.authorName ?? m.name ?? senderId,
    );
    const ts = parseTimestamp(m.timestamp ?? m.time ?? m.date ?? m.createdAt ?? m.datetime);
    const rawType = m.type ?? m.msgType ?? m.messageType ?? '';
    const content = m.content ?? m.text ?? m.message ?? m.body ?? '';
    const textValue = typeof content === 'string' ? content : JSON.stringify(content);
    let type: MessageType = typeof rawType === 'number' || /^\d+$/.test(String(rawType)) ? chatlabType(rawType) : typeFromLabel(String(rawType || 'text'));
    let text = textValue;
    if (type === 'text') {
      const ph = detectMediaPlaceholder(textValue);
      if (ph) type = ph.type;
    }
    if (!text) text = `[${type}]`;
    const isSelf = m.isSelf === true || m.self === true || m.fromSelf === true;
    if (isSelf) selfHints.add(senderId);
    out.push({
      id: m.id !== undefined ? `gen_${String(m.id)}` : undefined,
      senderId,
      senderName,
      timestamp: ts,
      type,
      text,
      isSelf,
      ...(m.url ? { url: String(m.url) } : type === 'link' ? { url: extractUrl(text) } : {}),
    });
  }
  return {
    fileName,
    formatLabel: '通用 JSON 聊天记录',
    platform,
    chats: [{ name: chatName, kind, platform, messages: out }],
    warnings: ['已按通用 JSON 字段解析（sender / timestamp / text / type）。如来源为特定工具，请优先使用 ChatLab 或 QQ Chat Exporter 导出。'],
    isShiyuArchive: false,
    suggestedSelfId: [...selfHints][0] || null,
  };
}

function parseChatLabJsonl(text: string, fileName: string): ParsedImport | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  let header: any = null;
  let members: any[] = [];
  let messages: any[] = [];
  try {
    for (const line of lines) {
      if (line.startsWith('#')) continue;
      const obj = JSON.parse(line);
      if (obj._type === 'header') header = obj;
      else if (obj._type === 'member') members.push(obj);
      else if (obj._type === 'message') messages.push(obj);
    }
  } catch {
    return null;
  }
  if (!header) return null;
  return fromChatLab({ ...header, members, messages }, fileName);
}

// ------------------------- TXT / HTML / CSV -------------------------
function looksLikeDatePrefix(line: string): boolean {
  return /^\[?\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?(?:[ T]+\d{1,2}:\d{2}(?::\d{2})?)?/.test(line);
}

function parseTxtMessages(content: string, chatName: string, platform: Platform, fileName: string): ParsedImport {
  const lines = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const dt = '(20\\d{2})[\\-/.年](\\d{1,2})[\\-/.月](\\d{1,2})日?[ T]+(\\d{1,2}):(\\d{2})(?::(\\d{2}))?';
  const reTimeSenderRest = new RegExp(`^\\[?${dt}\\]?(?:\\s+|\\s*[-–—|]\\s*)(.{1,60}?)\\s*[：:]\\s*(.*)$`);
  const reTimeSender = new RegExp(`^\\[?${dt}\\]?\\s+(.{1,60}?)(?:\\s*[\\(（]([^\\)）]+)[\\)）])?\\s*$`);
  const reSenderTimeRest = new RegExp(`^(.{1,50}?)(?:\\s*[\\(（]([^\\)）]+)[\\)）])?\\s+\\[?${dt}\\]?(?:\\s*[：:]\\s*(.*))?$`);
  const reTimeOnly = new RegExp(`^\\[?${dt}\\]?\\s*$`);
  const warnings: string[] = [];
  const messages: ParsedMessage[] = [];
  let current: ParsedMessage | null = null;
  let skipped = 0;

  const buildTs = (y: string, mo: string, d: string, h: string, mi: string, s?: string) =>
    new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s || 0)).getTime();

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim()) {
      if (current && current.text) current.text += '\n';
      continue;
    }
    let matched = false;
    let m = line.match(reTimeSenderRest);
    if (m) {
      const senderPart = m[7].trim();
      let senderName = senderPart;
      let senderId = '';
      const sm = senderPart.match(/^(.*?)\s*[\\(（]([^\\)）]+)[\\)）]$/);
      if (sm) {
        senderName = sm[1].trim();
        senderId = sm[2].trim();
      }
      const ts = buildTs(m[1], m[2], m[3], m[4], m[5], m[6]);
      const text = m[8];
      const ph = detectMediaPlaceholder(text);
      const msg: ParsedMessage = {
        senderId: senderId || `txt_${hash(senderName, 8)}`,
        senderName: senderName || '未知',
        timestamp: ts,
        type: ph?.type || 'text',
        text: text || `[${ph?.type || 'text'}]`,
        mediaName: ph?.name,
      };
      messages.push(msg);
      current = msg;
      matched = true;
    }
    if (!matched) {
      m = line.match(reTimeSender);
      if (m && !/[：:]/.test(m[7])) {
        const senderPart = m[7].trim();
        let senderName = senderPart;
        let senderId = m[8] || '';
        const sm = senderPart.match(/^(.*?)\s*[\\(（]([^\\)）]+)[\\)）]$/);
        if (sm) {
          senderName = sm[1].trim();
          senderId = sm[2].trim();
        }
        const ts = buildTs(m[1], m[2], m[3], m[4], m[5], m[6]);
        const msg: ParsedMessage = {
          senderId: senderId || `txt_${hash(senderName, 8)}`,
          senderName: senderName || '未知',
          timestamp: ts,
          type: 'text',
          text: '',
        };
        messages.push(msg);
        current = msg;
        matched = true;
      }
    }
    if (!matched) {
      m = line.match(reSenderTimeRest);
      if (m && !/^\d{4}[-/.]/.test(line) && !reTimeOnly.test(line)) {
        const senderName = m[1].trim();
        const senderId = m[2] || '';
        const ts = buildTs(m[3], m[4], m[5], m[6], m[7], m[8]);
        const rest = m[9];
        const msg: ParsedMessage = {
          senderId: senderId || `txt_${hash(senderName, 8)}`,
          senderName,
          timestamp: ts,
          type: 'text',
          text: rest || '',
        };
        if (rest) {
          const ph = detectMediaPlaceholder(rest);
          if (ph) {
            msg.type = ph.type;
            msg.mediaName = ph.name;
            msg.text = rest;
          }
        }
        messages.push(msg);
        current = msg;
        matched = true;
      }
    }
    if (!matched) {
      if (current) {
        current.text += (current.text ? '\n' : '') + line;
      } else if (line.trim()) {
        skipped += 1;
      }
    }
  }
  const filtered: ParsedMessage[] = [];
  for (const msg of messages) {
    let text = msg.text.trim();
    if (!text) continue;
    if (msg.type === 'text') {
      const ph = detectMediaPlaceholder(text);
      if (ph) {
        msg.type = ph.type;
        msg.mediaName = ph.name || msg.mediaName;
      }
    }
    if (msg.type === 'link') msg.url = extractUrl(text);
    filtered.push(msg);
  }
  if (filtered.length === 0) {
    warnings.push('没有识别到带「时间 + 发送者」的消息头。支持常见格式：YYYY-MM-DD HH:mm:ss 发送者：内容 / 发送者 YYYY-MM-DD HH:mm:ss（内容另起一行）/ [YYYY-MM-DD HH:mm:ss] 发送者：内容。');
  }
  if (skipped > 0) warnings.push(`有 ${skipped} 行内容出现在第一条可识别消息之前，已忽略。`);
  const times = filtered.map((m) => m.timestamp);
  if (times.length) {
    const earliest = Math.min(...times);
    const latest = Math.max(...times);
    if (earliest < new Date(2000, 0, 1).getTime() || latest > Date.now() + 2 * 86400000) {
      warnings.push('部分消息时间不在合理范围内，请检查导出文件的时间格式或系统时区。');
    }
  }
  return {
    fileName,
    formatLabel: fileName.toLowerCase().endsWith('.html') || fileName.toLowerCase().endsWith('.htm') ? 'HTML 文本聊天记录' : 'TXT 聊天记录',
    platform,
    chats: [{ name: chatName, kind: 'private', platform, messages: filtered }],
    warnings,
    isShiyuArchive: false,
  };
}

function platformFromName(name: string, fallback: Platform = 'other'): Platform {
  if (/qq/i.test(name)) return 'qq';
  if (/微信|wechat|weixin/i.test(name)) return 'wechat';
  return fallback;
}

function chatNameFromFile(fileName: string): string {
  return path.basename(fileName, path.extname(fileName))
    .replace(/[_-]?(聊天记录|消息记录|聊天|导出|export|chat|history|backup)$/i, '')
    .replace(/^[_-]+|[_-]+$/g, '')
    .trim() || '导入的聊天';
}

function fromCsv(content: string, fileName: string): ParsedImport {
  const rows = parseCsv(content);
  if (rows.length < 2) return { fileName, formatLabel: 'CSV 聊天记录', platform: platformFromName(fileName), chats: [], warnings: ['CSV 为空或没有数据行。'], isShiyuArchive: false };
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const findIndex = (aliases: RegExp[]): number => header.findIndex((h) => aliases.some((re) => re.test(h)));
  const iTime = findIndex([/^(时间|日期|发送时间|time|timestamp|datetime|date)$/]);
  const iSender = findIndex([/^(发送者|发送人|昵称|联系人|sender|from|name|author|accountname|account_name)$/]);
  const iContent = findIndex([/^(内容|消息|正文|文本|content|text|message|body)$/]);
  const iType = findIndex([/^(类型|消息类型|type|msgtype|msg_type)$/]);
  const iChat = findIndex([/^(会话|聊天|群聊|聊天对象|chat|chatname|conversation)$/]);
  const iPlatform = findIndex([/^(平台|platform)$/]);
  const iSelf = findIndex([/^(是否本人|本人|isself|is_self|self)$/]);
  const iUrl = findIndex([/^(链接|url|link)$/]);
  const iMedia = findIndex([/^(原文件名|文件名|附件|mediaName|filename|file)$/]);
  const warnings: string[] = [];
  if (iTime < 0 || iSender < 0 || iContent < 0) {
    warnings.push('CSV 表头需要至少包含时间、发送者、内容三列（支持中文或英文列名）。');
    return { fileName, formatLabel: 'CSV 聊天记录', platform: platformFromName(fileName), chats: [], warnings, isShiyuArchive: false };
  }
  const baseName = chatNameFromFile(fileName);
  const grouped = new Map<string, ParsedChat>();
  let prevTs = 0;
  for (const row of rows.slice(1)) {
    if (!row || row.length === 0) continue;
    const rawTime = row[iTime] || '';
    let ts = parseTimestamp(rawTime, 0);
    if (!ts) ts = prevTs + 1000;
    prevTs = ts;
    const senderName = (row[iSender] || '未知').trim();
    const rawType = iType >= 0 ? row[iType] || '' : '';
    let type: MessageType = rawType ? typeFromLabel(rawType) : 'text';
    let text = row[iContent] || '';
    if (!rawType) {
      const ph = detectMediaPlaceholder(text);
      if (ph) type = ph.type;
    }
    if (!text) text = `[${type}]`;
    const chatName = iChat >= 0 && row[iChat] ? row[iChat].trim() : baseName;
    const platform = iPlatform >= 0 && row[iPlatform] ? platformFromName(row[iPlatform], 'other') : platformFromName(fileName);
    let chat = grouped.get(chatName);
    if (!chat) {
      chat = { name: chatName, kind: 'private', platform, messages: [] };
      grouped.set(chatName, chat);
    }
    chat.messages.push({
      senderId: `csv_${hash(senderName, 8)}`,
      senderName,
      timestamp: ts,
      type,
      text,
      isSelf: iSelf >= 0 ? /^(是|true|1|yes|y|本人)$/i.test(String(row[iSelf] || '').trim()) : undefined,
      mediaName: iMedia >= 0 && row[iMedia] ? row[iMedia] : undefined,
      ...(iUrl >= 0 && row[iUrl] ? { url: row[iUrl] } : type === 'link' ? { url: extractUrl(text) } : {}),
    });
  }
  return {
    fileName,
    formatLabel: 'CSV 聊天记录',
    platform: [...grouped.values()][0]?.platform || platformFromName(fileName),
    chats: [...grouped.values()],
    warnings,
    isShiyuArchive: false,
  };
}

function fromHtml(content: string, fileName: string): ParsedImport {
  const root = parseHtml(content);
  root.querySelectorAll('script,style,noscript,svg').forEach((el) => el.remove());
  const title = root.querySelector('title')?.textContent?.trim();
  const chatName = title && title.length <= 60 ? title.replace(/[_-]?(聊天记录|消息记录).*$/, '').trim() || chatNameFromFile(fileName) : chatNameFromFile(fileName);
  const text = root.textContent.replace(/\u00a0/g, ' ').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  const platform = platformFromName(`${fileName} ${title || ''} ${content.slice(0, 8000)}`);
  const res = parseTxtMessages(text, chatName, platform, fileName);
  res.formatLabel = 'HTML 文本聊天记录';
  return res;
}

// ------------------------- ShiYu archive ZIP -------------------------
function fromShiyuArchive(filePath: string, fileName: string): ParsedImport | null {
  let zip: AdmZip;
  try {
    zip = new AdmZip(filePath);
  } catch {
    return null;
  }
  const entry = zip.getEntry('索引/消息明细.csv');
  if (!entry) return null;
  const rows = parseCsv(entry.getData().toString('utf8'));
  if (rows.length < 2) return { fileName, formatLabel: '拾语归档 ZIP', platform: 'other', chats: [], warnings: ['归档中的消息明细为空。'], isShiyuArchive: true, archivePath: filePath };
  const header = rows[0].map((h) => h.trim());
  const idx = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const iTime = idx('时间');
  const iPlatform = idx('平台');
  const iChat = idx('会话');
  const iKind = idx('会话类型');
  const iSender = idx('发送者');
  const iSelf = idx('是否本人');
  const iType = idx('消息类型');
  const iContent = idx('内容');
  const iMedia = idx('原文件名');
  const iExport = idx('归档文件');
  const iId = idx('消息ID');
  const iUrl = idx('链接');
  const warnings: string[] = [];
  if (iTime < 0 || iChat < 0 || iSender < 0) {
    return { fileName, formatLabel: '拾语归档 ZIP', platform: 'other', chats: [], warnings: ['归档索引结构不完整（缺少时间/会话/发送者列）。'], isShiyuArchive: true, archivePath: filePath };
  }
  const chatMap = new Map<string, ParsedChat>();
  let selfId: string | undefined;
  let selfName: string | undefined;
  for (const row of rows.slice(1)) {
    if (!row.some((c) => c.trim())) continue;
    const chatName = row[iChat] || '未命名会话';
    const platform: Platform = /qq/i.test(row[iPlatform] || '') ? 'qq' : /微信|wechat/i.test(row[iPlatform] || '') ? 'wechat' : 'other';
    const kind: ChatKind = /群聊|group/i.test(row[iKind] || '') ? 'group' : 'private';
    const key = `${platform}|${kind}|${chatName}`;
    let chat = chatMap.get(key);
    if (!chat) {
      chat = { name: chatName, kind, platform, messages: [] };
      chatMap.set(key, chat);
    }
    const senderName = row[iSender] || '未知';
    const isSelf = /^(是|true|1|yes)$/i.test(row[iSelf] || '');
    const senderId = `arc_${hash(`${chatName}|${senderName}`, 10)}`;
    if (isSelf) {
      selfId = selfId || senderId;
      selfName = selfName || senderName;
    }
    const exportedPath = iExport >= 0 ? (row[iExport] || '').trim() : '';
    let localPath: string | undefined;
    let archivePath: string | undefined;
    if (exportedPath) {
      if (zip.getEntry(exportedPath)) archivePath = exportedPath;
      else warnings.push(`归档中缺少媒体文件：${exportedPath}`);
    }
    const type = typeFromLabel(iType >= 0 ? row[iType] || '' : '文字');
    chat.messages.push({
      id: iId >= 0 && row[iId] ? row[iId] : undefined,
      senderId,
      senderName,
      timestamp: parseTimestamp(row[iTime]),
      type,
      text: row[iContent] || (type === 'link' ? row[iUrl] || '' : `[${type}]`),
      isSelf,
      mediaName: iMedia >= 0 && row[iMedia] ? row[iMedia] : undefined,
      archivePath,
      localPath,
      ...(type === 'link' && iUrl >= 0 && row[iUrl] ? { url: row[iUrl] } : {}),
    });
  }
  return {
    fileName,
    formatLabel: '拾语归档 ZIP',
    platform: [...chatMap.values()][0]?.platform || 'other',
    chats: [...chatMap.values()],
    warnings: [...new Set(warnings)].slice(0, 10),
    isShiyuArchive: true,
    archivePath: filePath,
    archiveSelfId: selfId,
    archiveSelfName: selfName,
    suggestedSelfId: selfId ?? null,
  };
}

export function parseImportFile(filePath: string, workspace: Workspace): { parsed: ParsedImport; preview: ImportPreview } {
  const fileName = path.basename(filePath);
  const ext = path.extname(fileName).toLowerCase();
  if (!fs.existsSync(filePath)) throw new Error('找不到所选文件。');
  const stat = fs.statSync(filePath);
  if (stat.size > 300 * 1024 * 1024) throw new Error('文件超过 300 MB，建议先拆分会话或分块导出后再导入。');
  let parsed: ParsedImport | null = null;
  if (ext === '.zip') {
    parsed = fromShiyuArchive(filePath, fileName);
    if (!parsed) throw new Error('这个 ZIP 不是拾语归档。目前 ZIP 仅支持拾语导出的归档包；其他工具请导出 JSON / TXT / CSV / HTML。');
  } else if (ext === '.json') {
    const text = decodeText(fs.readFileSync(filePath));
    if (text.length > 280_000_000) throw new Error('JSON 文件过大，建议拆分会话后导入。');
    let obj: any;
    try {
      obj = JSON.parse(text);
    } catch {
      // Try JSONL (ChatLab) if the file is actually line-delimited.
      parsed = parseChatLabJsonl(text, fileName);
      if (!parsed) throw new Error('JSON 解析失败：文件不是有效的 JSON / JSONL。');
    }
    if (!parsed) {
      parsed = fromChatLab(obj, fileName) || fromQce(obj, fileName) || fromGenericObject(obj, fileName);
    }
    if (!parsed) {
      if (obj && obj.kind === 'shiyu-workspace-backup') {
        throw new Error('这是拾语「工作区备份」文件，请在「设置 → 数据与备份」中恢复，而不是聊天导入。');
      }
      throw new Error('无法识别这个 JSON 的结构。支持 ChatLab、QQ Chat Exporter 及通用 {messages:[{sender,timestamp,text}]} 数组。');
    }
  } else if (ext === '.jsonl' || ext === '.ndjson') {
    const text = decodeText(fs.readFileSync(filePath));
    parsed = parseChatLabJsonl(text, fileName) || fromGenericObject(text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l)), fileName);
    if (!parsed) throw new Error('JSONL 解析失败：目前支持 ChatLab JSONL 或每行一个消息对象的通用格式。');
  } else if (ext === '.txt' || ext === '.log' || ext === '.md') {
    const text = decodeText(fs.readFileSync(filePath));
    const platform = platformFromName(fileName, platformFromName(text.slice(0, 3000), 'other'));
    parsed = parseTxtMessages(text, chatNameFromFile(fileName), platform, fileName);
  } else if (ext === '.csv' || ext === '.tsv') {
    const text = decodeText(fs.readFileSync(filePath));
    parsed = fromCsv(text, fileName);
  } else if (ext === '.html' || ext === '.htm') {
    const text = decodeText(fs.readFileSync(filePath));
    parsed = fromHtml(text, fileName);
  } else {
    throw new Error('暂不支持这个文件类型。支持 .zip（拾语归档）、.json / .jsonl、.txt、.csv、.html。');
  }
  const chats = parsed.chats.filter((c) => c.messages.length > 0);
  parsed.chats = chats;
  if (chats.length === 0 && parsed.warnings.length === 0) parsed.warnings.push('未解析到任何消息，请检查文件格式。');
  parsed.chats.forEach((c) => c.messages.sort((a, b) => a.timestamp - b.timestamp));
  return makeParsedPreview(parsed, workspace);
}

export function previewFromParsed(parsed: ParsedImport, workspace: Workspace, token: string): ImportPreview {
  const res = makeParsedPreview(parsed, workspace);
  res.preview.token = token;
  return res.preview;
}

function chooseChatId(existing: Chat[], platform: Platform, name: string, kind: ChatKind): string {
  const found = existing.find((c) => c.platform === platform && c.name === name && c.kind === kind);
  if (found) return found.id;
  return `imp_${hash(`${platform}|${kind}|${name}`, 10)}`;
}

const COLORS = ['#237867', '#C78356', '#54739F', '#A55F70', '#88705C', '#5F7D8D', '#8E7B43', '#7A8F58'];

export interface CommitImportResult {
  workspace: Workspace;
  importedMessages: number;
  skippedDuplicates: number;
  chatId: string;
  chatName: string;
}

export function commitParsedImport(
  workspace: Workspace,
  mediaDir: string,
  parsed: ParsedImport,
  opts: { selfSenderId?: string; replaceDemo?: boolean; now?: number },
): CommitImportResult {
  const now = opts.now ?? Date.now();
  const stableIds = parsed.sourceKind === 'wechat-local';
  if (opts.replaceDemo) {
    workspace.chats = [];
    workspace.messages = [];
    workspace.tasks = [];
    workspace.contexts = {};
    workspace.digests = [];
    workspace.reports = [];
    workspace.questions = [];
    workspace.exports = [];
    workspace.selfId = 'self';
    workspace.selfName = '我';
    workspace.demo = false;
    workspace.createdAt = now;
  }
  workspace.demo = false;
  const importId = `imp_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const selfSender = opts.selfSenderId || parsed.suggestedSelfId || parsed.archiveSelfId || '';
  const selfPreview = sendersOf(parsed.chats).find((s) => s.id === selfSender);
  if (opts.replaceDemo || workspace.selfId === 'self' || workspace.selfName === '我') {
    workspace.selfId = selfSender || workspace.selfId;
    workspace.selfName = parsed.archiveSelfName || selfPreview?.name || parsed.suggestedSelfName || workspace.selfName;
  }
  let importedCount = 0;
  let skipped = 0;
  let primaryChatId = '';
  let primaryChatName = '';
  const existingKeys = new Set<string>();
  const existingIds = new Set<string>();
  for (const m of workspace.messages) {
    existingIds.add(m.id);
    existingKeys.add(`${m.chatId}|${m.timestamp}|${m.senderName}|${m.type}|${m.text.slice(0, 120)}`);
  }
  const zip = parsed.isShiyuArchive && parsed.archivePath ? new AdmZip(parsed.archivePath) : null;
  for (const parsedChat of parsed.chats) {
    const platform = parsedChat.platform || parsed.platform || 'other';
    const chatId = chooseChatId(workspace.chats, platform, parsedChat.name, parsedChat.kind);
    const existingChat = workspace.chats.find((c) => c.id === chatId);
    if (!existingChat) {
      workspace.chats.push({
        id: chatId,
        platform,
        name: parsedChat.name || '导入的聊天',
        ...(parsedChat.sourceUsername ? { sourceUsername: parsedChat.sourceUsername } : {}),
        kind: parsedChat.kind || 'private',
        category: parsedChat.category || 'work',
        description: '由导入的聊天记录生成',
        color: COLORS[workspace.chats.length % COLORS.length],
        members: [...new Set(parsedChat.messages.map((m) => m.senderName))].slice(0, 20),
        memberCount: parsedChat.kind === 'group' ? new Set(parsedChat.messages.map((m) => m.senderId)).size : 2,
      });
    } else if (parsedChat.sourceUsername && !existingChat.sourceUsername) {
      existingChat.sourceUsername = parsedChat.sourceUsername;
    }
    if (!primaryChatId) {
      primaryChatId = chatId;
      primaryChatName = parsedChat.name;
    }
    for (let i = 0; i < parsedChat.messages.length; i += 1) {
      const pm = parsedChat.messages[i];
      const isSelf = parsed.isShiyuArchive ? !!pm.isSelf : selfSender !== '' && pm.senderId === selfSender;
      const key = `${chatId}|${pm.timestamp}|${pm.senderName}|${pm.type}|${pm.text.slice(0, 120)}`;
      if (!stableIds && existingKeys.has(key)) {
        skipped += 1;
        continue;
      }
      let id = pm.id || `msg_${hash(`${chatId}|${pm.timestamp}|${pm.senderName}|${pm.text}|${i}`, 16)}`;
      if (existingIds.has(id)) {
        if (stableIds) {
          skipped += 1;
          continue;
        }
        let n = 1;
        while (existingIds.has(`${id}_${n}`)) n += 1;
        id = `${id}_${n}`;
        if (existingKeys.has(key)) {
          skipped += 1;
          continue;
        }
      }
      let mediaRef: string | undefined;
      let mediaName = pm.mediaName;
      if (MEDIA_TYPES.includes(pm.type)) {
        let relativeTarget = `imported/${importId}/${safeFileName(path.basename(pm.mediaName || `${id}`), id)}`;
        let target = path.resolve(mediaDir, relativeTarget);
        if (pm.archivePath && zip) {
          const entry = zip.getEntry(pm.archivePath);
          if (entry) {
            const data = entry.getData();
            const base = path.basename(pm.archivePath);
            relativeTarget = `imported/${importId}/${safeFileName(base, `${id}`)}`;
            target = path.resolve(mediaDir, relativeTarget);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, data);
            mediaRef = relativeTarget.replace(/\\/g, '/');
            mediaName = mediaName || base;
          }
        } else if (pm.localPath && fs.existsSync(pm.localPath)) {
          try {
            const src = path.resolve(pm.localPath);
            relativeTarget = `imported/${importId}/${safeFileName(path.basename(src), `${id}`)}`;
            target = path.resolve(mediaDir, relativeTarget);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.copyFileSync(src, target);
            mediaRef = relativeTarget.replace(/\\/g, '/');
            mediaName = mediaName || path.basename(src);
          } catch {
            mediaRef = undefined;
          }
        }
      }
      workspace.messages.push({
        id,
        chatId,
        senderId: pm.senderId,
        senderName: pm.senderName,
        isSelf,
        timestamp: pm.timestamp,
        type: pm.type,
        text: pm.text,
        mediaRef,
        mediaName,
        ...(pm.durationSec ? { durationSec: pm.durationSec } : {}),
        ...(pm.url ? { url: pm.url } : {}),
      });
      existingIds.add(id);
      if (!stableIds) existingKeys.add(key);
      importedCount += 1;
    }
  }
  workspace.messages.sort((a, b) => a.timestamp - b.timestamp);
  workspace.updatedAt = now;
  return {
    workspace,
    importedMessages: importedCount,
    skippedDuplicates: skipped,
    chatId: primaryChatId,
    chatName: primaryChatName,
  };
}

export type { WS };
