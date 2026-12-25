import type { Message } from './types';

export const facets = {
  background: '个人背景与经历',
  work: '工作、学习与技能',
  likes: '兴趣与偏好',
  boundaries: '忌口、雷区与边界',
  routine: '生活习惯与作息',
  goals: '目标与计划',
  commitments: '约定与承诺',
  values: '看重的事与相处需求',
  communication: '沟通与表达',
  changes: '近况与变化',
} as const;
export type Facet = keyof typeof facets;
export const facetKeys = Object.keys(facets) as Facet[];
export interface PersonKey { chatId: string; memberId: string | null }
export interface PersonFinding { facet: Facet; title: string; detail: string; evidenceIds: string[] }
export interface PersonDeepPoint {
  title: string;
  detail: string;
  evidenceIds: string[];
  /** True when this point is carried forward from a previous detailed profile. */
  carried?: boolean;
}
export interface PersonDeepSection {
  facet: Facet;
  overview: string;
  points: PersonDeepPoint[];
}
export interface PersonDeepTimelineItem {
  period: string;
  change: string;
  evidenceIds: string[];
}
/** A separate, full-history profile. It is a snapshot and does not replace the short findings. */
export interface PersonDeepProfile {
  generatedAt: number;
  provider: 'deepseek' | 'ollama';
  model: string;
  sourceCount: number;
  textCount: number;
  sampleCount: number;
  digestCount: number;
  coveredFrom?: number;
  coveredTo?: number;
  summary: string;
  sections: PersonDeepSection[];
  timeline: PersonDeepTimelineItem[];
  carriedFrom?: number;
  /** Added in 1.3.2: a separate AI pass on top of this deep profile. */
  personality?: PersonPersonalityProfile;
}
/** 荣格八维（八种认知功能）的中文名称与观察点。 */
export const jungFunctionDefs = {
  Te: { name: '外倾思维', focus: '规则、效率、结果与外部安排' },
  Ti: { name: '内倾思维', focus: '内部逻辑、原理与一致性' },
  Fe: { name: '外倾情感', focus: '关系氛围、他人感受与和谐' },
  Fi: { name: '内倾情感', focus: '个人价值、真诚、边界与好恶' },
  Se: { name: '外倾感觉', focus: '当下体验、行动、感官与直接尝试' },
  Si: { name: '内倾感觉', focus: '经验、惯例、记忆与稳定' },
  Ne: { name: '外倾直觉', focus: '新可能、联想、变化与点子' },
  Ni: { name: '内倾直觉', focus: '长期方向、隐含模式、意义与预感' },
} as const;
export type JungFunctionCode = keyof typeof jungFunctionDefs;
export const jungFunctionKeys = Object.keys(jungFunctionDefs) as JungFunctionCode[];
export type JungLevel = 'high' | 'mid' | 'low' | 'unclear';
export const jungLevelLabels: Record<JungLevel, string> = { high: '在聊天中很明显', mid: '能较稳定看到', low: '偶尔出现', unclear: '证据不足' };

export const jungDynamicDefs = {
  persona: { title: '人格面具：在关系里呈现的样子' },
  shadow: { title: '阴影：被压低或不愿承认的部分' },
  complex: { title: '情结与反复出现的主题' },
  growth: { title: '成长方向：个体化' },
} as const;
export type JungDynamicRole = keyof typeof jungDynamicDefs;
export const jungDynamicRoles = Object.keys(jungDynamicDefs) as JungDynamicRole[];

export const psychDimensionDefs = {
  emotion: { title: '情绪与情绪表达', focus: '常见的情绪基调、被什么触发、如何表达' },
  stress: { title: '压力与恢复', focus: '压力下会怎样、怎么缓过来、什么时候需要空间' },
  attachment: { title: '亲密、信任与冲突', focus: '如何靠近、信任、保持距离、处理分歧（不贴依恋类型标签）' },
  defense: { title: '保护自己的方式', focus: '常见自我保护方式：幽默、回避、讲道理、转移、反刍等' },
  decision: { title: '做决定与行动方式', focus: '靠什么做决定、怎么面对风险和不确定、行动节奏' },
  identity: { title: '自我认同与想成为的人', focus: '怎么看自己、在意什么、想成为谁、最怕被怎样看' },
} as const;
export type PsychDimensionKey = keyof typeof psychDimensionDefs;
export const psychDimensionKeys = Object.keys(psychDimensionDefs) as PsychDimensionKey[];

