import { chatJSON, type DeepSeekConfig } from './deepseek';
import { SPEAKER_ATTRIBUTION_RULES } from '../shared/speakerRules';
import { DEEP_ANALYSIS_RULES } from '../shared/analysisRules';
import { formatFullDateTime } from '../shared/periods';
import {
  facetKeys, facets, isSource, samePerson, samplePerson, usableText,
  type PersonDeepPoint, type PersonDeepProfile, type PersonDeepSection, type PersonDeepTimelineItem, type PersonPortrait,
} from '../shared/people';
import type { Message, Workspace } from '../shared/types';

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function validEvidence(value: unknown, valid: Set<string>, max = 4): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === 'string' && valid.has(id)))].slice(0, max);
}

function pointKey(point: PersonDeepPoint): string {
  return point.title.replace(/\s+/g, '') + '|' + point.detail.replace(/\s+/g, '').slice(0, 90);
}

function validPoints(value: unknown, valid: Set<string>, max = 14): PersonDeepPoint[] {
  if (!Array.isArray(value)) return [];
  const out: PersonDeepPoint[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const title = cleanText(item.title, 60);
    const detail = cleanText(item.detail, 520);
    const evidenceIds = validEvidence(item.evidenceIds, valid, 5);
    if (!title || detail.length < 8 || !evidenceIds.length) continue;
    const key = title + '|' + detail.slice(0, 90);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, detail, evidenceIds });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Generate a user-triggered, full-history detailed person profile.
 *
 * The regular short findings stay as the quick overview. This separate snapshot:
 *  - samples raw messages across the entire history (not only recent messages),
 *  - includes all stored digests/facts for temporal context,
 *  - carries forward valid points from the previous detailed profile when the
 *    model omits them, so older details do not silently disappear.
 */
