import type { Chat, Message, QAEntry } from '../../shared/types';
import { speakerRoleTag } from '../../shared/speakerRules';
import { SCOPE_STOPWORDS, TOPIC_DEFS } from './lexicon';
import { tokenize } from './analytics';

const QUERY_STOP = new Set([
  ...SCOPE_STOPWORDS,
  '值得', '跟进', '三件', '主要', '重要', '变化', '趋势', '发生', '帮忙', '看看', '里面', '事情',
  '方面', '问题', '一下', '一些', '哪些事', '有哪些', '是什么', '有没有', '是不是', '多少', '几个',
  '怎样', '怎么办', '做了', '说过', '聊过', '提到过', '内容中', '记录中', '对话中', '给到', '给我',
  '整理', '梳理', '汇总', '概括', '摘要', '重点', '要点', '最新', '以前', '之前', '当时', '具体',
]);

export interface RetrievalScope {
  start: number;
  end: number;
  chatIds: string[] | null;
  chatNameById?: Map<string, string>;
}

export interface RetrievalResult {
  sources: Message[];
  matchedCount: number;
  terms: string[];
  fallback: boolean;
  totalInScope: number;
}

export function extractQueryTerms(question: string, chats: Chat[] = []): string[] {
  let cleaned = question.toLowerCase().trim();
  // Remove temporal / conversational phrasing so it does not dominate term matching.
  cleaned = cleaned.replace(/(这个月|本月|这周|本周|今年|去年|最近|前几天|这段时间|期间|关于|帮我|请问|查一下|找一下|总结一下|分析一下|有哪些|有没有|是什么|怎么样|还没|没有完成|未完成)/g, ' ');
  const terms = new Set<string>();
  for (const tok of tokenize(cleaned)) {
    if (tok.length < 2 || QUERY_STOP.has(tok)) continue;
    terms.add(tok);
  }
  for (const def of TOPIC_DEFS) {
    for (const term of def.terms) {
      if (term.length >= 2 && question.toLowerCase().includes(term.toLowerCase())) terms.add(term.toLowerCase());
    }
  }
  for (const chat of chats) {
    if (chat.name.length >= 2 && question.includes(chat.name)) terms.add(chat.name.toLowerCase());
    for (const part of chat.name.split(/[\s·\-—]+/)) {
      if (part.length >= 2 && question.includes(part)) terms.add(part.toLowerCase());
    }
  }
  return [...terms].sort((a, b) => b.length - a.length).slice(0, 14);
}

function containsTerm(textLower: string, term: string): boolean {
  return textLower.includes(term.toLowerCase());
}