export interface PersonJungFunction {
  code: JungFunctionCode;
  /** 这段聊天中该功能被看见的程度：0=证据不足，1=偶尔，2–3=较稳定，4–5=很明显。不是能力分或心理测量分。 */
  strength: number;
  level: JungLevel;
  insight: string;
  evidenceIds: string[];
  /** 可以怎样观察、追问，或什么会推翻这个判断。 */
  watch: string;
}
export interface PersonJungDynamic {
  role: JungDynamicRole;
  insight: string;
  evidenceIds: string[];
  alternative: string;
}
export interface PersonJungProfile {
  summary: string;
  functions: PersonJungFunction[];
  typeHints: { label: string; reason: string }[];
  dynamics: PersonJungDynamic[];
  caveat: string;
}
export interface PersonNeed {
  name: string;
  description: string;
  when: string;
  evidenceIds: string[];
  support: string;
}
export interface PersonHumanisticProfile {
  summary: string;
  needs: PersonNeed[];
  selfWorth: string;
  growthDirection: string;
  supportiveStance: string[];
}
export interface PersonPsychDimension {
  key: PsychDimensionKey;
  insight: string;
  evidenceIds: string[];
  alternative: string;
  watch: string;
}
export interface PersonTraitItem {
  title: string;
  detail: string;
  evidenceIds: string[];
}
export interface PersonPsychologyProfile {
  summary: string;
  dimensions: PersonPsychDimension[];
  strengths: PersonTraitItem[];
  tensions: PersonTraitItem[];
}
export interface PersonPersonalityProfile {
  generatedAt: number;
  provider: 'deepseek' | 'ollama';
  model: string;
  deepGeneratedAt: number;
  confidence: 'low' | 'medium' | 'high';
  evidenceCount: number;
  summary: string;
  jung: PersonJungProfile;
  humanistic: PersonHumanisticProfile;
  psychology: PersonPsychologyProfile;
  guide: { do: string[]; avoid: string[]; questions: string[] };
  limits: string[];
}

export interface PersonPortrait extends PersonKey {
  note: string;
  analysis?: {
    generatedAt: number; provider: 'deepseek' | 'ollama'; model: string;
    sourceCount: number; sampleCount: number; items: PersonFinding[];
    /** Added in 1.3.1: user-triggered full-history detail; absent for older portraits. */
    deep?: PersonDeepProfile;
  };
}
export type PortraitAction = PersonKey & ({ action: 'generate' | 'clear' } | { action: 'note'; note: string });

export function samePerson(a: PersonKey, b: PersonKey) {
  return a.chatId === b.chatId && a.memberId === b.memberId;
}

// Unknown senders are deliberately excluded. null is reserved for the account owner.
export function speaker(m: Message): string | null | undefined {
  if (m.type === 'system') return undefined;
  if (m.isSelf === true) return null;
  if (m.isSelf !== false || typeof m.senderId !== 'string' || !m.senderId.trim() || m.senderId === 'unknown') return undefined;
  return m.senderId;
}
export function isSource(m: Message, target: PersonKey) {
  return m.chatId === target.chatId && speaker(m) === target.memberId;
}
export function usableText(m: Message) {
  return m.type === 'text' && !!m.text.trim() && !/^\s*(?:\[.+?\]$|转发(?:消息)?[：:]|合并转发|引用[：:]|>)/.test(m.text);
}

export function chatSpeakers(messages: Message[], chatId: string) {
  const groups = new Map<string | null, Message[]>();
  for (const m of messages) {
    if (m.chatId !== chatId) continue;
    const id = speaker(m);
    if (id === undefined) continue;
    const group = groups.get(id);
    if (group) group.push(m);
    else groups.set(id, [m]);
  }
  const peers = [...groups.keys()].filter((id): id is string => id !== null)
    .map(id => ({ id, name: groups.get(id)!.at(-1)!.senderName || '未命名成员', count: groups.get(id)!.length }))
    .sort((a, b) => b.count - a.count);
  return { groups, peers };
}

