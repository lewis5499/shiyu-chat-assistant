import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type {
  ArchiveOptions,
  ExportRecord,
  Message,
  MessageType,
  Workspace,
} from '../shared/types';
import { formatFullDateTime, pad2 } from '../shared/periods';
import { reportToMarkdown } from '../shared/reportFormat';

export const TYPE_LABELS: Record<MessageType, string> = {
  text: '文字',
  image: '图片',
  voice: '语音',
  video: '视频',
  file: '文件',
  sticker: '表情',
  link: '链接',
  location: '位置',
  system: '系统消息',
  other: '其他',
};

export const TYPE_FOLDERS: Record<MessageType, string> = {
  text: '01_文字记录',
  image: '02_图片',
  voice: '03_语音',
  video: '04_视频',
  file: '05_文件',
  sticker: '06_表情',
  link: '07_链接',
  location: '08_位置',
  system: '09_系统消息',
  other: '10_其他',
};

const ORDER: MessageType[] = ['text', 'image', 'voice', 'video', 'file', 'sticker', 'link', 'location', 'system', 'other'];

function csvCell(value: string | number | undefined | null): string {
  const s = value === undefined || value === null ? '' : String(value);
  const escaped = /^[\s]*[=+@\-']/.test(s) ? "'" + s : s;
  return `"${escaped.replace(/"/g, '""')}"`;
}

function csv(rows: (string | number | undefined | null)[][]): string {
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export function safeFileName(input: string, fallback = '未命名'): string {
  const cleaned = input
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();
  return (cleaned || fallback).slice(0, 80);
}

function fmtFileStamp(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

function messagesInArchive(ws: Workspace, opts: ArchiveOptions): Message[] {
  const chatSet = opts.chatIds != null ? new Set(opts.chatIds) : null;
  const start = opts.start ?? -Infinity;
  const end = opts.end ?? Infinity;
  return ws.messages
    .filter((m) => (!chatSet || chatSet.has(m.chatId)) && m.timestamp >= start && m.timestamp < end)
    .sort((a, b) => a.timestamp - b.timestamp);
}

function scopeLabel(ws: Workspace, opts: ArchiveOptions): string {
  if (opts.scopeLabel) return opts.scopeLabel;
  const chatSet = opts.chatIds != null ? new Set(opts.chatIds) : null;
  const chatLabel = !chatSet
    ? '所有聊天'
    : chatSet.size === 1
      ? ws.chats.find((c) => c.id === [...chatSet][0])?.name || '指定会话'
      : `${chatSet.size} 个会话`;
  const hasRange = opts.start !== undefined || opts.end !== undefined;
  return hasRange
    ? `${chatLabel} · ${formatFullDateTime(opts.start ?? ws.messages.reduce((n, m) => Math.min(n, m.timestamp), Date.now())).slice(0, 10)} 至 ${formatFullDateTime((opts.end ?? (Date.now() + 86400000)) - 1).slice(0, 10)}`
    : chatLabel;
}

interface MediaEntry {
  message: Message;
  exportedPath: string | null;
  status: '已导出' | '已记录(未附文件)' | '缺失';
  size: number;
}

export function buildArchive(
  workspace: Workspace,
  mediaDir: string,
  opts: ArchiveOptions,
  outputPath: string,
): ExportRecord {
  const zip = new AdmZip();
  const messages = messagesInArchive(workspace, opts);
  const chatName = new Map(workspace.chats.map((c) => [c.id, c.name]));
  const chatPlatform = new Map(workspace.chats.map((c) => [c.id, c.platform === 'qq' ? 'QQ' : c.platform === 'wechat' ? '微信' : '其他']));
  // Reports and tasks can quote conversations outside the selection.
  const includeReports = opts.includeReports !== false && opts.chatIds == null && opts.start == null && opts.end == null;
  const chatById = new Map(workspace.chats.map(c => [c.id, c]));
  const includeMedia = opts.includeMedia !== false;
  const mediaEntries: MediaEntry[] = [];
  const usedPaths = new Set<string>();
  const countByType: Record<string, number> = {};
  const bytesByType: Record<string, number> = {};
  const chatStats = new Map<string, { count: number; first: number; last: number; types: Record<string, number> }>();
  for (const t of ORDER) {
    countByType[t] = 0;
    bytesByType[t] = 0;
  }
  for (const m of messages) {
    countByType[m.type] = (countByType[m.type] || 0) + 1;
    const st = chatStats.get(m.chatId) || { count: 0, first: m.timestamp, last: m.timestamp, types: {} };
    st.count += 1;
    st.first = Math.min(st.first, m.timestamp);
    st.last = Math.max(st.last, m.timestamp);
    st.types[m.type] = (st.types[m.type] || 0) + 1;
    chatStats.set(m.chatId, st);
  }

  const mediaTypeSet = new Set<MessageType>(['image', 'voice', 'video', 'file', 'sticker']);
  // 1) Copy/record media and keep an index.
  for (const m of messages) {
    if (!mediaTypeSet.has(m.type)) continue;
    let exportedPath: string | null = null;
    let size = 0;
    let status: MediaEntry['status'] = '已记录(未附文件)';
    const sourcePath = m.mediaRef ? path.resolve(mediaDir, m.mediaRef) : null;
    const root = path.resolve(mediaDir);
    const safeSource = sourcePath && sourcePath.startsWith(root + path.sep) && fs.existsSync(sourcePath)
      && fs.realpathSync(sourcePath).startsWith(fs.realpathSync(root) + path.sep) ? sourcePath : null;
    const baseName = safeFileName(m.mediaName || (safeSource ? path.basename(safeSource) : m.id), m.type);
    const folder = TYPE_FOLDERS[m.type];
    let rel = `${folder}/${fmtFileStamp(m.timestamp)}_${safeFileName(chatName.get(m.chatId) || '会话', '会话')}_${safeFileName(m.senderName, '发送者')}_${baseName}`;
    let counter = 1;
    while (usedPaths.has(rel)) {
      const ext = path.extname(baseName);
      const stem = baseName.slice(0, baseName.length - ext.length);
      rel = `${folder}/${fmtFileStamp(m.timestamp)}_${safeFileName(chatName.get(m.chatId) || '会话', '会话')}_${safeFileName(m.senderName, '发送者')}_${stem}_${counter}${ext}`;
      counter += 1;
    }
    if (safeSource && fs.existsSync(safeSource) && fs.statSync(safeSource).isFile()) {
      status = includeMedia ? '已导出' : '已记录(未附文件)';
      size = fs.statSync(safeSource).size;
      if (includeMedia) {
        const buf = fs.readFileSync(safeSource);
        zip.addFile(rel, buf);
        usedPaths.add(rel);
        exportedPath = rel;
        bytesByType[m.type] += size;
      }
    } else if (includeMedia) {
      status = '缺失';
    }
    mediaEntries.push({ message: m, exportedPath, status, size });
  }

  // 2) Human-readable text records, grouped by conversation.
  const textMessages = messages.filter((m) => m.type === 'text');
  const chatsWithText = new Set(textMessages.map((m) => m.chatId));
  const textFiles = new Set<string>();
  for (const chatId of chatsWithText) {
    const chat = workspace.chats.find((c) => c.id === chatId);
    const list = textMessages.filter((m) => m.chatId === chatId);
    const lines: string[] = [];
    lines.push(`# ${chat?.name || '未知会话'}`, '');
    lines.push(`- 平台：${chatPlatform.get(chatId) || '未知'} · ${chat?.kind === 'group' ? '群聊' : '私聊'}`);
    lines.push(`- 消息数：${list.length} 条（仅文字记录，图片/语音等见媒体文件夹）`);
    lines.push(`- 导出范围：${scopeLabel(workspace, opts)}`);
    lines.push('');
    let day = '';
    for (const m of list) {
      const d = new Date(m.timestamp);
      const dk = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      if (dk !== day) {
        day = dk;
        lines.push(`## ${dk}`, '');
      }
      lines.push(`**${pad2(d.getHours())}:${pad2(d.getMinutes())} · ${m.senderName}${m.isSelf ? '（本人）' : ''}**`, '');
      lines.push(m.text.replace(/\r/g, ''), '');
    }
    const stem = safeFileName(chat?.name || chatId);
    let suffix = 1;
    let filename = stem;
    while (textFiles.has(filename.toLowerCase())) filename = stem + '_' + (++suffix);
    textFiles.add(filename.toLowerCase());
    zip.addFile(`${TYPE_FOLDERS.text}/按会话/${filename}.md`, Buffer.from(lines.join('\n'), 'utf8'));
  }
  if (messages.length > 0) {
    const allText = messages
      .filter((m) => m.type === 'text')
      .map((m) => `[${formatFullDateTime(m.timestamp)}] ${chatName.get(m.chatId) || ''} | ${m.senderName}${m.isSelf ? '（本人）' : ''}: ${m.text.replace(/\r?\n/g, ' ↵ ')}`)
      .join('\r\n');
    zip.addFile(`${TYPE_FOLDERS.text}/全部文字_按时间.txt`, Buffer.from(`\uFEFF${allText}\r\n`, 'utf8'));
  }

  // 3) Category-specific readable logs.
  const categoryLogLines: Record<string, string[]> = {};
  const log = (type: MessageType, line: string) => {
    const folder = TYPE_FOLDERS[type];
    if (!categoryLogLines[folder]) categoryLogLines[folder] = [`# ${TYPE_LABELS[type]}记录`, ''];
    categoryLogLines[folder].push(line);
  };
  const exportedByMsg = new Map(mediaEntries.map((e) => [e.message.id, e]));
  for (const m of messages) {
    const head = `- ${formatFullDateTime(m.timestamp)} · ${chatName.get(m.chatId) || '会话'} · ${m.senderName}${m.isSelf ? '（本人）' : ''}`;
    if (m.type === 'link') {
      log('link', `${head}：${m.text}  `);
      log('link', `  链接：${m.url || '（无 URL）'}`);
    } else if (m.type === 'location') {
      log('location', `${head}：${m.text || m.mediaName || '位置'}`);
    } else if (m.type === 'system') {
      log('system', `${head}：${m.text}`);
    } else if (m.type === 'other') {
      log('other', `${head}：${m.text || m.mediaName || ''}`);
    } else if (mediaTypeSet.has(m.type)) {
      const e = exportedByMsg.get(m.id);
      log(m.type, `${head}：${m.mediaName || TYPE_LABELS[m.type]}${m.text && m.text !== '[图片]' ? ` — ${m.text}` : ''}${e?.exportedPath ? `（文件：${e.exportedPath}）` : e?.status === '缺失' ? '（附件缺失）' : ''}`);
    }
  }
  for (const [folder, lines] of Object.entries(categoryLogLines)) {
    if (folder === TYPE_FOLDERS.text) continue;
    zip.addFile(`${folder}/记录.md`, Buffer.from(lines.join('\n'), 'utf8'));
  }

  // 4) Indexes.
  const msgRows: (string | number | undefined | null)[][] = [[
    '序号', '时间', '平台', '会话', '会话类型', '发送者', '是否本人', '消息类型', '内容', '原文件名', '归档文件', '消息ID', '源会话ID', '发送者ID', '毫秒时间', '链接', '索引版本', '源消息ID', '会话分类',
  ]];
  messages.forEach((m, i) => {
    const e = exportedByMsg.get(m.id);
    msgRows.push([
      i + 1,
      formatFullDateTime(m.timestamp),
      chatPlatform.get(m.chatId) || '',
      chatName.get(m.chatId) || '',
      chatById.get(m.chatId)?.kind === 'group' ? '群聊' : '私聊',
      m.senderName,
      m.isSelf ? '是' : '否',
      TYPE_LABELS[m.type],
      m.text || (m.type === 'link' ? m.url || '' : ''),
      m.mediaName || '',
      e?.exportedPath || '',
      m.id, chatById.get(m.chatId)?.sourceUsername, m.senderId, m.timestamp, m.url, '2', m.sourceId, chatById.get(m.chatId)?.category,
    ]);
  });
  zip.addFile('索引/消息明细.csv', Buffer.from(csv(msgRows), 'utf8'));
  const mediaRows: (string | number | undefined | null)[][] = [[
    '类型', '时间', '会话', '发送者', '原文件名', '归档路径', '字节数', '状态', '消息ID',
  ]];
  for (const e of mediaEntries) {
    mediaRows.push([
      TYPE_LABELS[e.message.type],
      formatFullDateTime(e.message.timestamp),
      chatName.get(e.message.chatId) || '',
      e.message.senderName,
      e.message.mediaName || '',
      e.exportedPath || '',
      e.size,
      e.status,
      e.message.id,
    ]);
  }
  zip.addFile('索引/媒体附件.csv', Buffer.from(csv(mediaRows), 'utf8'));
  const chatRows: (string | number | undefined | null)[][] = [[
    '会话ID', '会话名称', '平台', '类型', '分类', '消息数', '最早消息', '最晚消息', '消息ID',
  ]];
  for (const chat of workspace.chats) {
    const st = chatStats.get(chat.id);
    if (!st) continue;
    chatRows.push([
      chat.id,
      chat.name,
      chatPlatform.get(chat.id) || '其他',
      chat.kind === 'group' ? '群聊' : '私聊',
      chat.category === 'personal' ? '私人与生活' : '工作协作',
      st.count,
      formatFullDateTime(st.first),
      formatFullDateTime(st.last),
      chat.id,
    ]);
  }
  zip.addFile('索引/会话列表.csv', Buffer.from(csv(chatRows), 'utf8'));

  const mediaCount = mediaEntries.filter((e) => e.exportedPath).length;
  const missingCount = mediaEntries.filter((e) => e.status === '缺失').length;
  const stats = {
    generatedAt: new Date().toISOString(),
    scope: scopeLabel(workspace, opts),
    messageCount: messages.length,
    chatCount: chatStats.size,
    mediaRecorded: mediaEntries.length,
    mediaExported: mediaCount,
    mediaMissing: missingCount,
    includeMedia,
    categories: ORDER.map((t) => ({ type: t, label: TYPE_LABELS[t], count: countByType[t] || 0, bytes: bytesByType[t] || 0, folder: TYPE_FOLDERS[t] })),
    chats: [...chatStats.entries()].map(([id, st]) => ({ id, name: chatName.get(id) || id, count: st.count, types: st.types })),
  };
  zip.addFile('索引/分类统计.json', Buffer.from(JSON.stringify(stats, null, 2), 'utf8'));

  // 5) Overview.
  const label = scopeLabel(workspace, opts);
  const overview: string[] = [];
  overview.push('# 拾语 · 聊天记录归档总览', '');
  overview.push(`- 导出时间：${formatFullDateTime(Date.now())}`);
  overview.push(`- 导出范围：${label}`);
  overview.push(`- 会话：${chatStats.size} 个 · 消息：${messages.length} 条 · 媒体：已导出 ${mediaCount} 个${missingCount ? `，缺失 ${missingCount} 个` : ''}`);
  overview.push(`- 生成方式：拾语 ShiYu · 本地归档（不经过云端）`, '');
  overview.push('## 分类统计', '', '| 类型 | 数量 | 归档目录 | 说明 |', '| --- | ---: | --- | --- |');
  const notes: Record<MessageType, string> = {
    text: '按会话与日期整理的完整文字', image: '原图与图片索引', voice: '原始语音文件', video: '原始视频文件',
    file: '文档、表格等附件原件', sticker: '表情图片', link: '链接与原消息', location: '位置消息文本',
    system: '撤回、入群等系统提示', other: '未分类消息',
  };
  for (const t of ORDER) overview.push(`| ${TYPE_LABELS[t]} | ${countByType[t] || 0} | ${TYPE_FOLDERS[t]}/ | ${notes[t]} |`);
  overview.push('', '## 会话一览', '', '| 会话 | 平台 | 类型 | 消息数 |', '| --- | --- | --- | ---: |');
  for (const [id, st] of chatStats) {
    const c = workspace.chats.find((x) => x.id === id);
    overview.push(`| ${c?.name || id} | ${chatPlatform.get(id) || ''} | ${c?.kind === 'group' ? '群聊' : '私聊'} | ${st.count} |`);
  }
  overview.push('', '## 目录结构', '', '```text');
  overview.push('00_归档总览.md');
  overview.push('01_文字记录/           按会话 Markdown + 按时间 TXT');
  overview.push('02_图片/ … 06_表情/    原件 + 每类记录.md');
  overview.push('07_链接/ 08_位置/ 09_系统消息/ 10_其他/');
  if (includeReports) overview.push('11_AI总结/            已生成的周期报告与工作台账');
  overview.push('索引/                 消息明细、媒体附件、会话列表、分类统计');
  overview.push('99_导出说明/          缺失附件清单、导入与隐私说明', '```', '');
  overview.push('## 如何再次导入', '', '在拾语中打开「导出与导入 → 导入聊天记录」，选择这个 ZIP 即可恢复消息与已导出的媒体。也可以直接查看 Markdown 或 CSV。', '');
  overview.push('## 隐私说明', '', '本归档完全在本机生成，没有上传聊天记录。ZIP 内包含你的私人对话与附件，请妥善保管，不要发送给不受信任的人。', '');
  zip.addFile('00_归档总览.md', Buffer.from(overview.join('\n'), 'utf8'));

  const missing = mediaEntries.filter((e) => e.status === '缺失');
  const missingLines = ['# 缺失附件清单', ''];
  if (missing.length === 0) missingLines.push('本次导出没有缺失的媒体附件。');
  else {
    missingLines.push(`以下 ${missing.length} 个附件在原始记录中有引用，但本机未找到对应文件。消息文本与索引仍然保留。`, '');
    for (const e of missing) missingLines.push(`- ${formatFullDateTime(e.message.timestamp)} · ${chatName.get(e.message.chatId) || ''} · ${e.message.senderName} · ${e.message.mediaName || e.message.id}（引用：${e.message.mediaRef || '无'}）`);
  }
  zip.addFile('99_导出说明/缺失附件清单.md', Buffer.from(missingLines.join('\n'), 'utf8'));
  zip.addFile('99_导出说明/导入与隐私说明.md', Buffer.from([
    '# 导入与隐私说明', '',
    '## 如何再次导入', '打开拾语 →「导出与导入」→「导入聊天记录」，选择本 ZIP。拾语会优先使用「索引/消息明细.csv」恢复文字，并还原归档中的图片、语音、视频和文件。', '',
    '## 包含哪些内容', '文字记录、图片、语音、视频、文件、表情、链接、位置与系统消息分类归档；媒体附件按「时间_会话_发送者_原文件名」命名，便于人工查看。', '',
    '## 隐私', '请在本人或已获授权的设备上处理这些数据。云端的 DeepSeek 调用只会发送你主动触发的文本片段；导出 ZIP 本身不联网。', '',
  ].join('\n'), 'utf8'));

  // 6) AI reports & tasks.
  if (includeReports) {
    if (workspace.reports.length > 0) {
      const markdown = [...workspace.reports]
        .sort((a, b) => b.generatedAt - a.generatedAt)
        .map((r) => reportToMarkdown(r))
        .join('\n\n---\n\n');
      zip.addFile('11_AI总结/全部报告.md', Buffer.from(markdown, 'utf8'));
    }
    if (workspace.tasks.length > 0) {
      const taskRows = workspace.tasks.map((t) => [
        formatFullDateTime(t.createdAt), t.title, t.status, t.owner || '', t.dueLabel || '', t.project || '', t.priority, t.detail, t.sourceMessageIds.join(' '),
      ]);
      zip.addFile('11_AI总结/工作台账.csv', Buffer.from(csv([['创建时间', '标题', '状态', '负责人', '截止', '项目', '优先级', '详情', '来源消息ID'], ...taskRows]), 'utf8'));
    }
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  zip.writeZip(outputPath);
  const size = fs.statSync(outputPath).size;
  return {
    id: `exp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
    path: outputPath,
    fileName: path.basename(outputPath),
    size,
    messageCount: messages.length,
    mediaCount,
    missingCount,
    scopeLabel: label,
  };
}

export function analyzeArchiveCounts(ws: Workspace, opts: ArchiveOptions): {
  messages: number;
  chats: number;
  media: number;
  counts: Record<MessageType, number>;
} {
  const messages = messagesInArchive(ws, opts);
  const counts = Object.fromEntries(ORDER.map((t) => [t, 0])) as Record<MessageType, number>;
  for (const m of messages) counts[m.type] += 1;
  return {
    messages: messages.length,
    chats: new Set(messages.map((m) => m.chatId)).size,
    media: messages.filter((m) => ['image', 'voice', 'video', 'file', 'sticker'].includes(m.type)).length,
    counts,
  };
}
