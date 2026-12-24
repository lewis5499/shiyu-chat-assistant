import { chatJSON, type DeepSeekConfig } from './deepseek';
import { SPEAKER_ATTRIBUTION_RULES } from '../shared/speakerRules';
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
    const title = item.title.trim().slice(0,48), detail = item.detail.trim().slice(0,320);
    if (!title || !detail || seen.has(detail)) continue;
    seen.add(detail);
    const ids = (item.refs as string[]).map(id => aliases.get(id)!);
    result.push({ facet: item.facet, title, detail, evidenceIds: [...new Set(ids)].slice(0,4) });
    if (result.length === 30) break;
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
    const sample = samplePerson(rows.sort((a,b) => a.timestamp - b.timestamp));
    if (!sample.length) throw new Error('没有可分析的文字消息。');
    const role = req.memberId === null ? '【本人（你）】' : '【对方】';
    const system = `${SPEAKER_ATTRIBUTION_RULES}
只画出本次会话中 ${role} 一人的画像。所有材料均为此人发出的消息节选，不含对话另一方。只整理这个人明确自述的具体信息。
直接用简短的中文短语做标题，正文省略主语，保留具体对象、时间、场景、原因、例外和细节。明确区分计划、已完成、曾经和当下。出现矛盾请并列日期，不替当事人判断。
分别检查 ${JSON.stringify(facets)}。证据丰富时每个维度可写1到3条，按事实拆分，避免重复。每条引用1到4个原文编号。单次事件不要概括为习惯或稳定人格。没有证据的维度省略。
引用、转述、玩笑、假设、提问和对别人的评价都不能当作自述。避免人格诊断、敏感身份推测、心理揣测和对关系的定性。不输出联系方式、详细住址或账号。仅返回 JSON 形如 {"items":[{"facet":"likes","title":"简短标题","detail":"具体事实","refs":["M1"]}]}。`;
    const payload = sample.map((m,i) => ({ ref: `M${i+1}`, date: toDateKey(m.timestamp), role, text: m.text.trim().slice(0,150) }));
    const answer = await chatJSON<{items?:unknown}>(config, system, JSON.stringify(payload), { temperature: 0.15, maxTokens: 4200 });
    const items = readFindings(answer?.items, sample);
    if (!items.length) throw new Error('没有得到带有效原文的画像，已保留原有内容。');
    doc.analysis = { generatedAt: Date.now(), provider: config.provider ?? 'deepseek', model: config.model,
      sourceCount: rows.length, sampleCount: sample.length, items };
  } else throw new Error('没有这个操作。');
  const next = docs.filter(p => !samePerson(p,req));
  if (doc.note || doc.analysis) next.push(doc);
  return next;
}
