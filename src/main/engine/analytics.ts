import type { Message, SentimentSummary, TopicWeight } from '../../shared/types';
import {
  CARE_TERMS,
  NEGATIVE_TERMS,
  POSITIVE_TERMS,
  STOPWORDS,
  TOPIC_DEFS,
} from './lexicon';
import { toDateKey } from '../../shared/periods';

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function round(value: number, digits = 0): number {
  const p = 10 ** digits;
  return Math.round(value * p) / p;
}

const positiveRegex = new RegExp(
  [...POSITIVE_TERMS].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|'),
  'gi',
);
const negativeRegex = new RegExp(
  [...NEGATIVE_TERMS].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|'),
  'gi',
);
const careRegex = new RegExp( CARE_TERMS.map(escapeRegExp).join('|'), 'gi');
const MEDIA_PLACEHOLDER_RE = /^\[(?:图片|表情|动画表情|语音|视频|文件|位置|链接|转账|红包|系统消息|通话|联系人|卡片消息|消息类型|文字消息)[^\]]*\]/;

/**
 * Sentiment is deliberately a transparent local keyword estimate, not an AI
 * judgement. Media messages only carry a "[图片]" placeholder, so including
 * them would make every media-heavy chat look overwhelmingly "neutral".
 */
function sentimentTextMessages(messages: Message[]): Message[] {
  return messages.filter((m) => m.type === 'text' && !!m.text && !MEDIA_PLACEHOLDER_RE.test(m.text.trim()));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function countMatches(text: string, re: RegExp): number {
  re.lastIndex = 0;
  const m = text.match(re);
  return m ? m.length : 0;
}

export function messageSentiment(text: string): number {
  if (!text) return 0;
  const normalized = text
    .replace(/没(?:什么)?问题/g, '好的可以')
    .replace(/不麻烦/g, '方便的')
    .replace(/别担心/g, '放心吧')
    .replace(/不着急/g, '慢慢来')
    .replace(/不太?开心/g, '难过')
    .replace(/不太?喜欢/g, '讨厌')
    .replace(/不太?舒服/g, '难受');
  const pos = countMatches(normalized, positiveRegex);
  const neg = countMatches(normalized, negativeRegex);
  if (pos === 0 && neg === 0) {
    const exclam = (normalized.match(/[!！~～]/g) || []).length;
    return exclam > 0 ? 0.05 : 0;
  }
  const raw = (pos - neg) / (pos + neg + 1.6);
  return clamp(raw, -1, 1);
}

export function sentimentBucket(score: number): 'positive' | 'neutral' | 'negative' {
  if (score > 0.12) return 'positive';
  if (score < -0.12) return 'negative';
  return 'neutral';
}

export function averageSentiment(messages: Message[]): number {
  const relevant = sentimentTextMessages(messages);
  if (relevant.length === 0) return 0;
  return relevant.reduce((sum, m) => sum + messageSentiment(m.text), 0) / relevant.length;
}

export function temperatureFromMessages(messages: Message[]): number {
  return Math.round(clamp(50 + averageSentiment(messages) * 52, 0, 100));
}

export function buildSentimentSummary(
  messages: Message[],
  previousMessages: Message[],
  periodStart: number,
  periodEnd: number,
): SentimentSummary {
  const relevant = sentimentTextMessages(messages);
  let positive = 0;
  let neutral = 0;
  let negative = 0;
  let scoreSum = 0;
  let careHits = 0;
  for (const m of relevant) {
    const s = messageSentiment(m.text);
    scoreSum += s;
    const b = sentimentBucket(s);
    if (b === 'positive') positive += 1;
    else if (b === 'negative') negative += 1;
    else neutral += 1;
    careHits += countMatches(m.text, careRegex);
  }
  const total = Math.max(1, relevant.length);
  const temperature = relevant.length === 0 ? 50 : Math.round(clamp(50 + (scoreSum / relevant.length) * 52, 0, 100));
  const previousTemperature =
    sentimentTextMessages(previousMessages).length > 0
      ? temperatureFromMessages(previousMessages)
      : undefined;
  const warmth = Math.round(clamp((positive / total) * 100 + Math.min(15, careHits * 3), 0, 100));
  const stress = Math.round(clamp((negative / total) * 100 + Math.min(20, countRiskHits(relevant) * 5), 0, 100));
  let toneLabel = '平稳务实';
  if (temperature >= 80) toneLabel = '积极热络';
  else if (temperature >= 64) toneLabel = '温和顺畅';
  else if (temperature >= 48) toneLabel = '平稳务实';
  else if (temperature >= 34) toneLabel = '略有压力';
  else toneLabel = '需要关注';

  const delta = previousTemperature == null ? 0 : temperature - previousTemperature;
  let note: string;
  if (relevant.length === 0) note = '本期没有可供分析的文本消息。';
  else if (delta >= 5) note = `情绪温度较上期上升 ${delta} 点，积极表达与协作信号增多。`;
  else if (delta <= -5) note = `情绪温度较上期下降 ${Math.abs(delta)} 点，压力与风险措辞值得留意。`;
  else if (negative / total >= 0.25) note = '整体平稳，但负面/压力表达占比偏高，建议先处理阻塞事项。';
  else note = '情绪整体平稳，沟通以务实推进为主。';

  const daily = buildDailySeries(messages, periodStart, periodEnd);
  return {
    positive: Math.round((positive / total) * 100),
    neutral: Math.round((neutral / total) * 100),
    negative: Math.round((negative / total) * 100),
    temperature,
    previousTemperature,
    warmth,
    stress,
    toneLabel,
    note,
    daily: daily.map((d) => ({ date: d.date, value: d.temperature, volume: d.count })),
  };
}

export function countRiskHits(messages: Message[]): number {
  const re = /(风险|延期|阻塞|卡住|来不及|回滚|故障|紧急|投诉|重复消费|压力|担心|没搞定)/g;
  return messages.reduce((sum, m) => sum + countMatches(m.text, re), 0);
}

export function buildDailySeries(
  messages: Message[],
  start: number,
  end: number,
): { date: string; count: number; temperature: number }[] {
  const byDay = new Map<string, Message[]>();
  for (const m of messages) {
    if (m.timestamp < start || m.timestamp >= end) continue;
    const key = toDateKey(m.timestamp);
    const list = byDay.get(key);
    if (list) list.push(m);
    else byDay.set(key, [m]);
  }
  const out: { date: string; count: number; temperature: number }[] = [];
  const cursor = new Date(start);
  cursor.setHours(0, 0, 0, 0);
  let guard = 0;
  while (cursor.getTime() < end && guard < 800) {
    const key = toDateKey(cursor);
    const list = byDay.get(key) || [];
    out.push({
      date: key,
      count: list.length,
      temperature: list.length ? temperatureFromMessages(list) : 50,
    });
    cursor.setDate(cursor.getDate() + 1);
    guard += 1;
  }
  return out;
}

export function buildTopics(messages: Message[]): TopicWeight[] {
  const textMessages = messages.filter((m) => m.type !== 'system' && m.text);
  const counts = TOPIC_DEFS.map((def) => ({ def, count: 0 }));
  for (const m of textMessages) {
    const lower = m.text.toLowerCase();
    for (const item of counts) {
      if (item.def.terms.some((term) => lower.includes(term.toLowerCase()))) {
        item.count += 1;
      }
    }
  }
  const total = counts.reduce((sum, c) => sum + c.count, 0);
  if (total === 0) return [];
  return counts
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count)
    .map((c) => ({
      name: c.def.name,
      color: c.def.color,
      count: c.count,
      weight: Math.round((c.count / total) * 1000) / 10,
      terms: c.def.terms,
    }));
}

