import type { Chat, PeriodType, Report, Workspace } from './types';

export const PERIOD_TYPES: { value: PeriodType; label: string; short: string }[] = [
  { value: 'day', label: '日报', short: '日' },
  { value: 'week', label: '周报', short: '周' },
  { value: 'month', label: '月报', short: '月' },
  { value: 'year', label: '年报', short: '年' },
  { value: 'custom', label: '自定义', short: '自定' },
];

export const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function toDateKey(input: number | Date): string {
  const d = input instanceof Date ? input : new Date(input);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function fromDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

export function startOfDay(ts: number | Date): number {
  const d = ts instanceof Date ? new Date(ts.getTime()) : new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function endOfDay(ts: number | Date): number {
  const d = ts instanceof Date ? new Date(ts.getTime()) : new Date(ts);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

export function addDaysKey(key: string, days: number): string {
  const d = fromDateKey(key);
  d.setDate(d.getDate() + days);
  return toDateKey(d);
}

export function startOfWeek(ts: number | Date): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  const offset = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - offset);
  return d.getTime();
}

export function startOfMonth(ts: number | Date): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0).getTime();
}

export function startOfYear(ts: number | Date): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), 0, 1, 0, 0, 0, 0).getTime();
}

export function isoWeekInfo(ts: number | Date): { year: number; week: number } {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const week1 = new Date(d.getFullYear(), 0, 4);
  const week = 1 + Math.round(((d.getTime() - week1.getTime()) / 86400000 - 3 + ((week1.getDay() + 6) % 7)) / 7);
  return { year: d.getFullYear(), week };
}

export interface PeriodInfo {
  type: PeriodType;
  key: string;
  start: number;
  end: number; // exclusive
  anchorDate: string;
  customStart: string;
  customEnd: string;
  label: string;
  shortLabel: string;
  titlePrefix: string;
}

