import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { WechatImportRequest } from '../shared/types';
import type { ParsedChat, ParsedImport } from './importer';

export type ExportSelection = { files: string[]; signature: string; options?: WechatImportRequest };

export function fileSignature(files: string[]): string {
  if (!files.length || files.length > 50) throw new Error('请选择 1 至 50 个聊天导出文件。');
  let total = 0;
  return files.map(file => {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.isSymbolicLink()) throw new Error('文件已移动或不可用，请重新选择普通文件。');
    total += stat.size;
    if (total > 300 * 1024 * 1024) throw new Error('本批文件总大小超过 300 MB，请分批导入。');
    return [stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino].join(':');
  }).join('|');
}

export function verifySelection(s: ExportSelection) {
  if (s.signature !== fileSignature(s.files)) throw new Error('文件已更改，请重新选择并核对预览。');
}

export function chatKey(c: ParsedChat) {
  return createHash('sha256').update(JSON.stringify([c.platform, c.kind, c.sourceUsername || null, c.sourceUsername ? '' : c.name])).digest('hex').slice(0, 24);
}

export function combineExports(parts: ParsedImport[]): ParsedImport {
  if (!parts.length || parts.some(p => p.isShiyuArchive)) throw new Error('拾语归档 ZIP 请使用「选择文件」单独导入。');
  const groups = new Map<string, ParsedChat>();
  for (const part of parts) {
    for (const c of part.chats) {
      const id = chatKey(c);
      const existing = groups.get(id);
      if (!existing) groups.set(id, { ...c, messages: [...c.messages] });
      else for (const msg of c.messages) existing.messages.push(msg);
    }
  }
  const chats = Array.from(groups.values());
  for (const c of chats) c.messages.sort((a, b) => a.timestamp - b.timestamp);
  if (!chats.length) throw new Error(parts[0].warnings[0] || '没有可导入的消息。');
  return {
    chats, sourceKind: 'export-files', isShiyuArchive: false,
    platform: chats[0].platform, fileName: parts.length === 1 ? path.basename(parts[0].fileName) : parts.length + ' 个文件',
    formatLabel: '按会话批量导入',
    warnings: parts.flatMap(p => p.warnings.map(w => p.fileName + ' · ' + w)),
  };
}

export function filterExport(parsed: ParsedImport, options?: WechatImportRequest) {
  if (!options) return parsed;
  const ids = new Set(options.chatUsernames);
  const { startMs = 0, endMs = Number.MAX_SAFE_INTEGER } = options;
  if (!ids.size || !Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) throw new Error('请选择会话和有效的时间范围。');
  const chats = parsed.chats.filter(c => ids.has(chatKey(c))).map(c => ({
    ...c, messages: c.messages.filter(m => m.timestamp >= startMs && m.timestamp <= endMs),
  })).filter(c => c.messages.length);
  if (!chats.length) throw new Error('所选时间段没有匹配消息，请重新调整会话或日期。');
  return { ...parsed, chats };
}