// Match the speaker's own statements. These are pointers into the transcript,
// never personality labels. Quoted text and other senders are not searched.
const clues: Record<Facet, RegExp> = {
  background: /我(?:叫|是[^不吗么？?]|来自|住在|出生|老家|毕业于|就读|以前在|家在|小时候|的生日|今年\d+岁)/,
  work: /我(?:现在|最近|这周|今天|一直|刚|正在|平时|在|要|的)?(?:在学|学会|工作|上班|实习|加班|读书|读研|读博|备考|考试|负责|项目|研究|专业|写论文|做实验|擅长|会用|开发|做设计|开会|出差)/,
  likes: /我(?:也|还|很|最|挺|特别|比较|超|更|真的|一直|平时|平常|好|非常|有点|蛮){0,3}(?:喜欢|偏爱|爱吃|爱喝|爱看|爱听|爱玩|爱去|热爱|感兴趣|想吃|想喝|想看|常去|的爱好)/,
  boundaries: /我(?:很|最|真的|特别|有点|也|一般|从来)?(?:不喜欢|不太喜欢|不想|讨厌|不能吃|吃不了|不吃|不喝|不爱|不接受|受不了|介意|害怕|过敏|忌口|对.{1,8}过敏|不希望)|(?:请|能不能|以后|麻烦你)别/,
  routine: /我(?:每天|平常|平时|习惯|经常|通常|每周|一般|总是|早上|晚上|周末|下班后|睡前|起床后|每次)/,
  goals: /我(?:们|最近|明年|今年|以后|将来|也|还|正在|现在|下周|已经|一直|的)?(?:想(?!吃|喝|看|你|他|她|问|说)|希望能|打算|决定|计划|准备|争取|目标|要去|要开始|想要)/,
  commitments: /我(?:来|答应|保证|承诺|说好|帮你|陪你|给你|会给|到时|明天|周[一二三四五六日天]|们(?:约|说好|下次|一起))|说定了|就这么定|约好了/,
  values: /我(?:最|很|特别|更|真的|也|比较|很想|觉得|希望你|在意)?(?:在乎|在意|看重|重视|珍惜|希望你|需要|觉得.{1,12}(?:重要|值得)|想要你|担心|压力|难过|开心|感动)/,
  communication: /我(?:喜欢|不喜欢|希望|想|不想|更愿意|习惯|不太会|不方便).{0,12}(?:聊|回消息|电话|语音|视频|当面|直说|表达|解释|沟通|说清楚)|我(?:先忙|晚点回|回头说|马上回|没看手机|没看到消息)|有事直接说/,
  changes: /我(?:最近|这阵子|这段时间|这几天|现在|刚刚|刚|以前|开始|终于|换了|已经|不再|改成|改了|后来|今天刚|上个月|上周)/,
};