export function retrieveMessages(
  allMessages: Message[],
  question: string,
  scope: RetrievalScope,
  chats: Chat[] = [],
  topK = 12,
): RetrievalResult {
  const nameById = scope.chatNameById || new Map(chats.map((c) => [c.id, c.name]));
  const selectedIds = scope.chatIds === null ? null : new Set(scope.chatIds);
  const inScope = allMessages.filter(
    (m) =>
      m.timestamp >= scope.start &&
      m.timestamp < scope.end &&
      (!selectedIds || selectedIds.has(m.chatId)) &&
      m.type !== 'system',
  );
  const terms = extractQueryTerms(question, chats);
  if (inScope.length === 0) {
    return { sources: [], matchedCount: 0, terms, fallback: false, totalInScope: 0 };
  }
  const specialized = [...terms].filter((t) => /风险|延期|阻塞|反馈|客户|设计|上线|发布|情绪|趋势|待办|承诺|答应|进度|决策|性能|测试|合同|访谈|调研|复盘/.test(t));
  const asksCommitment = /(承诺|答应|待办|没完成|未完成|还没|遗留|跟进|该做|要做|截止)/.test(question);
  const asksOutcome = /(完成|上线|交付|搞定|进展|结果)/.test(question);
  const taskLikeRE = /(需要|待|记得|负责|之前|前把|前交|前给|截止|安排|跟进|发我|给我|修复|交付|确认|评审|上线|提交|完成|准备|更新|整理|同步|收口)/;
  const outcomeLikeRE = /(已完成|完成了|已上线|已修|已交付|已通过|已定稿|定稿了|通过了|搞定了|清零|上线了|已确认)/;
  const scored: { msg: Message; score: number }[] = [];
  for (const msg of inScope) {
    const hay = `${msg.text || ''} ${msg.mediaName || ''} ${msg.quotedText || ''} ${msg.senderName || ''}`.toLowerCase();
    let score = 0;
    let matchedTerms = 0;
    for (const term of terms) {
      if (containsTerm(hay, term)) {
        matchedTerms += 1;
        const isSpecial = specialized.includes(term);
        score += (isSpecial ? 2.8 : 1.8) + Math.min(1, term.length / 8);
        if (msg.type === 'text') score += 0.4;
      }
    }
    if (matchedTerms === 0) continue;
    // Consecutive query tokens appearing near each other signal a more coherent hit.
    if (terms.length >= 2) {
      let pairBonus = 0;
      for (let i = 0; i < terms.length - 1; i += 1) {
        if (containsTerm(hay, terms[i]) && containsTerm(hay, terms[i + 1])) pairBonus += 0.8;
      }
      score += Math.min(1.6, pairBonus);
    }
    if (/(哪些人|谁|谁在|谁跟)/.test(question) && msg.senderName) score += 0.1;
    if (/(风险|问题|阻塞|延期|卡住|故障)/.test(question) && /(风险|延期|阻塞|卡住|来不及|故障|问题|回滚|投诉)/.test(msg.text)) score += 1.3;
    if (/(待办|承诺|答应|完成|负责|跟进|截止)/.test(question) && /(要|需要|负责|之前|截止|完成|记得|计划|安排|跟进|前把|前交|前给)/.test(msg.text)) score += 1.0;
    if (askedCommitmentBoost(asksCommitment, asksOutcome, hay, taskLikeRE, outcomeLikeRE)) {
      if (asksCommitment) score += taskLikeRE.test(hay) ? (outcomeLikeRE.test(hay) ? 0.3 : 2.1) : 0;
      if (asksOutcome) score += outcomeLikeRE.test(hay) ? 1.8 : 0;
    }
    if (/(心情|情绪|氛围|关系|态度|温度|压力)/.test(question) && /(感谢|辛苦|开心|喜欢|担心|焦虑|压力|生气|失望|抱歉|加油|辛苦|别太累)/.test(msg.text)) score += 1.2;
    score += Math.max(0, 1 - (scope.end - msg.timestamp) / Math.max(1, scope.end - scope.start)) * 0.18;
    if (msg.text.trim().length < 3) score -= 0.5;
    scored.push({ msg, score });
  }
  scored.sort((a, b) => b.score - a.score || b.msg.timestamp - a.msg.timestamp);
  let picked = scored.slice(0, topK).map((s) => s.msg);
  let fallback = false;
  if (picked.length === 0) {
    fallback = true;
    picked = [...inScope].sort((a, b) => b.timestamp - a.timestamp).slice(0, Math.min(topK, 8));
  }
  // Present sources in chronological order; keep the chronological slice readable.
  picked = picked.sort((a, b) => a.timestamp - b.timestamp);
  return { sources: picked, matchedCount: scored.length, terms, fallback, totalInScope: inScope.length };
}

function askedCommitmentBoost(
  asksCommitment: boolean,
  asksOutcome: boolean,
  hay: string,
  taskLikeRE: RegExp,
  outcomeLikeRE: RegExp,
): boolean {
  return (asksCommitment && taskLikeRE.test(hay)) || (asksOutcome && outcomeLikeRE.test(hay));
}

