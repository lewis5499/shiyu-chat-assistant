import type { Report, Task, Workspace } from './types';
import { formatFullDateTime } from './periods';

export const STATUS_LABEL: Record<string, string> = {
  done: '已完成',
  doing: '进行中',
  blocked: '遇到阻碍',
  todo: '待处理',
};

export const ENGINE_LABEL: Record<string, string> = {
  local: '本地分析',
  deepseek: 'DeepSeek',
};

export function reportToMarkdown(report: Report): string {
  const lines: string[] = [];
  lines.push(`# ${report.headline}`);
  lines.push('');
  lines.push(`> ${report.title} · ${report.chatScopeLabel} · ${ENGINE_LABEL[report.engine]} · 生成于 ${formatFullDateTime(report.generatedAt)}`);
  lines.push('');
  lines.push(report.overview);
  lines.push('');
  lines.push(`**建议：** ${report.keyTakeaway}`);
  lines.push('');
  lines.push('## 工作进展');
  if (report.progress.length === 0) lines.push('这段时间没有整理出明确的工作事项。');
  for (const p of report.progress) {
    const meta = [p.owner, p.dueLabel, p.project].filter(Boolean).join(' · ');
    lines.push(`- **${STATUS_LABEL[p.status] || p.status}** ${p.title}${meta ? `（${meta}）` : ''} — ${p.detail}`);
  }
  lines.push('');
  lines.push('## 要点');
  if (report.keyPoints.length === 0) lines.push('这段时间还没有提炼出要点。');
  for (const k of report.keyPoints) {
    lines.push(`- **${k.category}** ${k.title} — ${k.detail}`);
  }
  lines.push('');
  lines.push('## 与上期相比的新变化');
  for (const n of report.newContent) lines.push(`- ${n}`);
  lines.push('');
  if (report.risks.length > 0) {
    lines.push('## 需要留意的问题');
    for (const r of report.risks) lines.push(`- ${r}`);
    lines.push('');
  }
  lines.push('## 话题与关键词');
  lines.push(`话题分布：${report.topics.map((t) => `${t.name} ${t.weight}%`).join('；') || '暂无'}`);
  lines.push(`关键词：${report.keywords.slice(0, 14).map((k) => `${k.word}(${k.count})`).join('、') || '暂无'}`);
  lines.push('');
  lines.push('## 趋势预测');
  lines.push(`- 方向：${report.trend.direction === 'up' ? '变多' : report.trend.direction === 'down' ? '变少' : '持平'}`);
  lines.push(`- 消息量较上期：${report.trend.messageDelta >= 0 ? '+' : ''}${report.trend.messageDelta}%；情绪温度变化：${report.trend.sentimentDelta >= 0 ? '+' : ''}${report.trend.sentimentDelta}`);
  lines.push(`- 预测：${report.trend.forecast}`);
  lines.push(`- 依据：${report.trend.drivers.join('；')}`);
  lines.push('- 注：趋势是根据过去的消息量估算的，只能作为安排时间时的参考，不保证一定发生。');
  lines.push('');
  lines.push('## 情绪');
  lines.push(`- 情绪温度：${report.sentiment.temperature} / 100（${report.sentiment.toneLabel}）`);
  lines.push(`- 积极 ${report.sentiment.positive}% · 中性 ${report.sentiment.neutral}% · 消极 ${report.sentiment.negative}%`);
  lines.push(`- 友善程度 ${report.sentiment.warmth} · 压力程度 ${report.sentiment.stress}`);
  lines.push(`- ${report.sentiment.note}`);
  lines.push('');
  if (report.highlights.length > 0) {
    lines.push('## 原话摘录');
    for (const h of report.highlights) {
      lines.push(`> ${h.text}`);
      lines.push(`> — ${h.senderName} · ${formatFullDateTime(h.timestamp)} · ${h.tag}`);
      lines.push('');
    }
  }
  lines.push('---');
  lines.push(`共整理 ${report.messageCount} 条消息，这是第 ${report.version} 版。${report.contextNote}`);
  lines.push(`原始消息编号：${report.sourceMessageIds.join(', ')}`);
  return lines.join('\n');
}

function csvEscape(v: string | number | undefined | null): string {
  const s = v === undefined || v === null ? '' : String(v);
  return `"${s.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
}

export function reportsToMarkdown(reports: Report[]): string {
  return [...reports]
    .sort((a, b) => b.generatedAt - a.generatedAt)
    .map(reportToMarkdown)
    .join('\n\n---\n\n');
}

export function tasksToCsv(tasks: Task[]): string {
  const head = ['标题', '状态', '负责人', '截止', '项目', '优先级', '详情', '来源消息ID'];
  const rows = tasks.map((t) => [
    csvEscape(t.title),
    csvEscape(STATUS_LABEL[t.status] || t.status),
    csvEscape(t.owner),
    csvEscape(t.dueLabel),
    csvEscape(t.project),
    csvEscape(t.priority),
    csvEscape(t.detail),
    csvEscape(t.sourceMessageIds.join(' ')),
  ].join(','));
  return `\uFEFF${head.join(',')}\r\n${rows.join('\r\n')}\r\n`;
}

export function workspaceSummarySentence(ws: Workspace): string {
  return `${ws.chats.length} 个聊天 · ${ws.messages.length.toLocaleString('zh-CN')} 条消息`;
}