function statement(m: Message) {
  return m.text.slice(0, 480).replace(/“[^”]*”|「[^」]*」|"[^"]*"|『[^』]*』/g, '')
    .split(/[。！!；;\r\n]|[？?]/).filter(s => !/(?:[他说她你]说|转述|原话|写道|[：:])/.test(s)).join('。');
}
export function classify(m: Message) {
  const s = statement(m);
  if (!s.includes('我') && !/约好|定了|别|直接说/.test(s)) return [];
  return facetKeys.filter(k => clues[k].test(s));
}
const topics: [string, RegExp][] = [
  ['学习与考试', /考试|复习|上课|备考|学习|老师|论文|毕业|学校/],
  ['工作与项目', /工作|开会|需求|客户|项目|合同|加班|同事|上班|面试/],
  ['饮食', /吃|咖啡|奶茶|餐厅|午饭|早餐|晚饭|做饭|好喝/],
  ['出行与安排', /出差|车票|出发|旅行|酒店|飞机|高铁|地铁|周末|见面/],
  ['休闲与运动', /电影|摄影|游戏|运动|跑步|健身|游泳|散步|演唱会|看书|音乐|爬山|骑行/],
  ['生活与家庭', /家里|家人|爸妈|妈妈|爸爸|睡觉|起床|休息|搬家|房子/],
  ['相处与感受', /开心|难过|想你|在乎|担心|谢谢|抱抱|一起|陪你|抱歉|对不起/],
];
// The caller supplies one speaker's chronological messages in one conversation.
export function describePerson(rows: Message[], end: number) {
  const days = new Set<string>();
  const hours = Array<number>(24).fill(0);
  const hits = Object.fromEntries(facetKeys.map(k => [k, []])) as unknown as Record<Facet, Message[]>;
  const counts = topics.map(([label]) => ({ label, count: 0, recent: 0, previous: 0, source: null as Message | null }));
  const recentStart = new Date(end);
  recentStart.setHours(0, 0, 0, 0);
  recentStart.setDate(recentStart.getDate() - 29);
  const prevStart = new Date(recentStart);
  prevStart.setDate(prevStart.getDate() - 30);
  let textCount = 0, characters = 0, questions = 0, recent = 0, previous = 0;
  let lastDay = '';
  for (const m of rows) {
    const time = new Date(m.timestamp);
    const key = time.getFullYear() + '-' + time.getMonth() + '-' + time.getDate();
    if (key !== lastDay) { days.add(key); lastDay = key; }
    hours[time.getHours()]++;
    const now = m.timestamp >= recentStart.getTime();
    const before = !now && m.timestamp >= prevStart.getTime();
    if (now) recent++;
    if (before) previous++;
    if (!usableText(m)) continue;
    textCount++;
    characters += m.text.trim().length;
    if (/[?？]|[吗呢么]\s*$/.test(m.text)) questions++;
    for (const facet of classify(m)) hits[facet].push(m);
    for (let i = 0; i < topics.length; i++) {
      if (!topics[i][1].test(m.text)) continue;
      const topic = counts[i];
      topic.count++;
      topic.source = m;
      if (now) topic.recent++;
      if (before) topic.previous++;
    }
  }
  const peak = hours.indexOf(Math.max(...hours));
  return {
    total: rows.length, first: rows[0]?.timestamp, last: rows.at(-1)?.timestamp, activeDays: days.size,
    peak, peakCount: hours[peak], textCount, avgLength: textCount ? Math.round(characters / textCount) : 0,
    questions, recent, previous, recentStart: recentStart.getTime(), prevStart: prevStart.getTime(),
    topics: counts.filter(v => v.count).sort((a,b) => b.count - a.count), hits,
  };
}

export function samplePerson(rows: Message[], limit = 150) {
  const texts = rows.filter(usableText);
  const result = new Map<string, Message>();
  const select = (m: Message) => { if (result.size < limit) result.set(m.id, m); };
  // Reserve room for rare subjects, early and recent history and ordinary conversation.
  const buckets = new Map<Facet,Message[]>();
  for (const m of texts) {
    for (const facet of classify(m)) {
      const bucket = buckets.get(facet) || [];
      bucket.push(m);
      buckets.set(facet, bucket);
    }
  }
  for (const bucket of buckets.values()) {
    for (let j = 0; j < Math.min(bucket.length, 8); j++) select(bucket[Math.floor((bucket.length - 1) * (1 - j / 7))]);
  }
  texts.slice(-12).forEach(select);
  if (texts.length) select(texts[0]);
  const slots = Math.min(limit - result.size, texts.length);
  for (let i = 0; i < slots; i++) select(texts[Math.floor(i * texts.length / slots)]);
  for (let i = texts.length - 1; i >= 0 && result.size < limit; i--) select(texts[i]);
  return [...result.values()].sort((a,b) => a.timestamp - b.timestamp);
}

