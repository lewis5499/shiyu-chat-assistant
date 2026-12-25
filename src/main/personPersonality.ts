import { chatJSON, type DeepSeekConfig } from './deepseek';
import { SPEAKER_ATTRIBUTION_RULES } from '../shared/speakerRules';
import { DEEP_ANALYSIS_RULES } from '../shared/analysisRules';
import { formatFullDateTime } from '../shared/periods';
import {
  facets, isSource, jungDynamicDefs, jungDynamicRoles, jungFunctionDefs, jungFunctionKeys,
  psychDimensionDefs, psychDimensionKeys, samePerson, samplePerson, usableText,
  type JungDynamicRole, type JungFunctionCode, type JungLevel, type PersonDeepProfile,
  type PersonHumanisticProfile, type PersonJungDynamic, type PersonJungFunction,
  type PersonPersonalityProfile, type PersonPortrait, type PersonPsychDimension,
  type PersonTraitItem, type PsychDimensionKey,
} from '../shared/people';
import type { Message, Workspace } from '../shared/types';

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function validEvidence(value: unknown, valid: Set<string>, max = 4): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && valid.has(id)))].slice(0, max);
}

function levelFor(strength: number, rawLevel: unknown): JungLevel {
  if (strength >= 4) return 'high';
  if (strength >= 2) return 'mid';
  if (strength === 1) return 'low';
  return 'unclear';
}

function strengthFor(item: Record<string, unknown>): number {
  const numeric = Number(item.strength);
  if (Number.isFinite(numeric)) return Math.max(0, Math.min(5, Math.round(numeric)));
  const level = String(item.level || '').toLowerCase();
  if (level === 'high') return 4;
  if (level === 'mid') return 3;
  if (level === 'low') return 1;
  return 0;
}

function normalizeStringList(value: unknown, maxItems: number, maxChars: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const text = cleanText(item, maxChars);
    if (text && !out.includes(text)) out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

function traitItems(value: unknown, valid: Set<string>, max: number): PersonTraitItem[] {
  if (!Array.isArray(value)) return [];
  const out: PersonTraitItem[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const title = cleanText(item.title, 50);
    const detail = cleanText(item.detail, 360);
    const evidenceIds = validEvidence(item.evidenceIds, valid, 4);
    if (!title || detail.length < 12 || !evidenceIds.length) continue;
    const key = title + '|' + detail.slice(0, 70);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, detail, evidenceIds });
    if (out.length >= max) break;
  }
  return out;
}

const JUNG_FUNCTION_FOCUS = jungFunctionKeys
  .map((code) => `${code} ${jungFunctionDefs[code].name}：${jungFunctionDefs[code].focus}`)
  .join('；');
const PSYCH_FOCUS = psychDimensionKeys
  .map((key) => `${key} ${psychDimensionDefs[key].title}：${psychDimensionDefs[key].focus}`)
  .join('；');

/**
 * Generate a separate "whole-person" reading for one person on top of their
 * full-history detailed profile. It never modifies the factual profile or the
 * short findings, and it only runs when the user explicitly asks for it.
 */
