import type {
  Highlight,
  KeyPoint,
  Message,
  ProgressItem,
  TaskStatus,
} from '../../shared/types';
import {
  DECISION_RE,
  DONE_RE,
  DOING_RE,
  FEEDBACK_RE,
  GENERIC_LINES,
  HIGHLIGHT_RE,
  NEW_RE,
  PLAN_RE,
  STRONG_TASK_RE,
  TASK_RE,
  URGENT_RE,
} from './lexicon';
import {
  buildTopics,
  countMatches,
  extractKeywords,
  messageSentiment,
  sentimentBucket,
  tokenize,
} from './analytics';
import { pad2, toDateKey } from '../../shared/periods';

export interface ExtractOptions {
  selfName?: string;
  knownNames?: string[];
  limit?: number;
}

export function cleanText(text: string): string {
  return text.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

export function stripMarkup(text: string): string {
  return text.replace(/<[^>]+>/g, '').replace(/@\S+\s?/g, '').trim();
}

export function truncate(text: string, max = 44): string {
  const clean = cleanText(text).replace(/\s+/g, ' ');
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trim()}…`;
}

export function splitClauses(text: string): string[] {
  return text
    .split(/[。！？!?；;\n]+/)
    .map((s) => s.trim().replace(/^[，,、\s]+|[，,、\s]+$/g, ''))
    .filter(Boolean);
}

export function isLowSignal(text: string): boolean {
  const clean = text.trim();
  if (!clean) return true;
  if (GENERIC_LINES.has(clean)) return true;
  if (clean.length < 5) return true;
  if (/^[\[【(（]?(图片|表情|动画表情|语音|视频|文件|位置|链接|转账|红包)[\]】)）]?$/.test(clean)) return true;
  return false;
}

const NAME_STOP = new Set(['今天', '明天', '大家', '我们', '你们', '另外', '然后', '还有', '关于', '好的', '收到']);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeForDedupe(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s，。！？、；：,.!?;:"'“”‘’（）()【】\[\]<>《》~～\-—]/g, '')
    .replace(/^(需要|记得|别忘了|麻烦|请|帮我|把|要)/, '')
    .slice(0, 22);
}

export function parseDue(
  text: string,
  baseTs: number,
): { at: number; label: string } | undefined {
  const base = new Date(baseTs);
  base.setHours(0, 0, 0, 0);
  let target: Date | null = null;
  let phrase = '';
  const yearMatch = text.match(/(20\d{2})[年\-/.](\d{1,2})[月\-/.](\d{1,2})[日号]?/);
  const mdMatch = text.match(/(\d{1,2})月(\d{1,2})[日号]/);
  const nextWeekMatch = text.match(/(下周|下星期|本周|这周|这个星期)?(周|星期)([一二三四五六日天])/);
  if (yearMatch) {
    target = new Date(Number(yearMatch[1]), Number(yearMatch[2]) - 1, Number(yearMatch[3]));
    phrase = yearMatch[0];
  } else if (mdMatch) {
    target = new Date(base.getFullYear(), Number(mdMatch[1]) - 1, Number(mdMatch[2]));
    if (target.getTime() < base.getTime() - 60 * 86400000) target.setFullYear(target.getFullYear() + 1);
    phrase = mdMatch[0];
  } else if (text.includes('大后天')) {
    target = new Date(base);
    target.setDate(target.getDate() + 3);
    phrase = '大后天';
  } else if (text.includes('后天')) {
    target = new Date(base);
    target.setDate(target.getDate() + 2);
    phrase = '后天';
  } else if (text.includes('明天') || text.includes('明日')) {
    target = new Date(base);
    target.setDate(target.getDate() + 1);
    phrase = '明天';
  } else if (text.includes('今天') || text.includes('今日') || text.includes('今晚')) {
    target = new Date(base);
    phrase = text.includes('今晚') ? '今晚' : '今天';
  } else if (nextWeekMatch) {
    const wdRaw = nextWeekMatch[3] === '天' ? 7 : '一二三四五六日'.indexOf(nextWeekMatch[3]) + 1;
    const currentWd = base.getDay() === 0 ? 7 : base.getDay();
    target = new Date(base);
    if (nextWeekMatch[1] === '下周' || nextWeekMatch[1] === '下星期') {
      target.setDate(target.getDate() + (7 - currentWd) + wdRaw);
    } else {
      target.setDate(target.getDate() + (wdRaw - currentWd));
      if (nextWeekMatch[1] !== '下周' && nextWeekMatch[1] !== '下星期' && target.getTime() < base.getTime()) {
        target.setDate(target.getDate() + 7);
      }
    }
    phrase = nextWeekMatch[0];
  } else if (/月底|月末/.test(text)) {
    target = new Date(base.getFullYear(), base.getMonth() + 1, 0);
    phrase = '月底';
  }

  if (!target) return undefined;
  let hour: number | undefined;
  let minute = 0;
  const timeMatch = text.match(/(上午|早上|中午|下午|晚上)?\s*(\d{1,2})\s*(?::|：|点)\s*(\d{1,2})?(?:分)?/);
  if (timeMatch) {
    hour = Number(timeMatch[2]);
    minute = timeMatch[3] ? Number(timeMatch[3]) : 0;
    const period = timeMatch[1] || '';
    if ((period === '下午' || period === '晚上') && hour < 12) hour += 12;
    if (period === '中午' && hour < 11) hour += 12;
    if (hour > 23 || minute > 59) {
      hour = undefined;
      minute = 0;
    }
  }
  if (hour !== undefined) target.setHours(hour, minute, 0, 0);
  else target.setHours(18, 0, 0, 0);
  return { at: target.getTime(), label: formatDueLabel(target.getTime(), base.getTime()) };
}

function formatDueLabel(ts: number, baseTs: number): string {
  const d = new Date(ts);
  const base = new Date(baseTs);
  const diff = Math.round(
    (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() -
      new Date(base.getFullYear(), base.getMonth(), base.getDate()).getTime()) /
      86400000,
  );
  let day: string;
  if (diff === 0) day = '今天';
  else if (diff === 1) day = '明天';
  else if (diff === 2) day = '后天';
  else if (d.getFullYear() === base.getFullYear()) day = `${d.getMonth() + 1}月${d.getDate()}日`;
  else day = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  const hasExplicitTime = d.getHours() !== 18 || d.getMinutes() !== 0;
  return hasExplicitTime ? `${day} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` : day;
}

function inferStatus(text: string): TaskStatus {
  const negatedDone = /(还没|未|没有|未能|尚未)(完成|上线|发布|修复|交付|通过|搞定)/.test(text);
  if (DONE_RE.test(text) && !negatedDone) return 'done';
  if (URGENT_RE.test(text)) return 'blocked';
  if (DOING_RE.test(text)) return 'doing';
  return 'todo';
}

function inferProject(text: string): string {
  if (/(发布|灰度|RC|上线|版本|测试|同步队列|性能|联调|修复|SSO|埋点|部署)/i.test(text)) return '版本发布';
  if (/(设计|视觉|图标|插画|组件|空状态|交互|体验走查)/.test(text)) return '体验设计';
  if (/(客户|栖木|试点|反馈|续费|合同|报价|商机)/.test(text)) return '客户成功';
  if (/(访谈|需求|PRD|路线图|调研|规划|立项)/i.test(text)) return '产品规划';
  if (/(复盘|报告|指标|数据|分析)/.test(text)) return '数据复盘';
  return '日常协作';
}

function inferOwner(
  text: string,
  msg: Message,
  selfName: string,
  knownNames: string[],
): { owner: string; stripped: string } {
  let stripped = text.trim();
  const names = [...knownNames].filter((n) => n && n.length >= 2 && !NAME_STOP.has(n)).sort((a, b) => b.length - a.length);
  for (const name of names) {
    const re = new RegExp(`^@?${escapeRegExp(name)}\\s*[：:，,]\\s*`);
    if (re.test(stripped)) {
      stripped = stripped.replace(re, '');
      return { owner: name, stripped };
    }
  }
  for (const name of names) {
    if (new RegExp(`(麻烦|请|让|找|@)${escapeRegExp(name)}`).test(stripped)) {
      return { owner: name, stripped };
    }
  }
  if (/(我来|我负责|我会|我去|我这边|我今晚|我明天|我下午|我上午|我先把|我把|我已|我刚把|我搞定|我发|我改|我整理|我今天)/.test(stripped)) {
    return { owner: msg.isSelf ? selfName : msg.senderName, stripped };
  }
  if (msg.isSelf) return { owner: selfName, stripped };
  return { owner: msg.senderName, stripped };
}

function cleanTaskTitle(text: string): string {
  const first = splitClauses(text)[0] || text;
  return truncate(first.replace(/^(另外|然后|还有|对了|那个|就是|收到|好的|可以|明白|OK|ok|嗯嗯)[，,、\s]*/g, ''), 36);
}

function scoreProgressCandidate(msg: Message): number {
  const text = msg.text;
  let score = 0;
  if (DONE_RE.test(text)) score += 4;
  if (URGENT_RE.test(text)) score += 5;
  if (DOING_RE.test(text)) score += 2;
  if (TASK_RE.test(text)) score += 3;
  if (PLAN_RE.test(text)) score += 1;
  if (DECISION_RE.test(text)) score += 2;
  if (FEEDBACK_RE.test(text)) score += 1;
  if (parseDue(text, msg.timestamp)) score += 1;
  if (msg.isSelf) score += 1;
  if (text.length >= 10 && text.length <= 140) score += 1;
  const questions = (text.match(/[?？]/g) || []).length;
  if (questions >= 2) score -= 2;
  if (/[?？]$/.test(text) && !TASK_RE.test(text)) score -= 2;
  return score;
}

export function extractProgress(messages: Message[], options: ExtractOptions = {}): ProgressItem[] {
  const limit = options.limit ?? 7;
  const selfName = options.selfName || '我';
  const knownNames = options.knownNames || [];
  const candidates: { item: ProgressItem; score: number; norm: string }[] = [];
  for (const msg of messages) {
    if (msg.type !== 'text' || !msg.text || isLowSignal(msg.text)) continue;
    const text = cleanText(msg.text).replace(/\s+/g, ' ');
    if (text.length > 260) continue;
    const actionable = (TASK_RE.test(text) && STRONG_TASK_RE.test(text)) || DONE_RE.test(text) || URGENT_RE.test(text);
    if (!actionable) continue;
    if (TASK_RE.test(text) && /[?？]$/.test(text) && !/(能不能|可以|能否|好不好|行不行)/.test(text)) {
      // Pure questions are usually discussion, not a work item.
      continue;
    }
    if (countMatches(text, /(哈哈|嗯嗯|好滴|好嘞)/g) > 0 && text.length < 12) continue;
    const status = inferStatus(text);
    const { owner, stripped } = inferOwner(text, msg, selfName, knownNames);
    const due = parseDue(text, msg.timestamp);
    const score = scoreProgressCandidate(msg) + (status === 'blocked' ? 2 : status === 'done' ? 1 : 0);
    if (score < 4) continue;
    const title = cleanTaskTitle(stripped);
    if (title.length < 4) continue;
    const item: ProgressItem = {
      id: `p_${msg.id}`,
      title,
      detail: truncate(text, 150),
      status,
      owner,
      dueAt: due?.at,
      dueLabel: due?.label,
      project: inferProject(text),
      evidenceIds: [msg.id],
      isNew: NEW_RE.test(text) || msg.timestamp >= Date.now() - 2 * 86400000,
    };
    candidates.push({ item, score, norm: normalizeForDedupe(title) });
  }
  const best = new Map<string, { item: ProgressItem; score: number }>();
  for (const c of candidates) {
    const prev = best.get(c.norm);
    if (!prev || c.score > prev.score) best.set(c.norm, c);
  }
  const sorted = [...best.values()].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aDue = a.item.dueAt ?? Number.MAX_SAFE_INTEGER;
    const bDue = b.item.dueAt ?? Number.MAX_SAFE_INTEGER;
    if (aDue !== bDue) return aDue - bDue;
    return (b.item.evidenceIds[0] || '').localeCompare(a.item.evidenceIds[0] || '');
  });
  const picked: ProgressItem[] = [];
  const statusCounts: Record<string, number> = { done: 0, doing: 0, blocked: 0, todo: 0 };
  const caps: Record<string, number> = { done: Math.ceil(limit * 0.3), doing: Math.ceil(limit * 0.3), blocked: Math.ceil(limit * 0.3), todo: limit };
  // First pass with soft per-status quotas gives a balanced work-progress block.
  for (const c of sorted) {
    if (picked.length >= limit) break;
    if (statusCounts[c.item.status] >= caps[c.item.status]) continue;
    picked.push(c.item);
    statusCounts[c.item.status] += 1;
  }
  for (const c of sorted) {
    if (picked.length >= limit) break;
    if (picked.some((p) => p.id === c.item.id)) continue;
    picked.push(c.item);
  }
  return picked.sort((a, b) => {
    const order: Record<TaskStatus, number> = { blocked: 0, doing: 1, todo: 2, done: 3 };
    return order[a.status] - order[b.status] || (a.dueAt ?? 9e15) - (b.dueAt ?? 9e15);
  });
}

export function extractProgressAsTasks(
  items: ProgressItem[],
  chatIdByMessage: Map<string, string>,
  origin: 'local' | 'deepseek' = 'local',
): import('../../shared/types').Task[] {
  const now = Date.now();
  return items
    .filter((p) => p.status !== 'done')
    .map((p) => ({
      id: `task_${p.evidenceIds[0] || p.id}`,
      title: p.title,
      detail: p.detail,
      status: p.status,
      owner: p.owner,
      dueAt: p.dueAt,
      dueLabel: p.dueLabel,
      project: p.project,
      priority: p.status === 'blocked' || p.dueLabel?.includes('今天') || p.dueLabel?.includes('明天') ? 'high' : 'medium',
      chatId: chatIdByMessage.get(p.evidenceIds[0]),
      sourceMessageIds: p.evidenceIds,
      createdAt: now,
      updatedAt: now,
      origin,
    }));
}

function classifyKeyPoint(text: string): { category: string; prefix: string; score: number } {
  let score = 0;
  let category = '动态';
  let prefix = '';
  if (URGENT_RE.test(text)) {
    score += 5;
    category = '风险';
    prefix = '需要注意';
  } else if (DECISION_RE.test(text)) {
    score += 4;
    category = '决策';
    prefix = '已经确定';
  } else if (DONE_RE.test(text)) {
    score += 4;
    category = '进展';
    prefix = '有进展';
  } else if (NEW_RE.test(text)) {
    score += 3;
    category = '新情况';
    prefix = '新情况';
  } else if (FEEDBACK_RE.test(text)) {
    score += 3;
    category = '反馈';
    prefix = '收到反馈';
  } else if (/(设计|视觉|交互|体验|原型|稿)/.test(text)) {
    score += 2;
    category = '设计';
    prefix = '设计';
  } else if (/(周末|吃饭|爬山|电影|生日|感冒|回家|饺子|旅行|咖啡|聚餐)/.test(text)) {
    score += 2;
    category = '生活';
    prefix = '生活';
  } else if (/(计划|安排|下一步|准备|周四|周五|下周|明天)/.test(text)) {
    score += 2;
    category = '计划';
    prefix = '计划';
  }
  if (HIGHLIGHT_RE.test(text)) score += 2;
  if (text.length >= 12 && text.length <= 130) score += 1;
  if (text.length > 160) score -= 2;
  return { category, prefix, score };
}

export function extractKeyPoints(messages: Message[], prevText: string, limit = 5): KeyPoint[] {
  const candidates: { kp: KeyPoint; score: number; norm: string }[] = [];
  for (const msg of messages) {
    if (msg.type !== 'text' || !msg.text || isLowSignal(msg.text)) continue;
    const raw = cleanText(msg.text).replace(/\s+/g, ' ');
    if (raw.length < 9 || raw.length > 240) continue;
    const info = classifyKeyPoint(raw);
    if (info.score < 3) continue;
    const clauses = splitClauses(raw);
    const detailClause = clauses.find((c) => classifyKeyPoint(c).score >= 2) || clauses[0] || raw;
    if (detailClause.length < 8) continue;
    let title = truncate(detailClause, 36);
    if (info.prefix && !title.startsWith(info.prefix)) title = `${info.prefix}：${title}`;
    if (title.length > 44) title = truncate(title, 42);
    const isNew = NEW_RE.test(raw) || (() => {
      const kws = extractKeywords([msg], 3);
      return kws.length > 0 && !prevText.includes(kws[0].word);
    })();
    const evidenceId = msg.id;
    const kp: KeyPoint = {
      id: `k_${evidenceId}`,
      title,
      detail: truncate(detailClause, 140),
      category: info.category,
      importance: info.score >= 8 ? 'high' : info.score >= 5 ? 'medium' : 'low',
      isNew,
      evidenceIds: [evidenceId],
    };
    candidates.push({ kp, score: info.score + (msg.isSelf ? 1 : 0), norm: normalizeForDedupe(detailClause) });
  }
  const best = new Map<string, { kp: KeyPoint; score: number }>();
  for (const c of candidates) {
    const old = best.get(c.norm);
    if (!old || c.score > old.score) best.set(c.norm, c);
  }
  return [...best.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((c) => c.kp);
}

export function extractRisks(messages: Message[], limit = 3): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const msg of [...messages].reverse()) {
    if (msg.type !== 'text' || !msg.text) continue;
    for (const clause of splitClauses(msg.text)) {
      if (!URGENT_RE.test(clause) && !/(压力|担心|紧张|着急|熬夜|太累)/.test(clause)) continue;
      const clean = truncate(clause, 76);
      const norm = normalizeForDedupe(clean);
      if (norm.length < 4 || seen.has(norm)) continue;
      seen.add(norm);
      out.push(clean);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function extractNewContent(messages: Message[], prevMessages: Message[], isBaseline: boolean): string[] {
  const out: string[] = [];
  const prevText = prevMessages.map((m) => m.text).join('\n');
  const prevTokens = new Set(prevMessages.flatMap((m) => tokenize(m.text)));
  if (!isBaseline && prevMessages.length > 0) {
    const newWords: { word: string; count: number }[] = [];
    const counts = new Map<string, number>();
    for (const m of messages) {
      if (m.type !== 'text') continue;
      for (const tok of tokenize(m.text)) {
        if (!prevTokens.has(tok) && !prevText.includes(tok) && tok.length >= 2) counts.set(tok, (counts.get(tok) || 0) + 1);
      }
    }
    for (const [word, count] of counts.entries()) {
      if (count >= 1 && word.length >= 2) newWords.push({ word, count });
    }
    newWords.sort((a, b) => b.count - a.count || b.word.length - a.word.length);
    const picked = newWords.slice(0, 4).map((w) => w.word);
    if (picked.length > 0) out.push(`新聊到的话题：${picked.join('、')}`);
  }
  const newSignals: string[] = [];
  for (const m of messages) {
    if (m.type !== 'text' || !NEW_RE.test(m.text)) continue;
    const clause = splitClauses(m.text)[0] || m.text;
    if (clause.length >= 8) newSignals.push(truncate(clause, 52));
    if (newSignals.length >= 2) break;
  }
  for (const s of newSignals) if (!out.some((o) => o.includes(s))) out.push(`新情况：${s}`);
  if (out.length === 0) {
    out.push(isBaseline ? '这是第一次总结，暂时没有可以对比的上一期。' : '和上期相比，没有发现新的话题。');
  }
  return out.slice(0, 4);
}

export function extractHighlights(messages: Message[], limit = 4): Highlight[] {
  const scored: { h: Highlight; score: number; cat: string; norm: string }[] = [];
  for (const msg of messages) {
    if (msg.type !== 'text' || !msg.text || isLowSignal(msg.text)) continue;
    const text = cleanText(msg.text).replace(/\s+/g, ' ');
    if (text.length < 8 || text.length > 180) continue;
    const hits = countMatches(text, HIGHLIGHT_RE);
    const sentiment = messageSentiment(text);
    const cat = URGENT_RE.test(text)
      ? '风险提醒'
      : DECISION_RE.test(text)
        ? '重要决定'
        : FEEDBACK_RE.test(text)
          ? '客户原话'
          : sentimentBucket(sentiment) === 'positive' && /(辛苦|感谢|加油|休息|等你好消息|开心|放心)/.test(text)
            ? '温暖的话'
            : '值得记住的话';
    let score = hits * 2 + Math.abs(sentiment) * 3 + Math.min(text.length, 80) / 50;
    if (cat === '温暖的话') score += 2.5;
    if (cat === '重要决定') score += 1.8;
    if (cellIsLow(text)) score -= 1;
    if (score < 4.5) continue;
    const h: Highlight = {
      title: cat,
      text: truncate(text, 110),
      messageId: msg.id,
      senderName: msg.senderName,
      timestamp: msg.timestamp,
      tag: cat,
    };
    scored.push({ h, score, cat, norm: normalizeForDedupe(text).slice(0, 18) });
  }
  scored.sort((a, b) => b.score - a.score);
  const picked: Highlight[] = [];
  const usedCats = new Map<string, number>();
  for (const s of scored) {
    if (picked.length >= limit) break;
    if (picked.some((p) => normalizeForDedupe(p.text).slice(0, 18) === s.norm)) continue;
    if ((usedCats.get(s.cat) || 0) >= 2) continue;
    picked.push(s.h);
    usedCats.set(s.cat, (usedCats.get(s.cat) || 0) + 1);
  }
  return picked;
}

function cellIsLow(text: string): boolean {
  return /^(好|收到|可以|行|嗯|谢谢|哈哈|辛苦了)[。！!~～]*$/.test(text);
}

export function topProject(messages: Message[]): string {
  const t = buildTopics(messages)[0];
  return t?.name || '日常协作';
}

export { toDateKey };