function validDeepProfile(raw: any, doc: PersonPortrait): boolean {
  if (!raw || typeof raw !== 'object' || !Number.isFinite(raw.generatedAt) || !['deepseek', 'ollama'].includes(raw.provider)
      || typeof raw.model !== 'string' || !Number.isSafeInteger(raw.sourceCount) || !Number.isSafeInteger(raw.textCount)
      || !Number.isSafeInteger(raw.sampleCount) || !Number.isSafeInteger(raw.digestCount)
      || typeof raw.summary !== 'string' || !Array.isArray(raw.sections) || !Array.isArray(raw.timeline)) return false;
  if ((raw.coveredFrom !== undefined && !Number.isFinite(raw.coveredFrom)) || (raw.coveredTo !== undefined && !Number.isFinite(raw.coveredTo))) return false;
  if (raw.carriedFrom !== undefined && !Number.isFinite(raw.carriedFrom)) return false;
  if (!raw.sections.every((section: any) => section && typeof section.facet === 'string' && Object.hasOwn(facets, section.facet)
      && typeof section.overview === 'string' && Array.isArray(section.points)
      && section.points.every((point: any) => point && typeof point.title === 'string' && typeof point.detail === 'string'
        && Array.isArray(point.evidenceIds) && point.evidenceIds.length > 0))) return false;
  if (!raw.timeline.every((item: any) => item && typeof item.period === 'string' && typeof item.change === 'string'
      && Array.isArray(item.evidenceIds) && item.evidenceIds.length > 0)) return false;
  if (raw.personality !== undefined && !validPersonalityProfile(raw.personality)) return false;
  return true;
}

function stringArray(value: unknown, min: number, max: number): value is string[] {
  return Array.isArray(value) && value.length >= min && value.length <= max
    && value.every((item) => typeof item === 'string' && !!item.trim());
}

function validPersonalityProfile(raw: any): boolean {
  if (!raw || typeof raw !== 'object' || !Number.isFinite(raw.generatedAt) || !Number.isFinite(raw.deepGeneratedAt)
      || !['deepseek', 'ollama'].includes(raw.provider) || typeof raw.model !== 'string'
      || !['low', 'medium', 'high'].includes(raw.confidence) || !Number.isSafeInteger(raw.evidenceCount)
      || raw.evidenceCount < 0 || typeof raw.summary !== 'string' || !raw.summary.trim()) return false;
  if (!raw.jung || typeof raw.jung !== 'object' || typeof raw.jung.summary !== 'string' || typeof raw.jung.caveat !== 'string'
      || !Array.isArray(raw.jung.functions) || raw.jung.functions.length !== jungFunctionKeys.length
      || !Array.isArray(raw.jung.dynamics) || raw.jung.dynamics.length !== jungDynamicRoles.length
      || !Array.isArray(raw.jung.typeHints) || raw.jung.typeHints.length > 2) return false;
  if (!raw.jung.typeHints.every((hint: any) => hint && typeof hint.label === 'string' && typeof hint.reason === 'string')) return false;
  const codes = new Set<string>();
  for (const fn of raw.jung.functions) {
    if (!fn || typeof fn.code !== 'string' || !(jungFunctionKeys as string[]).includes(fn.code) || codes.has(fn.code)
        || !Number.isInteger(fn.strength) || fn.strength < 0 || fn.strength > 5 || !['high', 'mid', 'low', 'unclear'].includes(fn.level)
        || typeof fn.insight !== 'string' || !fn.insight.trim() || !stringArray(fn.evidenceIds, 0, 5) || typeof fn.watch !== 'string') return false;
    if (fn.level !== 'unclear' && fn.evidenceIds.length === 0) return false;
    codes.add(fn.code);
  }
  if (codes.size !== jungFunctionKeys.length) return false;
  const dynamics = raw.jung.dynamics;
  if (dynamics.some((d: any) => !d || typeof d.role !== 'string' || !(jungDynamicRoles as string[]).includes(d.role)
      || typeof d.insight !== 'string' || !d.insight.trim() || !stringArray(d.evidenceIds, 0, 5) || typeof d.alternative !== 'string')) return false;
  if (new Set(dynamics.map((d: any) => d.role)).size !== jungDynamicRoles.length) return false;
  const h = raw.humanistic;
  if (!h || typeof h !== 'object' || typeof h.summary !== 'string' || typeof h.selfWorth !== 'string'
      || typeof h.growthDirection !== 'string' || !stringArray(h.supportiveStance, 1, 8)
      || !Array.isArray(h.needs) || h.needs.length < 1 || h.needs.length > 6) return false;
  if (h.needs.some((need: any) => !need || typeof need.name !== 'string' || !need.name.trim() || typeof need.description !== 'string'
      || typeof need.when !== 'string' || !stringArray(need.evidenceIds, 0, 5) || typeof need.support !== 'string')) return false;
  const psy = raw.psychology;
  if (!psy || typeof psy !== 'object' || typeof psy.summary !== 'string' || !Array.isArray(psy.dimensions) || psy.dimensions.length !== psychDimensionKeys.length) return false;
  const dimKeys = new Set<string>();
  for (const d of psy.dimensions) {
    if (!d || typeof d.key !== 'string' || !(psychDimensionKeys as string[]).includes(d.key) || dimKeys.has(d.key)
        || typeof d.insight !== 'string' || !stringArray(d.evidenceIds, 0, 5) || typeof d.alternative !== 'string' || typeof d.watch !== 'string') return false;
    dimKeys.add(d.key);
  }
  if (dimKeys.size !== psychDimensionKeys.length) return false;
  for (const list of [psy.strengths, psy.tensions]) {
    if (!Array.isArray(list) || list.length > 6) return false;
    if (list.some((x: any) => !x || typeof x.title !== 'string' || typeof x.detail !== 'string' || !stringArray(x.evidenceIds, 0, 5))) return false;
  }
  const g = raw.guide;
  if (!g || typeof g !== 'object' || !stringArray(g.do, 0, 8) || !stringArray(g.avoid, 0, 8) || !stringArray(g.questions, 0, 8)) return false;
  if (!stringArray(raw.limits, 1, 8)) return false;
  return true;
}