let segmenter: Intl.Segmenter | null = null;
function getSegmenter(): Intl.Segmenter {
  if (!segmenter) segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
  return segmenter;
}

export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  for (const part of getSegmenter().segment(text)) {
    if (!part.isWordLike) continue;
    const token = part.segment.trim().toLowerCase();
    if (token.length < 2) continue;
    if (/^\d+$/.test(token)) continue;
    if (STOPWORDS.has(token)) continue;
    tokens.push(token);
  }
  return tokens;
}

export function extractKeywords(messages: Message[], limit = 14): { word: string; count: number }[] {
  const counts = new Map<string, number>();
  const lowerTexts = messages
    .filter((m) => m.type !== 'system' && m.text)
    .map((m) => m.text.toLowerCase());
  for (const text of lowerTexts) {
    for (const token of tokenize(text)) {
      if (token.length > 8) continue;
      counts.set(token, (counts.get(token) || 0) + 1);
    }
  }
  // Domain terms carry more meaning than accidental segmenter output.
  for (const def of TOPIC_DEFS) {
    for (const term of def.terms) {
      const lower = term.toLowerCase();
      if (lower.length < 2) continue;
      let c = 0;
      for (const text of lowerTexts) {
        if (text.includes(lower)) c += 1;
      }
      if (c > 0) counts.set(term, Math.max(counts.get(term) || 0, c + 1));
    }
  }
  return [...counts.entries()]
    .filter(([word, count]) => count >= 2 || /^[a-z]{2,}$/i.test(word) || word.length >= 3)
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, limit)
    .map(([word, count]) => ({ word, count }));
}

export function countTypes(messages: Message[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of messages) out[m.type] = (out[m.type] || 0) + 1;
  return out;
}

export function formatDuration(seconds?: number): string {
  if (!seconds && seconds !== 0) return '';
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function percent(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 100);
}

export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
