import { chatJSON, type DeepSeekConfig } from './deepseek';
import { SPEAKER_ATTRIBUTION_RULES } from '../shared/speakerRules';
import { DEEP_ANALYSIS_RULES } from '../shared/analysisRules';
import { toDateKey } from '../shared/periods';
import {
  facets, isSource, samePerson, samplePerson, type PersonFinding, type PersonPortrait, type PortraitAction,
} from '../shared/people';
import type { Message, Workspace } from '../shared/types';

export function readFindings(value: unknown, sample: Message[]): PersonFinding[] {
  const result: PersonFinding[] = [];
  const seen = new Set<string>();
  const aliases = new Map(sample.map((m,i) => [`M${i + 1}`, m.id]));
  if (!Array.isArray(value)) return result;
  for (const item of value) {
    if (!item || typeof item.facet !== 'string' || !Object.hasOwn(facets, item.facet)
        || typeof item.title !== 'string' || typeof item.detail !== 'string' || !Array.isArray(item.refs)
        || !item.refs.length || !item.refs.every((id: unknown) => typeof id === 'string' && aliases.has(id))) continue;
    const title = item.title.trim().slice(0,64), detail = item.detail.trim().slice(0,520);
    if (!title || !detail || seen.has(detail)) continue;
    seen.add(detail);
    const ids = (item.refs as string[]).map(id => aliases.get(id)!);
    result.push({ facet: item.facet, title, detail, evidenceIds: [...new Set(ids)].slice(0,6) });
    if (result.length === 40) break;
  }
  return result;
}

export async function changePortrait(ws: Workspace, req: PortraitAction, config: DeepSeekConfig | null) {
  if (!req || typeof req.chatId !== 'string' || !(req.memberId === null || (typeof req.memberId === 'string' && req.memberId))
      || !ws.chats.some(c => c.id === req.chatId)) throw new Error('请重新选择聊天及成员。');
  const rows = ws.messages.filter(m => isSource(m, req));
  if (!rows.length) throw new Error('这位成员没有可用的发言。');
  const docs = ws.chatPortraits || [];
  const old = docs.find(p => samePerson(p,req));
  const doc: PersonPortrait = { chatId: req.chatId, memberId: req.memberId, note: old?.note || '', analysis: old?.analysis };
  if (req.action === 'note') {
    if (typeof req.note !== 'string' || req.note.length > 2000) throw new Error('备注最多 2000 字。');
    doc.note = req.note.trim();
  } else if (req.action === 'clear') {
    delete doc.analysis;
  } else if (req.action === 'generate') {
    if (!config) throw new Error('请先配置 DeepSeek 或 Ollama。');
    const sample = samplePerson(rows.sort((a,b) => a.timestamp - b.timestamp), 150);
    if (!sample.length) throw new Error('没有可分析的文字消息。');
    const role = req.memberId === null ? '【本人（你）】' : '【对方】';
    const priorItems = (old?.analysis?.items || [])
      .filter((item) => item.evidenceIds.length && item.evidenceIds.every((id) => rows.some((m) => m.id === id)))
      .slice(-24);
    const priorBlock = priorItems.length
      ? `\n【上一版画像中的要点 · 历史保护】以下是从更早的原文中已经确认的事实；本次节选没有出现，不代表它失效。仍成立的请尽量保留（可以合并到同维度，但不能静默丢掉不同的具体事实）；如有新证据更新或否定，写清新的时间和结论。\n${priorItems.map((item) => `- ${facets[item.facet]}｜${item.title}：${item.detail.slice(0, config.provider === 'ollama' ? 110 : 220)}`).join('\n')}\n`
      : '';
    const system = `${SPEAKER_ATTRIBUTION_RULES}
${DEEP_ANALYSIS_RULES}
只画出本次会话中 ${role} 一人的画像。所有材料均为此人发出的消息节选，不含对话另一方。只整理这个人明确自述的具体信息，不把提问、引用、转述、玩笑、假设或对别人的评价当成本人事实。
${priorBlock}
先逐条阅读，再用下面十个维度做系统盘点，避免只抓几个显眼词：${JSON.stringify(facets)}。
深度与细节要求：
- 每个有证据的维度写 1–4 条，按主题合并相似记录，一个维度最多 8 条，全部最多 40 条；不要为了凑数重复同义句，也不要漏掉少见但具体的事实、数字、时间、地点、偏好、边界、承诺、目标、近况变化和相处需求。
- 每条 detail 要用完整、具体的句子写清“谁在什么时间/场景下，表达了什么，条件、原因、程度、例外或变化是什么”，不能只复述关键词。至少包含一个可回查的具体细节；有原文语句时可用简短引语（不要长段照抄）。
- 不只列事实，还要形成有依据的解释：哪些偏好反复出现、在不同时间/场景中是否变化、哪些承诺或边界彼此一致或冲突、当下计划与过去的说法有何差别；有矛盾并列日期与条件，不替当事人强行统一。
- 区分“过去/曾经”“当下/计划”“已完成/未完成”，明确写出例外和不确定性。单次事件不要概括成稳定人格或习惯；证据不足不写。
- 每条 evidence 用 1–6 个原文编号。归属不清的用中性表述；不输出电话、账号、详细住址等敏感信息。
仅返回 JSON：{"items":[{"facet":"likes","title":"具体的中文标题（40字内）","detail":"60-260字的具体事实与解释","refs":["M1","M2"]}]}。`;
    const payload = sample.map((m,i) => ({ ref: `M${i+1}`, date: toDateKey(m.timestamp), role, text: m.text.trim().slice(0,190) }));
    const answer = await chatJSON<{items?:unknown}>(config, system, JSON.stringify(payload), { temperature: 0.15, maxTokens: 8192 });
    const items = readFindings(answer?.items, sample);
    if (!items.length) throw new Error('没有得到带有效原文的画像，已保留原有内容。');
    doc.analysis = { generatedAt: Date.now(), provider: config.provider ?? 'deepseek', model: config.model,
      sourceCount: rows.length, sampleCount: sample.length, items };
  } else throw new Error('没有这个操作。');
  const next = docs.filter(p => !samePerson(p,req));
  if (doc.note || doc.analysis) next.push(doc);
  return next;
}