export function validPortraits(input: unknown, messages: Message[]) {
  if (!Array.isArray(input)) return false;
  if (!input.length) return true;
  const keys = new Set<string>();
  const evidence = new Map<string, PersonKey>();
  const missing = new Set<string>();
  for (const doc of input) {
    if (!doc || typeof doc.chatId !== 'string' || !(doc.memberId === null || (typeof doc.memberId === 'string' && doc.memberId))
        || typeof doc.note !== 'string' || doc.note.length > 2000) return false;
    const key = JSON.stringify([doc.chatId, doc.memberId]);
    if (keys.has(key)) return false;
    keys.add(key);
    missing.add(key);
    const a = doc.analysis;
    if (a === undefined) continue;
    if (!a || !Number.isFinite(a.generatedAt) || !['deepseek', 'ollama'].includes(a.provider)
        || typeof a.model !== 'string' || !Number.isSafeInteger(a.sourceCount) || !Number.isSafeInteger(a.sampleCount)
        || a.sampleCount < 1 || a.sampleCount > 150 || a.sourceCount < a.sampleCount
        || !Array.isArray(a.items) || !a.items.length || a.items.length > 40) return false;
    if (a.deep !== undefined && !validDeepProfile(a.deep, doc)) return false;
    for (const row of a.items) {
      if (!row || typeof row.facet !== 'string' || !Object.hasOwn(facets, row.facet)
          || typeof row.title !== 'string' || !row.title || row.title.length > 64
          || typeof row.detail !== 'string' || !row.detail || row.detail.length > 520
          || !Array.isArray(row.evidenceIds) || !row.evidenceIds.length || row.evidenceIds.length > 6) return false;
      for (const id of row.evidenceIds) {
        if (typeof id !== 'string' || (evidence.has(id) && !samePerson(evidence.get(id)!, doc))) return false;
        evidence.set(id, doc);
      }
    }
  }
  for (const m of messages) {
    if (missing.size && speaker(m) !== undefined) missing.delete(JSON.stringify([m.chatId, speaker(m)]));
    const target = evidence.get(m.id);
    if (target && isSource(m, target) && usableText(m)) evidence.delete(m.id);
    if (!missing.size && !evidence.size) break;
  }
  return !missing.size && !evidence.size;
}