function fmtMD(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function fmtYMD(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

export function resolvePeriod(
  type: PeriodType,
  opts: { anchorDate?: string; customStart?: string; customEnd?: string } = {},
): PeriodInfo {
  const todayKey = toDateKey(Date.now());
  let anchorDate = opts.anchorDate || todayKey;
  const anchor = fromDateKey(anchorDate);
  let start: number;
  let end: number;
  let key: string;
  let label: string;
  let shortLabel: string;
  let titlePrefix: string;
  let customStart = opts.customStart || anchorDate;
  let customEnd = opts.customEnd || anchorDate;

  if (type === 'day') {
    start = startOfDay(anchor);
    const d = new Date(start);
    d.setDate(d.getDate() + 1);
    end = d.getTime();
    key = toDateKey(start);
    label = `${fmtYMD(start)} · ${WEEKDAYS[new Date(start).getDay()]}`;
    shortLabel = `${fmtMD(start)} ${WEEKDAYS[new Date(start).getDay()]}`;
    titlePrefix = '今日简报';
  } else if (type === 'week') {
    start = startOfWeek(anchor);
    const e = new Date(start);
    e.setDate(e.getDate() + 7);
    end = e.getTime();
    const w = isoWeekInfo(start);
    key = `${w.year}-W${pad2(w.week)}`;
    const s = new Date(start);
    const last = new Date(end - 1);
    label = `${fmtYMD(start)} – ${s.getFullYear() === last.getFullYear() ? fmtMD(end - 1) : fmtYMD(end - 1)}`;
    shortLabel = `第 ${w.week} 周 · ${fmtMD(start)} – ${fmtMD(end - 1)}`;
    titlePrefix = '本周简报';
  } else if (type === 'month') {
    start = startOfMonth(anchor);
    const s = new Date(start);
    end = new Date(s.getFullYear(), s.getMonth() + 1, 1, 0, 0, 0, 0).getTime();
    key = `${s.getFullYear()}-${pad2(s.getMonth() + 1)}`;
    label = `${s.getFullYear()}年${s.getMonth() + 1}月`;
    shortLabel = label;
    titlePrefix = '本月简报';
  } else if (type === 'year') {
    start = startOfYear(anchor);
    const s = new Date(start);
    end = new Date(s.getFullYear() + 1, 0, 1, 0, 0, 0, 0).getTime();
    key = `${s.getFullYear()}`;
    label = `${s.getFullYear()}年`;
    shortLabel = label;
    titlePrefix = '年度简报';
  } else {
    if (fromDateKey(customStart).getTime() > fromDateKey(customEnd).getTime()) {
      [customStart, customEnd] = [customEnd, customStart];
    }
    start = fromDateKey(customStart).getTime();
    const e = fromDateKey(customEnd);
    e.setDate(e.getDate() + 1);
    end = e.getTime();
    key = `custom:${customStart.replaceAll('-', '')}-${customEnd.replaceAll('-', '')}`;
    label = `${fmtYMD(start)} – ${fmtYMD(end - 1)}`;
    shortLabel = `${fmtMD(start)} – ${fmtMD(end - 1)}`;
    titlePrefix = '自定义简报';
    anchorDate = customEnd;
  }

  return { type, key, start, end, anchorDate, customStart, customEnd, label, shortLabel, titlePrefix };
}

export function shiftPeriod(
  period: PeriodInfo,
  delta: number,
): { anchorDate?: string; customStart?: string; customEnd?: string } {
  const d = fromDateKey(period.anchorDate);
  if (period.type === 'day') {
    d.setDate(d.getDate() + delta);
    return { anchorDate: toDateKey(d) };
  }
  if (period.type === 'week') {
    d.setDate(d.getDate() + 7 * delta);
    return { anchorDate: toDateKey(d) };
  }
  if (period.type === 'month') {
    d.setDate(1);
    d.setMonth(d.getMonth() + delta);
    return { anchorDate: toDateKey(d) };
  }
  if (period.type === 'year') {
    d.setFullYear(d.getFullYear() + delta, 0, 1);
    return { anchorDate: toDateKey(d) };
  }
  const s = fromDateKey(period.customStart);
  const e = fromDateKey(period.customEnd);
  const span = Math.max(1, Math.round((e.getTime() - s.getTime()) / 86400000) + 1);
  s.setDate(s.getDate() + span * delta);
  e.setDate(e.getDate() + span * delta);
  return { anchorDate: toDateKey(e), customStart: toDateKey(s), customEnd: toDateKey(e) };
}

export function previousPeriod(period: PeriodInfo): { start: number; end: number } {
  const span = period.end - period.start;
  if (period.type === 'month') {
    const s = new Date(period.start);
    const prevStart = new Date(s.getFullYear(), s.getMonth() - 1, 1, 0, 0, 0, 0).getTime();
    return { start: prevStart, end: period.start };
  }
  if (period.type === 'year') {
    const s = new Date(period.start);
    return { start: new Date(s.getFullYear() - 1, 0, 1).getTime(), end: period.start };
  }
  return { start: period.start - span, end: period.start };
}

export function nextPeriod(period: PeriodInfo): { start: number; end: number } {
  if (period.type === 'month') {
    const s = new Date(period.end);
    return { start: period.end, end: new Date(s.getFullYear(), s.getMonth() + 1, 1).getTime() };
  }
  if (period.type === 'year') {
    const s = new Date(period.end);
    return { start: period.end, end: new Date(s.getFullYear() + 1, 0, 1).getTime() };
  }
  const span = period.end - period.start;
  return { start: period.end, end: period.end + span };
}

export function periodLabelFor(type: PeriodType, start: number, end: number): string {
  const d = new Date(start);
  if (type === 'day') return fmtYMD(start);
  if (type === 'month') return `${d.getFullYear()}年${d.getMonth() + 1}月`;
  if (type === 'year') return `${d.getFullYear()}年`;
  if (type === 'week') {
    const s = new Date(start);
    const e = new Date(end - 1);
    return `${fmtYMD(start)} – ${s.getFullYear() === e.getFullYear() ? fmtMD(end - 1) : fmtYMD(end - 1)}`;
  }
  return `${fmtYMD(start)} – ${fmtYMD(end - 1)}`;
}

export interface ScopeChoice {
  key: string;
  label: string;
  chatIds: string[] | null;
}

export function resolveScope(scopeKey: string, chats: Chat[]): ScopeChoice {
  if (scopeKey === 'all') return { key: 'all', label: '所有聊天', chatIds: null };
  if (scopeKey === 'work') {
    const ids = chats.filter((c) => c.category === 'work').map((c) => c.id);
    return { key: 'work', label: '工作聊天', chatIds: ids };
  }
  if (scopeKey === 'personal') {
    const ids = chats.filter((c) => c.category === 'personal').map((c) => c.id);
    return { key: 'personal', label: '私人聊天', chatIds: ids };
  }
  if (scopeKey.startsWith('chat:')) {
    const id = scopeKey.slice(5);
    const chat = chats.find((c) => c.id === id);
    return { key: scopeKey, label: chat?.name || '指定会话', chatIds: [id] };
  }
  return { key: 'all', label: '所有聊天', chatIds: null };
}

export function scopeOptions(chats: Chat[]): ScopeChoice[] {
  return [
    { key: 'all', label: '所有聊天', chatIds: null },
    { key: 'work', label: '工作聊天', chatIds: chats.filter((c) => c.category === 'work').map((c) => c.id) },
    { key: 'personal', label: '私人聊天', chatIds: chats.filter((c) => c.category === 'personal').map((c) => c.id) },
    ...chats.map((c) => ({ key: `chat:${c.id}`, label: c.name, chatIds: [c.id] })),
  ];
}

export function findReport(
  reports: Report[],
  periodKey: string,
  scopeKey: string,
): Report | undefined {
  return reports
    .filter((r) => r.periodKey === periodKey && r.scopeKey === scopeKey)
    .sort((a, b) => b.generatedAt - a.generatedAt)[0];
}

export function localDayKey(ts: number): string {
  return toDateKey(ts);
}

export function weekdayName(ts: number): string {
  return WEEKDAYS[new Date(ts).getDay()];
}

export function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatDateTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${formatTime(ts)}`;
}

export function formatFullDateTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatRelativeDay(ts: number, now = Date.now()): string {
  const today = startOfDay(now);
  const target = startOfDay(ts);
  const diff = Math.round((today - target) / 86400000);
  if (diff === 0) return '今天';
  if (diff === 1) return '昨天';
  if (diff === 2) return '前天';
  if (diff > 0 && diff < 7) return `${diff} 天前`;
  return `${new Date(ts).getMonth() + 1}月${new Date(ts).getDate()}日`;
}

export function formatRange(start: number, end: number): string {
  return `${fmtYMD(start)} – ${fmtYMD(end - 1)}`;
}

export function formatShortMonthDay(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function formatRelativeTime(ts: number, now = Date.now()): string {
  const diff = Math.max(0, now - ts);
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return formatDateTime(ts).split(' ')[0];
}

export function overlapDurationDays(start: number, end: number): number {
  return Math.max(1, Math.round((end - start) / 86400000));
}

export function reportFreshness(report: Report, messages: { timestamp: number; chatId: string }[]): number {
  return messages.filter(
    (m) => m.timestamp >= report.start && m.timestamp < report.end && m.timestamp > report.sourceMaxTs && report.chatIds.includes(m.chatId),
  ).length;
}