export async function generateDeepPersonPortraitInWorkspace(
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
  if (!textRows.length) throw new Error('这位成员没有可用于详细画像的文字发言。');
  const docs = ws.chatPortraits || [];
  const oldDoc = docs.find((p) => samePerson(p, req));
  if (!oldDoc?.analysis?.items?.length) throw new Error('请先点击「AI 深入分析」生成基础画像，再生成完整详细档案。');
  const oldDeep = oldDoc.analysis.deep;
  const isOllama = config.provider === 'ollama';
  const sampleLimit = isOllama ? 120 : 360;
  const sample = samplePerson(rows, sampleLimit);
  const valid = new Set(rows.map((m) => m.id));
  const rowsById = new Map(rows.map((m) => [m.id, m]));
  const context = ws.contexts[req.chatId];
  const allDigests = ws.digests.filter((d) => d.chatId === req.chatId).sort((a, b) => a.createdAt - b.createdAt);
  const usedDigests = allDigests.slice(isOllama ? -16 : -48);
  const targetFacts = (context?.facts || [])
    .filter((f) => f.sourceMessageId && rowsById.has(f.sourceMessageId))
    .slice(isOllama ? -24 : -60)
    .map((f) => ({ id: f.sourceMessageId!, kind: f.kind, text: f.text.slice(0, isOllama ? 110 : 160), date: formatFullDateTime(rowsById.get(f.sourceMessageId!)!.timestamp).slice(0, 10) }));
  const role = req.memberId === null ? '【本人（你）】' : '【对方】';
  const priorCompact = oldDeep ? {
    summary: oldDeep.summary.slice(0, 700),
    sections: oldDeep.sections.map((s) => ({
      facet: s.facet, overview: s.overview.slice(0, 260),
      points: s.points.map((p) => ({ title: p.title, detail: p.detail.slice(0, 180) })),
    })),
    timeline: oldDeep.timeline.map((t) => ({ period: t.period, change: t.change.slice(0, 120) })),
  } : null;
  const payload = {
    target: role,
    targetName: req.memberId === null ? '你' : chat.name,
    chat: chat.name,
    totalMessages: rows.length,
    textMessages: textRows.length,
    coveredFrom: formatFullDateTime(textRows[0].timestamp).slice(0, 16),
    coveredTo: formatFullDateTime(textRows[textRows.length - 1].timestamp).slice(0, 16),
    allDigests: usedDigests.map((d) => ({
      date: formatFullDateTime(d.createdAt).slice(0, 16),
      mode: d.mode,
      messageCount: d.messageCount,
      headline: d.headline.slice(0, 80),
      summary: d.summary.slice(0, isOllama ? 220 : 300),
      yourSummary: (d.selfSummary || '').slice(0, isOllama ? 130 : 200),
      keyPoints: d.keyPoints.slice(0, isOllama ? 2 : 4).map((k) => ({ title: k.title, detail: k.detail.slice(0, isOllama ? 80 : 120) })),
    })),
    targetFacts,
    previousDeep: priorCompact,
    rawSample: sample.map((m) => ({ id: m.id, date: formatFullDateTime(m.timestamp).slice(0, 16), text: m.text.trim().slice(0, isOllama ? 180 : 260) })),
  };

  const system = `${SPEAKER_ATTRIBUTION_RULES}
${DEEP_ANALYSIS_RULES}
你是“拾语”的长期人物档案整理师。你的任务是把一个人在这段聊天里跨全部历史的资料，整理成一份完整、系统、可追溯的详细档案。只返回 JSON 对象，不要 Markdown。
这不是短摘要的扩写，也不能只看最近的聊天。必须做全历史盘点：背景与经历、工作学习、兴趣偏好、忌口边界、生活作息、目标计划、约定承诺、价值与相处需要、沟通表达、近况变化。
要求：
1. 只写 ${role} 这个人的信息；原文节选全部来自此人本人。allDigests 可能同时含双方，只能用来理解事件和变化，不能把别人的发言/情绪/计划算到目标头上。
2. previousDeep 是上一版详细档案。若其中仍有依据的信息在本次应继续保留（即使不在本次节选），必须承接；如被新证据更新/否定，把新旧时间都写清，不要静默删除。程序也会把未重复的旧要点标为“历史延续”。
3. 目标不是只挑最重要几条。每个维度都要尽力穷尽有证据的细节：具体事件、时间、人物、数字、偏好、忌口、边界、习惯、目标、承诺、条件、例外、变化、未解决矛盾。信息多时可写 6–12 条 points；证据不足时写 1–3 条并说明“记录中未提及的部分”。不能为了简洁删掉独特事实。
4. 每个 point 包含 title（具体、40字内）、detail（80–260字，写明具体事实、时间/条件、原因/影响/例外或变化）、evidenceIds（只能使用 rawSample 或 targetFacts 出现过的真实消息 ID；1–5 个）。每个 section 的 overview 80–180 字，先概括该维度整体画像，再指出资料缺口。sections 必须包含全部 10 个 facet。
5. timeline 4–10 条，按时间写清“period（如 2026-03 或 2025-11）—变化（40–120字）”，evidenceIds 用真实消息 ID。突出变化而非重复结论。
6. summary 200–360 字：总览这个人的底色、主要模式、跨时间变化和仍需核实的地方。不得把猜测写成事实，不做心理诊断，不用“回避型/自恋”等标签。引用他人的评价要写明来源。
7. 如某个维度确实没有资料，overview 写“现有记录未明确提及”，points 返回 []，不要编造。

严格返回 JSON：
{"summary":"200-360字总览","sections":[{"facet":"background","overview":"80-180字","points":[{"title":"具体标题","detail":"80-260字的具体事实","evidenceIds":["真实消息ID"]}]}],"timeline":[{"period":"2026-03","change":"40-120字的变化","evidenceIds":["真实消息ID"]}]}
十个 facet 及名称：${facetKeys.map((f) => `${f}=${facets[f]}`).join('；')}。只允许这些 facet 值。`;

  let raw: any;
  try {
    raw = await chatJSON<Record<string, unknown>>(config, system, JSON.stringify(payload), { temperature: 0.2, maxTokens: isOllama ? 8192 : 12288 });
  } catch (error) {
    throw new Error('生成详细画像失败，已保留原有短画像和旧详细档案：' + (error as Error).message);
  }
  const rawSections = Array.isArray(raw?.sections) ? raw.sections : [];
  const rawByFacet = new Map<string, Record<string, unknown>>();
  for (const item of rawSections) {
    if (item && typeof item === 'object' && typeof (item as any).facet === 'string' && (facetKeys as string[]).includes((item as any).facet)) {
      rawByFacet.set((item as any).facet, item as Record<string, unknown>);
    }
  }
  const newTimeline: PersonDeepTimelineItem[] = Array.isArray(raw?.timeline) ? raw.timeline
    .filter((item: any) => item && typeof item === 'object')
    .map((item: any) => ({ period: cleanText(item.period, 32), change: cleanText(item.change, 260), evidenceIds: validEvidence(item.evidenceIds, valid, 4) }))
    .filter((item: any) => item.period && item.change.length >= 8 && item.evidenceIds.length) : [];
  const oldByFacet = new Map<string, PersonDeepSection>((oldDeep?.sections || []).map((s) => [s.facet, s]));
  let carriedAny = false;
  const sections: PersonDeepSection[] = facetKeys.map((facet) => {
    const rawSection = rawByFacet.get(facet);
    const oldSection = oldByFacet.get(facet);
    const prevPoints = (oldSection?.points || []).filter((p) => p.evidenceIds.length && p.evidenceIds.every((id) => valid.has(id)));
    let points = rawSection ? validPoints(rawSection.points, valid, 14).map((p) => ({ ...p, facet })) : [];
    const newKeys = new Set(points.map(pointKey));
    for (const oldPoint of prevPoints) {
      if (points.length >= 24) break;
      if (newKeys.has(pointKey(oldPoint))) continue;
      // Chat messages often contain several facts, and two different points can
      // legitimately cite the same message. Only treat an old point as covered
      // when the new point is essentially the same finding; never drop a distinct
      // historical fact merely because its evidence message is shared.
      const oldTitle = oldPoint.title.replace(/\s+/g, '');
      const oldDetail = oldPoint.detail.replace(/\s+/g, '').slice(0, 70);
      const repeated = points.some((point) => point.title.replace(/\s+/g, '') === oldTitle
        || (oldDetail.length >= 18 && point.detail.replace(/\s+/g, '').includes(oldDetail)));
      if (repeated) continue;
      points.push({ ...oldPoint, facet, carried: true });
      newKeys.add(pointKey(oldPoint));
      carriedAny = true;
    }
    if (!rawSection && oldSection) {
      return { facet, overview: oldSection.overview.slice(0, 220), points: points.map((p) => ({ ...p, facet })) };
    }
    let overview = rawSection ? cleanText(rawSection.overview, 400) : '';
    if (!overview) {
      if (points.length) overview = `从全部历史记录中整理出 ${points.length} 条与“${facets[facet]}”相关的具体信息。`;
      else if (oldSection) overview = oldSection.overview.slice(0, 220);
      else overview = '现有记录未明确提及该维度，暂不推断。';
    }
    if (!points.length && !oldSection && /未明确提及|无/.test(overview) === false) overview = '现有记录未明确提及该维度，暂不推断。';
    return { facet, overview, points };
  });
  const oldTimeline = (oldDeep?.timeline || []).filter((t) => t.evidenceIds.every((id) => valid.has(id)));
  const timelineSeen = new Set(newTimeline.map((t) => t.period + '|' + t.change.replace(/\s+/g, '').slice(0, 80)));
  const timeline = [...newTimeline];
  for (const t of oldTimeline) {
    if (timeline.length >= 16) break;
    const key = t.period + '|' + t.change.replace(/\s+/g, '').slice(0, 80);
    if (timelineSeen.has(key)) continue;
    timeline.push(t); timelineSeen.add(key); carriedAny = true;
  }
  const summary = cleanText(raw?.summary, 1200) || oldDeep?.summary || `基于全部历史整理的人物详细档案，共 ${sections.reduce((n, s) => n + s.points.length, 0)} 条要点。`;
  const deep: PersonDeepProfile = {
    generatedAt: now,
    provider: config.provider ?? 'deepseek',
    model: config.model || 'deepseek-flash',
    sourceCount: rows.length,
    textCount: textRows.length,
    sampleCount: sample.length,
    digestCount: allDigests.length,
    coveredFrom: textRows[0].timestamp,
    coveredTo: textRows[textRows.length - 1].timestamp,
    summary,
    sections,
    timeline: timeline.slice(0, 16),
    ...(oldDeep?.personality ? { personality: oldDeep.personality } : {}),
    ...(oldDeep || carriedAny ? { carriedFrom: oldDeep?.generatedAt ?? now } : {}),
  };
  const doc: PersonPortrait = { chatId: req.chatId, memberId: req.memberId, note: oldDoc.note || '', analysis: { ...oldDoc.analysis, deep } };
  return docs.filter((d) => !samePerson(d, req)).concat(doc);
}