function bestSentence(msg: Message, terms: string[]): string {
  const clauses = (msg.text || msg.mediaName || '').split(/[。！？!?\n；;]+/).map((s) => s.trim()).filter(Boolean);
  if (clauses.length === 0) return '';
  let best = clauses[0];
  let bestScore = -1;
  for (const clause of clauses) {
    const lower = clause.toLowerCase();
    const score = terms.reduce((s, t) => s + (lower.includes(t) ? 1 : 0), 0);
    if (score > bestScore) {
      best = clause;
      bestScore = score;
    }
  }
  return best.length > 92 ? `${best.slice(0, 91)}…` : best;
}

export function localAnswer(
  question: string,
  retrieval: RetrievalResult,
  allMessages: Message[],
  scopeName: string,
  scopeLabel: string,
  chats: Chat[],
): Pick<QAEntry, 'answer' | 'citedMessageIds' | 'followUps'> {
  const { sources, terms, fallback, matchedCount, totalInScope } = retrieval;
  if (sources.length === 0) {
    return {
      answer: `在「${scopeName}」这段时间的聊天里，没有找到相关记录。\n\n你可以换一个更具体或更宽泛的说法，调整日期，或者把聊天范围改成「所有聊天」。`,
      citedMessageIds: [],
      followUps: ['这个月有哪些重要的工作进展？', '最近客户反馈里有哪些需要跟进的事？', '本周有哪些还没完成的事？'],
    };
  }
  const nameById = new Map(chats.map((c) => [c.id, c.name]));
  const top = sources.slice(0, 6);
  const lines = top.map((m) => {
    const dt = new Date(m.timestamp);
    const ts = `${dt.getMonth() + 1}月${dt.getDate()}日`;
    const chatName = nameById.get(m.chatId) || '';
    const typeName = { image: '图片', voice: '语音', video: '视频', file: '文件', sticker: '表情', link: '链接', location: '位置', system: '系统消息', other: '其他' }[m.type as string] || '其他';
    const snippet = bestSentence(m, terms) || `[${typeName}]`;
    return `• ${ts} · ${m.senderName}${chatName ? `（${chatName}）` : ''}：${snippet}`;
  });
  const lead = fallback
    ? `没有找到和问题直接相关的内容。下面是「${scopeName}」里最近的 ${top.length} 条消息，供你参考：`
    : `在「${scopeName}」的 ${totalInScope} 条消息里，找到 ${matchedCount} 条与${terms.slice(0, 4).map((t) => `「${t}」`).join('、') || '这个问题'}相关的记录。下面是其中 ${top.length} 条：`;
  const tail = fallback
    ? '这是本地查找，只能帮你找到相关原文，不会把多条消息放在一起总结。设置 DeepSeek 后，可以让我根据这些内容来回答。'
    : '以上是找到的原话。你可以继续追问，或者换一个说法再找。';
  return {
    answer: `${lead}\n\n${lines.join('\n')}\n\n${tail}`,
    citedMessageIds: top.map((m) => m.id),
    followUps: [
      '把这些记录按时间顺序排一下',
      '这些记录里有哪些还没做完的事？',
      '还有哪些相关的人或聊天可以一起看？',
    ],
  };
}

export function sourcesAsPrompt(
  sources: Message[],
  chatNameById: Map<string, string>,
): { text: string; indexToId: Map<number, string> } {
  const indexToId = new Map<number, string>();
  const lines = sources.map((m, i) => {
    const n = i + 1;
    indexToId.set(n, m.id);
    const d = new Date(m.timestamp);
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const chat = chatNameById.get(m.chatId) || '未知会话';
    const content = m.type === 'text' ? m.text : `[${m.type}] ${m.mediaName || m.text || ''}`;
    const tag = speakerRoleTag(m);
    const speaker = tag === '【系统】' ? tag : `${tag}${m.senderName}`;
    return `[${n}] ${stamp} | ${chat} | ${speaker} | ${content}`;
  });
  return { text: lines.join('\n'), indexToId };
}