export async function generatePersonPersonalityInWorkspace(
  ws: Workspace,
  req: { chatId: string; memberId: string | null },
  config: DeepSeekConfig,
  opts: { now?: number } = {},
): Promise<PersonPortrait[]> {
  const now = opts.now ?? Date.now();
  const chat = ws.chats.find((c) => c.id === req.chatId);
  if (!chat || !(req.memberId === null || (typeof req.memberId === 'string' && req.memberId))) throw new Error('请重新选择聊天及成员。');
  const rows = ws.messages.filter((m) => isSource(m, req)).sort((a, b) => a.timestamp - b.timestamp);
  const textRows = rows.filter(usableText);
  const docs = ws.chatPortraits || [];
  const oldDoc = docs.find((p) => samePerson(p, req));
  const analysis = oldDoc?.analysis;
  const deep = analysis?.deep;
  if (!oldDoc || !analysis || !deep) throw new Error('请先生成「AI 完整详细档案」，再生成荣格八维与立体人格分析。');
  if (!textRows.length) throw new Error('这位成员没有可用于人格分析的文字发言。');
  const prior = deep.personality;
  const isOllama = config.provider === 'ollama';
  const valid = new Set(rows.map((m) => m.id));
  const rowsById = new Map(rows.map((m) => [m.id, m]));
  const sample = samplePerson(rows, isOllama ? 90 : 260);
  const context = ws.contexts[req.chatId];
  const targetFacts = (context?.facts || [])
    .filter((f) => f.sourceMessageId && rowsById.has(f.sourceMessageId))
    .slice(isOllama ? -16 : -40)
    .map((f) => ({ id: f.sourceMessageId!, text: f.text.slice(0, isOllama ? 90 : 140), date: formatFullDateTime(rowsById.get(f.sourceMessageId!)!.timestamp).slice(0, 10) }));
  const role = req.memberId === null ? '【本人（你）】' : '【对方】';
  const deepSections = deep.sections.map((section) => ({
    facet: section.facet,
    label: facets[section.facet],
    overview: section.overview.slice(0, isOllama ? 180 : 260),
    points: section.points.slice(0, isOllama ? 6 : 10).map((point) => ({
      title: point.title, detail: point.detail.slice(0, isOllama ? 150 : 260), evidenceIds: point.evidenceIds.slice(0, 4),
    })),
  }));
  const previous = prior ? {
    summary: prior.summary.slice(0, 450),
    functions: prior.jung.functions.map((fn) => ({ code: fn.code, strength: fn.strength, insight: fn.insight.slice(0, 120) })),
    needs: prior.humanistic.needs.map((need) => need.name).slice(0, 6),
    selfWorth: prior.humanistic.selfWorth.slice(0, 180),
    strengths: prior.psychology.strengths.map((x) => x.title).slice(0, 4),
    tensions: prior.psychology.tensions.map((x) => x.title).slice(0, 4),
  } : null;
  const payload = {
    target: role,
    targetName: req.memberId === null ? '你' : chat.name,
    chat: chat.name,
    totalMessages: rows.length,
    textMessages: textRows.length,
    coveredFrom: formatFullDateTime(textRows[0].timestamp).slice(0, 16),
    coveredTo: formatFullDateTime(textRows[textRows.length - 1].timestamp).slice(0, 16),
    deepGeneratedAt: formatFullDateTime(deep.generatedAt).slice(0, 16),
    deepSummary: deep.summary.slice(0, isOllama ? 500 : 800),
    deepSections,
    shortFindings: (oldDoc.analysis?.items || []).slice(0, 20).map((item) => ({ label: facets[item.facet], title: item.title, detail: item.detail.slice(0, isOllama ? 110 : 190), evidenceIds: item.evidenceIds.slice(0, 3) })),
    targetFacts,
    previousPersonality: previous,
    rawSample: sample.map((m) => ({ id: m.id, date: formatFullDateTime(m.timestamp).slice(0, 16), text: m.text.trim().slice(0, isOllama ? 180 : 240) })),
  };

  const system = `${SPEAKER_ATTRIBUTION_RULES}
${DEEP_ANALYSIS_RULES}
你是“拾语”的立体人格分析助手。你要根据同一个人在这段聊天里的全历史详细档案、已有总结和原文节选，写一份有依据、可理解、可验证的人格分析。只返回 JSON 对象，不要 Markdown。

分析的只是 ${role} 这个人在这个聊天里的发言和长期档案；不要把别人的评价、转述或玩笑当成本人的事实，不要凭称呼或语气猜说话人。这是根据文字聊天提出的假设，不是心理测评、临床诊断或对一个人的定论。不得使用“回避型人格/自恋型人格/边缘型人格”等诊断或人格障碍标签；不要用绝对化的“就是/一定是”。文字看不到表情、语气、沉默和现实行动，要说明样本可能受关系位置、时期和场合影响。

请综合以下几套视角，不要机械罗列术语：
- 荣格八维（八种认知功能）：${JUNG_FUNCTION_FOCUS}。
- 荣格分析心理学的动力：人格面具（在关系中呈现的角色）、阴影（被压低或不愿承认的部分）、情结与反复出现的主题、个体化/成长方向。只作为理解假设，并给出另一种解释。
- 人本主义：这个人真正的核心需要是什么、什么条件下觉得自己有价值、成长方向、如何支持而不控制。
- 一般心理学：${PSYCH_FOCUS}。描述观察到的模式，不诊断。
- 综合需求和“模样”：做决定、相处、表达、信任和恢复的方式；优势与内在拉扯/盲点。

必须遵守：
1. 每一条具体判断都尽量带 evidenceIds，且只能使用输入里出现过的真实消息 ID（rawSample、targetFacts、deepSections / shortFindings 中的 evidenceIds 都可以）。没有证据的判断写清“证据不足”，不要硬凑；不得编造引用。
2. 八项功能必须全部出现。strength 是 1–5 的“在这段聊天里的显现程度”（0=证据不足），不是能力高低、不是心理测量分，也不是真正的荣格/MBTI 测评。level 按 strength 对应：0=unclear，1=low，2–3=mid，4–5=high。4–5 或 2–3 必须有 evidenceIds；如果找不到，就把 strength 设为 0、level 设为 unclear，并在 insight 说明证据不足。watch 写“如何观察/如何验证，什么会推翻它”。
3. 荣格动力四项（persona / shadow / complex / growth）都要有，语气谨慎，alternative 写另一种解释或反例；缺少证据时明确说证据不足，不能用空泛断言硬填。
4. 人本主义 needs 必须 2–5 条，每条包含 name（短名称）、description（是什么）、when（在哪些时刻最明显）、evidenceIds、support（如何回应/相处时具体怎么做，不要控制对方）。selfWorth 和 growthDirection 要写具体；不要写成“要好好爱自己”这类空话。
5. 心理学六个维度必须全部出现，每个有 insight、evidenceIds、alternative、watch。strengths 和 tensions 各 2–4 条，有标题、具体细节和 evidenceIds。
6. summary 300–450 字，用自然语言回答“这个人大概是什么样、核心需要是什么、什么情况下会打开/收起来、怎样相处更合适”。不能把推测写成事实。
7. guide.do 4–6 条、guide.avoid 3–5 条、guide.questions 4–6 条；要具体到可以照着做或拿去问。questions 是帮助你核对假设的开放问题，不是定论。
8. limits 2–4 条，写清这份分析依赖的文字样本、关系阶段、缺少现实观察等限制。
9. previousPersonality 是上一版人格分析。如果仍成立且没有被新证据否定，尽量保持其连续；若有新证据，要更新并说明变化。不得为了显得不同而随意改结论。
10. possibleTypeHints 最多 2 条，例如“INFP 式倾向（Fi–Ne）”，必须在 reason 里写“仅作检索线索，不足以确定类型”的意思；不要把它当结论。

输出 JSON（字段名必须一致；不要加 Markdown 代码块）：
{
  "confidence": "low|medium|high",
  "summary": "300-450字总览：这个人是什么样、核心需要、如何相处",
  "jung": {
    "summary": "150-300字：哪些功能最常用、怎么配合、在哪些情境切换、关系角色可能造成什么影响",
    "caveat": "60-160字：八维只是文字聊天中的观察，不是正式测评或人格定论",
    "functions": [
      {"code":"Te","strength":0,"level":"unclear|low|mid|high","insight":"60-160字，具体表现与场景","evidenceIds":["消息ID"],"watch":"如何验证或什么会推翻"}
    ],
    "typeHints": [{"label":"如 INFP 式倾向（Fi-Ne）","reason":"为什么只是检索线索而不是结论"}],
    "dynamics": [
      {"role":"persona","insight":"80-180字","evidenceIds":["消息ID"],"alternative":"另一种解释/反例"},
      {"role":"shadow","insight":"...","evidenceIds":[],"alternative":"..."},
      {"role":"complex","insight":"...","evidenceIds":["..."],"alternative":"..."},
      {"role":"growth","insight":"...","evidenceIds":["..."],"alternative":"..."}
    ]
  },
  "humanistic": {
    "summary": "100-200字：人本主义视角下的需要与成长",
    "needs": [{"name":"需求名称","description":"60-130字","when":"什么时候/什么情境最明显","evidenceIds":["消息ID"],"support":"40-100字，如何回应"}],
    "selfWorth": "60-140字：自我价值感来自哪里、何时容易觉得自己不够好",
    "growthDirection": "60-140字：可能支持成长的方向",
    "supportiveStance": ["3-5条支持原则，具体可做"]
  },
  "psychology": {
    "summary": "100-200字：整体心理学视角",
    "dimensions": [
      {"key":"emotion","insight":"70-160字","evidenceIds":["消息ID"],"alternative":"反例或其他解释","watch":"如何验证"},
      {"key":"stress","insight":"...","evidenceIds":[],"alternative":"...","watch":"..."},
      {"key":"attachment","insight":"...","evidenceIds":[],"alternative":"...","watch":"..."},
      {"key":"defense","insight":"...","evidenceIds":[],"alternative":"...","watch":"..."},
      {"key":"decision","insight":"...","evidenceIds":[],"alternative":"...","watch":"..."},
      {"key":"identity","insight":"...","evidenceIds":[],"alternative":"...","watch":"..."}
    ],
    "strengths": [{"title":"优势标题","detail":"60-140字","evidenceIds":["消息ID"]}],
    "tensions": [{"title":"内在拉扯/盲点","detail":"60-140字","evidenceIds":["消息ID"]}]
  },
  "guide": {
    "do": ["4-6条具体可做的相处建议"],
    "avoid": ["3-5条容易让对方不舒服或误解的做法"],
    "questions": ["4-6条帮助核对假设的开放问题"]
  },
  "limits": ["2-4条具体限制"]
}
八项功能代码必须是 Te、Ti、Fe、Fi、Se、Si、Ne、Ni，全部出现且不重复。心理学维度 key 必须正好是 emotion、stress、attachment、defense、decision、identity。`;

  let raw: any;
  try {
    raw = await chatJSON<Record<string, unknown>>(config, system, JSON.stringify(payload), { temperature: 0.25, maxTokens: isOllama ? 8192 : 12288 });
  } catch (error) {
    throw new Error('生成立体人格分析失败，已保留原有详细档案和旧人格分析：' + (error as Error).message);
  }
  if (!raw || typeof raw !== 'object') throw new Error('模型没有返回有效的人格分析，已保留旧档案。');

  const rawJung = raw.jung && typeof raw.jung === 'object' ? raw.jung as Record<string, unknown> : {};
  const rawFunctions = Array.isArray(rawJung.functions) ? rawJung.functions : [];
  const fnByCode = new Map<JungFunctionCode, Record<string, unknown>>();
  for (const item of rawFunctions) {
    if (!item || typeof item !== 'object') continue;
    const code = String((item as any).code || '').trim();
    if ((jungFunctionKeys as string[]).includes(code) && !fnByCode.has(code as JungFunctionCode)) fnByCode.set(code as JungFunctionCode, item as Record<string, unknown>);
  }
  const functions: PersonJungFunction[] = jungFunctionKeys.map((code) => {
    const item = fnByCode.get(code);
    if (!item) return {
      code, strength: 0, level: 'unclear' as JungLevel,
      insight: '这份记录里还看不清这个功能的表现，先保留为开放问题。',
      evidenceIds: [], watch: '可以在更具体的事件里观察：做决定、冲突、表达需要或计划时，先看事实再判断。',
    };
    let strength = strengthFor(item);
    let evidenceIds = validEvidence(item.evidenceIds, valid, 4);
    if (!evidenceIds.length) strength = 0;
    const level = levelFor(strength, item.level);
    let insight = cleanText(item.insight, 500);
    if (strength === 0) {
      insight = '现有记录不足以稳定判断这个功能；不把缺少证据当成“没有”。';
    } else if (insight.length < 8) {
      insight = '文字里能看到一些相关表现，但还不够具体，建议结合更多事件验证。';
    }
    let watch = cleanText(item.watch, 180);
    if (!watch) watch = '在具体事件里观察，并找一个相反的例子；不要只凭一次聊天下结论。';
    return { code, strength, level, insight, evidenceIds, watch };
  });
  const rawTypeHints = Array.isArray(rawJung.typeHints) ? rawJung.typeHints : [];
  const typeHints = rawTypeHints.filter((h: any) => h && typeof h === 'object' && cleanText(h.label, 60) && cleanText(h.reason, 200))
    .slice(0, 2).map((h: any) => ({ label: cleanText(h.label, 60), reason: cleanText(h.reason, 200) }));
  const rawDynamics = Array.isArray(rawJung.dynamics) ? rawJung.dynamics : [];
  const dynByRole = new Map<JungDynamicRole, Record<string, unknown>>();
  for (const item of rawDynamics) {
    if (!item || typeof item !== 'object') continue;
    const role = String((item as any).role || '').trim();
    if ((jungDynamicRoles as string[]).includes(role) && !dynByRole.has(role as JungDynamicRole)) dynByRole.set(role as JungDynamicRole, item as Record<string, unknown>);
  }
  const dynamics: PersonJungDynamic[] = jungDynamicRoles.map((role) => {
    const item = dynByRole.get(role);
    if (!item) return {
      role, insight: `这份资料还不足以判断“${jungDynamicDefs[role].title}”，先不硬填。`,
      evidenceIds: [], alternative: '也可能是这段关系、时期或具体事件带来的暂时表现。',
    };
    const evidenceIds = validEvidence(item.evidenceIds, valid, 4);
    const insight = cleanText(item.insight, 500) || '现有记录不足，暂不能判断；可以先保留为开放问题。';
    const alternative = cleanText(item.alternative, 260) || '另一种可能是这只是关系位置、近期事件或对话场景造成的表现。';
    return { role, insight, evidenceIds, alternative };
  });
  const jungSummary = cleanText(rawJung.summary, 1200) || cleanText(raw.summary, 1200) || deep.summary;
  const jungCaveat = cleanText(rawJung.caveat, 400) || '八维只表示这段聊天文字里的显现程度，不是能力高低，也不是正式的心理测评或人格定论；还要在现实互动中验证。';
  const jung = { summary: jungSummary, functions, typeHints, dynamics, caveat: jungCaveat };

  const rawH = raw.humanistic && typeof raw.humanistic === 'object' ? raw.humanistic as Record<string, unknown> : {};
  const rawNeeds = Array.isArray(rawH.needs) ? rawH.needs : [];
  const needs = rawNeeds.filter((need: any) => need && typeof need === 'object' && cleanText(need.name, 30) && cleanText(need.description, 260))
    .map((need: any) => ({
      name: cleanText(need.name, 30), description: cleanText(need.description, 260), when: cleanText(need.when, 220),
      evidenceIds: validEvidence(need.evidenceIds, valid, 4), support: cleanText(need.support, 220),
    })).filter((need: any) => need.evidenceIds.length).slice(0, 6);
  if (!needs.length) throw new Error('模型没有返回带原文依据的核心需求，已保留旧档案，请再试一次。');
  const rawStance = normalizeStringList(rawH.supportiveStance, 6, 240);
  const humanistic: PersonHumanisticProfile = {
    summary: cleanText(rawH.summary, 800) || '从人本主义视角看，这个人的核心需要和成长方向在现有记录里还只能谨慎判断。',
    needs,
    selfWorth: cleanText(rawH.selfWorth, 400) || '现有记录不足以稳定判断自我价值感的来源，先不推断。',
    growthDirection: cleanText(rawH.growthDirection, 400) || '现有记录还不足以给出一条明确的成长方向，可以先从 ta 最在意的需要开始观察。',
    supportiveStance: rawStance.length ? rawStance : ['先确认对方此刻想要被听见、需要建议，还是需要一点空间；不要替对方做决定。'],
  };

  const rawPsy = raw.psychology && typeof raw.psychology === 'object' ? raw.psychology as Record<string, unknown> : {};
  const rawDims = Array.isArray(rawPsy.dimensions) ? rawPsy.dimensions : [];
  const dimByKey = new Map<PsychDimensionKey, Record<string, unknown>>();
  for (const item of rawDims) {
    if (!item || typeof item !== 'object') continue;
    const key = String((item as any).key || '').trim();
    if ((psychDimensionKeys as string[]).includes(key) && !dimByKey.has(key as PsychDimensionKey)) dimByKey.set(key as PsychDimensionKey, item as Record<string, unknown>);
  }
  const dimensions: PersonPsychDimension[] = psychDimensionKeys.map((key) => {
    const item = dimByKey.get(key);
    const evidenceIds = item ? validEvidence(item.evidenceIds, valid, 4) : [];
    if (!item || !evidenceIds.length) return {
      key, insight: `现有记录不足以稳定判断“${psychDimensionDefs[key].title}”，先不推断；可以把它当作之后观察的方向。`,
      evidenceIds: [], alternative: '也可能受关系阶段、近期事件或场合影响，而不是稳定特质。',
      watch: '在具体事件中观察，并找一个相反的例子来核对。',
    };
    return {
      key,
      insight: cleanText(item.insight, 500) || '能看到一些相关表现，但还不足以概括成稳定的模式。',
      evidenceIds,
      alternative: cleanText(item.alternative, 260) || '另一种可能是这只在这段关系或近期处境中较明显。',
      watch: cleanText(item.watch, 180) || '在具体事件里看一次不同的表现，并和 ta 直接核对。',
    };
  });
  const strengths = traitItems(rawPsy.strengths, valid, 4);
  const tensions = traitItems(rawPsy.tensions, valid, 4);
  const psychology = {
    summary: cleanText(rawPsy.summary, 800) || '从一般心理学视角看，这个人的情绪、关系和做决定的方式在现有记录里只有部分可以判断。',
    dimensions, strengths, tensions,
  };

  const rawGuide = raw.guide && typeof raw.guide === 'object' ? raw.guide as Record<string, unknown> : {};
  const guide = {
    do: normalizeStringList(rawGuide.do, 6, 240),
    avoid: normalizeStringList(rawGuide.avoid, 5, 240),
    questions: normalizeStringList(rawGuide.questions, 6, 240),
  };
  let limits = normalizeStringList(raw.limits, 4, 260);
  if (!limits.length) limits = [
    '这些判断只来自聊天文字，不包含语气、表情、沉默和现实行动。',
    '同一个人在不同关系、时期和场合里可能表现不同。',
    '这是一份帮助理解和沟通的假设，不是心理测评或临床诊断。',
  ];
  const allEvidence = new Set<string>();
  for (const fn of functions) fn.evidenceIds.forEach((id) => allEvidence.add(id));
  for (const dyn of dynamics) dyn.evidenceIds.forEach((id) => allEvidence.add(id));
  for (const need of needs) need.evidenceIds.forEach((id) => allEvidence.add(id));
  for (const dim of dimensions) dim.evidenceIds.forEach((id) => allEvidence.add(id));
  for (const item of [...strengths, ...tensions]) item.evidenceIds.forEach((id) => allEvidence.add(id));
  let confidence: PersonPersonalityProfile['confidence'] = ['low', 'medium', 'high'].includes(raw.confidence) ? raw.confidence : 'low';
  if (textRows.length < 20) confidence = 'low';
  else if (textRows.length < 60 && confidence === 'high') confidence = 'medium';
  if (allEvidence.size < 6 && confidence === 'high') confidence = 'medium';
  const summary = cleanText(raw.summary, 1600);
  if (summary.length < 20) throw new Error('模型没有返回有效的人格总览，已保留旧档案，请再试一次。');
  const personality: PersonPersonalityProfile = {
    generatedAt: now,
    provider: config.provider ?? 'deepseek',
    model: config.model || 'deepseek-flash',
    deepGeneratedAt: deep.generatedAt,
    confidence,
    evidenceCount: allEvidence.size,
    summary,
    jung,
    humanistic,
    psychology,
    guide,
    limits,
  };
  const updatedDeep: PersonDeepProfile = { ...deep, personality };
  const doc: PersonPortrait = { ...oldDoc, analysis: { ...analysis, deep: updatedDeep } };
  return docs.filter((d) => !samePerson(d, req)).concat(doc);
}
