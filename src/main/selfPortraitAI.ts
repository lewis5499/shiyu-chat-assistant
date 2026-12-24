import type {
  ChatContext,
  ChatDigest,
  PortraitItem,
  PortraitRelationship,
  SelfPortraitDeepDive,
  SelfPortraitDoc,
  Workspace,
} from '../shared/types';
import { formatFullDateTime } from '../shared/periods';
import { SPEAKER_ATTRIBUTION_RULES } from '../shared/speakerRules';
import { DEEP_ANALYSIS_RULES } from '../shared/analysisRules';
import { chatJSON, DeepSeekConfig, maskSensitive } from './deepseek';

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function cleanList(value: unknown, limit: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => cleanText(item, maxLength))
    .slice(0, limit);
}

function cleanItems(value: unknown, limit: number, allowExample = true): PortraitItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
    .map((item) => {
      const title = cleanText(item.title, 64);
      const summary = cleanText(item.summary, 520);
      if (!title || !summary) return null;
      const example = allowExample ? cleanText(item.example, 320) : '';
      return { title, summary, ...(example ? { example } : {}) };
    })
    .filter((item): item is PortraitItem => !!item)
    .slice(0, limit);
}

function sourceChatIds(workspace: Workspace): string[] {
  const countByChat = new Map<string, number>();
  for (const message of workspace.messages) countByChat.set(message.chatId, (countByChat.get(message.chatId) || 0) + 1);
  return workspace.chats
    .filter((chat) => {
      const context = workspace.contexts[chat.id];
      return !!context && (workspace.digests.some((digest) => digest.chatId === chat.id) || context.facts.length > 0 || !!context.rollingSummary);
    })
    .sort((a, b) => (countByChat.get(b.id) || 0) - (countByChat.get(a.id) || 0))
    .slice(0, 10)
    .map((chat) => chat.id);
}

export async function generateDeepSeekSelfPortraitInWorkspace(
  workspace: Workspace,
  config: DeepSeekConfig,
  opts: { now?: number } = {},
): Promise<SelfPortraitDoc> {
  const now = opts.now ?? Date.now();
  const chatIds = sourceChatIds(workspace);
  if (chatIds.length === 0) {
    throw new Error('还没有聊天总结或长期记忆。请先在至少一个聊天里手动生成总结，再生成自我画像。');
  }
  const mask = config.mask !== false;
  const safe = (text: string, max = 600) => (mask ? maskSensitive(text) : text).slice(0, max);
  const chats = chatIds.map((chatId) => {
    const chat = workspace.chats.find((item) => item.id === chatId)!;
    const context = workspace.contexts[chatId] as ChatContext;
    const digests = workspace.digests.filter((digest) => digest.chatId === chatId).sort((a, b) => a.createdAt - b.createdAt);
    const latest = digests[digests.length - 1];
    return {
      chat: safe(chat.name, 60),
      kind: chat.kind,
      messageCount: workspace.messages.filter((message) => message.chatId === chatId).length,
      summaryCount: digests.length,
      yourSummary: safe(context.selfSummary || latest?.selfSummary || '', 720),
      rollingSummary: safe(context.rollingSummary || '', 980),
      recentHeadlines: digests.slice(-8).map((digest) => `${formatFullDateTime(digest.createdAt).slice(0, 10)} · ${safe(digest.headline, 60)}`),
      recentDigestExcerpts: digests.slice(-4).map((digest) => ({
        date: formatFullDateTime(digest.createdAt).slice(0, 10),
        headline: safe(digest.headline, 60),
        summary: safe(digest.summary, 420),
        yourSummary: safe(digest.selfSummary || '', 320),
      })),
      facts: context.facts.slice(-14).map((fact) => `${fact.kind}：${safe(fact.text, 130)}`),
      themes: context.themes.slice(0, 8).map((theme) => safe(theme, 24)),
      nextFocus: (latest?.nextFocus || []).slice(0, 5).map((item) => safe(item, 90)),
      correctionNotes: (context.correctionNotes || []).slice(-4).map((note) => safe(note.text, 180)),
    };
  });
  const summaryCount = chats.reduce((sum, chat) => sum + chat.summaryCount, 0);
  const source = JSON.stringify({ selfName: safe(workspace.selfName || '我', 30), totalChats: workspace.chats.length, chats }, null, 1);
  const raw = await chatJSON<Record<string, unknown>>(
    config,
    `你是“拾语”的自我成长教练，熟悉非暴力沟通、关系边界与反思性提问，但不做心理诊断、不贴人格或病理标签、不教操控他人的话术。你要基于用户与多个人的聊天总结、关于“你”的总结和长期记忆，生成一份温和、具体、可行动的自我画像与成长建议。只能依据输入，不编造；区分事实与推测，推测要用“可能/看起来/至少从这些总结里”。以用户自己的感受和选择为准。只返回 JSON 对象，不要 Markdown。
${DEEP_ANALYSIS_RULES}
深层自画像的要求不是罗列形容词，而是提出有证据、有机制、有边界、可验证、可行动的系统性判断。`,
    `请为「${safe(workspace.selfName || '我', 30)}」生成一份**跨聊天的深层自我画像与成长分析**。资料是用户和多个聊天对象的既有总结、长期记忆、关于“你”的总结和人工纠偏，不是原始逐字聊天。
${source}

${SPEAKER_ATTRIBUTION_RULES}

目标：这个工具服务于用户自己的自我成长。不要停在内容复述或形容词，要基于多个聊天的长期资料做深层次、逻辑化、系统化、细节具体的分析：
- 我在不同关系里是谁、对方是谁：二者身份、互动模式、角色、互补与循环（既看对方，也看“你”的样子）。
- 深层动力：反复出现的核心需要、价值排序、害怕/回避的东西、情绪触发与压力反应、保护自己的方式；它们带来的好处与代价、触发条件、反例和变化。
- 我在不同关系中的表现有哪些一致处、差异和变化；哪些只是单次事件，不能泛化成稳定特质。
- 我做得好的地方、优势与资源；可能的盲点、过度使用的习惯（温和、具体、可练习，不做诊断）。
- 沟通与关系模式、决策/承诺/执行模式；下一句怎么说、怎么思考、这周怎么练。

要求：
1. 先梳理输入中的事实、时间、人物、条件、变化，再提出解释；不能把单个事件夸大为稳定人格。每条判断尽量在 evidence 中写出依据：来自哪个聊天、哪些具体事实/模式/时间。推断要写明“从现有总结看/可能”，不要把推测写成事实。
2. deepDives 必须有 6–8 条，维度与视角要分别覆盖：
- 荣格视角至少两条：①“人格面具与阴影”——在不同关系里展示出怎样的人格面具，哪些需要、情绪、攻击性、脆弱或自主性被压到阴影里，它们又如何以别的方式反弹；②“情结与重复循环”——哪些触发点、未满足的需要或旧模式像情结一样反复启动相似剧情，个体化与整合的方向是什么；
- 人本主义视角至少一条：“需要、价值与自我实现”——条件化的自我价值、被接纳/尊重/自主/胜任/连结等需要怎样影响选择，如何更一致地生活与自我接纳；
- 关系系统、情绪触发与压力反应、决策/承诺/执行、优势的代价与盲区、变化轨迹各至少一条（可恰当合并，但不得漏项）。
每条都要包含 dimension、lens（视角标签，如“荣格视角”“人本主义视角”“关系系统”“发展视角”）、insight、evidence、mechanism、nuance、impact、action：insight 40–110 字，写出既具体又有解释力的判断；evidence 70–200 字，写出证据来自哪个聊天和哪些具体事实/模式/时间；mechanism 60–160 字，解释“为什么/在什么条件下发生”；nuance 20–120 字，写反例、例外、边界或另一种解释（没有就写“现有资料不足以判断”）；impact 30–100 字，写好处与代价；action 20–100 字，写一个具体可试的小实验。不能只重复 traits 的同义句。
荣格（人格面具、阴影、情结、个体化）与人本主义（需要、自我实现、自我接纳）只能作为理解经验的假设，不是人格定论、临床诊断或预言；写清“从现有总结看/可能/像是一种……”，避免“回避型、自恋型、抑郁”等诊断标签；重视人的主体性、边界与改变的可能。
3. 所有内容用自然、具体的简体中文，不要口号、生造词或空泛鸡汤。overview 200–360 字：先给核心判断，再概括依据、主要张力和最值得练习的一点。headline 30 字内。
4. traits 4–5 条（每条 summary 40–140 字，可带 30–140 字 example）；strengths 4–5 条、growthAreas 4–5 条（summary 40–160 字、example 20–160 字）；relationships 4–6 条（otherIdentity、yourIdentity 各 40–180 字，dynamic 60–260 字，写清双方各自如何参与循环）；communicationPatterns 5–8 条（每条 25–100 字）；practices 4–5 条（summary 40–160 字、example 20–160 字）。
5. replyPlaybook：pauseSteps 4–6 条；angles 5–7 个；nextLines 5–7 条（when 80 字内、say 用自然口语、why 说明原因）；techniques 5–7 个；avoid 5–7 条。nextLines、angles 要可直接用于明天的对话；不要教用户冷暴力、操控或试探。
6. 如果不同聊天里的表现不同，要明确写出“在不同关系里呈现了不同侧面”，不要强行合成单一人格。尊重所有“人工纠偏”和最新总结；已被用户否定的内容不得写回。不要暴露电话、账号、详细住址等敏感信息。
7. 证据不足处写明“从现有总结看”或“可能”；空泛的“你是一个温柔的人”不能单独作为结论。
8. futureOutlook 是“上帝视角”的人生发展与未来规划，基于已有总结拉远到阶段和趋势，不能预言或编造。trajectory 180–320 字：概括当前的人生章节、主线、反复主题、最可能延续的方向与关键未知；turningPoints 3–5 条（写清时间/事件以及它改变了什么）；scenarios 2–3 个（horizon 用“未来 3–6 个月”或“未来 6–12 个月”，title 是情境主题，ifThen 用“如果继续…那么…；如果…则…”写条件推演，signals 写 2–4 个可观察的早期信号）；compass 3–5 条未来 3–6 个月最重要的选择原则或行动方向。每条都要能追溯到前面的事实与模式，不是算命，也不要把单一趋势说成必然。
9. 如不同资料相互矛盾，并列时间和条件，不强行统一。未来推演要给出多种可能，保持开放。

严格返回 JSON：
{"headline":"总览标题，30字内","overview":"200-360字总览","deepDives":[{"dimension":"维度名","lens":"荣格视角|人本主义视角|关系系统|发展视角","insight":"明确判断","evidence":"具体证据与来源聊天","mechanism":"机制与触发条件","nuance":"反例或边界","impact":"好处与代价","action":"可试的小实验"}],"futureOutlook":{"trajectory":"180-320字的发展主线与关键未知","turningPoints":["时间/事件→改变了什么"],"scenarios":[{"horizon":"未来 3–6 个月","title":"情境主题","ifThen":"如果继续……那么……；如果……则……","signals":"可观察的早期信号"}],"compass":["未来 3–6 个月的选择原则或行动方向"]},"traits":[{"title":"特质/角色","summary":"40-140字，跨聊天观察","example":"具体例子（可为空）"}],"strengths":[{"title":"做得好的地方","summary":"40-160字","example":"在哪个聊天里如何体现"}],"growthAreas":[{"title":"可以练习的地方","summary":"具体行为与可能影响","example":"替代做法或小练习"}],"relationships":[{"chat":"聊天名","otherIdentity":"对方是谁/你眼中的对方","yourIdentity":"在这段关系里你是谁、呈现怎样的自己","dynamic":"互动模式与双方各自的贡献"}],"communicationPatterns":["沟通习惯/关系模式"],"replyPlaybook":{"pauseSteps":["回复前先停一下的步骤"],"angles":[{"name":"思考角度","hint":"什么时候用、先问自己什么"}],"nextLines":[{"when":"场景","say":"下一句可以怎么说（自然口语）","why":"为什么这样说"}],"techniques":[{"name":"思考技术","how":"具体怎么做"}],"avoid":["容易让关系变差的做法或说法"]},"practices":[{"title":"这周的小练习","summary":"具体怎么做","example":"可执行的小步骤"}]}`,
    { temperature: 0.35, maxTokens: 8192 },
  );
  const rawTraits = cleanItems(raw.traits, 6, true);
  const rawStrengths = cleanItems(raw.strengths, 6);
  const rawGrowth = cleanItems(raw.growthAreas, 6);
  const rawPractices = cleanItems(raw.practices, 6);
  const rawDeepDives: SelfPortraitDeepDive[] = Array.isArray(raw.deepDives)
    ? raw.deepDives
        .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
        .map((item) => ({
          dimension: cleanText(item.dimension, 60),
          lens: cleanText(item.lens, 50),
          insight: cleanText(item.insight, 300),
          evidence: cleanText(item.evidence, 520),
          mechanism: cleanText(item.mechanism, 420),
          nuance: cleanText(item.nuance, 320),
          impact: cleanText(item.impact, 280),
          action: cleanText(item.action, 240),
        }))
        .filter((item) => item.dimension && item.insight && item.evidence && item.mechanism && item.impact && item.action)
        .slice(0, 8)
    : [];
  const rawRelationships: PortraitRelationship[] = Array.isArray(raw.relationships)
    ? raw.relationships
        .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
        .map((item) => ({
          chat: cleanText(item.chat, 60),
          otherIdentity: cleanText(item.otherIdentity, 420),
          yourIdentity: cleanText(item.yourIdentity, 420),
          dynamic: cleanText(item.dynamic, 620),
        }))
        .filter((item) => item.chat && item.otherIdentity && item.yourIdentity && item.dynamic)
        .slice(0, 10)
    : [];
  const rawPlay = raw.replyPlaybook && typeof raw.replyPlaybook === 'object' && !Array.isArray(raw.replyPlaybook)
    ? raw.replyPlaybook as Record<string, unknown>
    : {};
  const angles = Array.isArray(rawPlay.angles)
    ? rawPlay.angles
        .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
        .map((item) => ({ name: cleanText(item.name, 36), hint: cleanText(item.hint, 280) }))
        .filter((item) => item.name && item.hint)
        .slice(0, 10)
    : [];
  const nextLines = Array.isArray(rawPlay.nextLines)
    ? rawPlay.nextLines
        .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
        .map((item) => ({ when: cleanText(item.when, 160), say: cleanText(item.say, 320), why: cleanText(item.why, 220) }))
        .filter((item) => item.when && item.say)
        .slice(0, 10)
    : [];
  const techniques = Array.isArray(rawPlay.techniques)
    ? rawPlay.techniques
        .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
        .map((item) => ({ name: cleanText(item.name, 48), how: cleanText(item.how, 320) }))
        .filter((item) => item.name && item.how)
        .slice(0, 10)
    : [];
  const rawFuture = raw.futureOutlook && typeof raw.futureOutlook === 'object' && !Array.isArray(raw.futureOutlook)
    ? raw.futureOutlook as Record<string, unknown>
    : null;
  const futureScenarios = rawFuture && Array.isArray(rawFuture.scenarios)
    ? rawFuture.scenarios
        .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
        .map((item) => ({
          horizon: cleanText(item.horizon, 40), title: cleanText(item.title, 80),
          ifThen: cleanText(item.ifThen, 520), signals: cleanText(item.signals, 320),
        }))
        .filter((item) => item.horizon && item.title && item.ifThen && item.signals)
        .slice(0, 4)
    : [];
  const futureOutlook = rawFuture && cleanText(rawFuture.trajectory, 1400) && futureScenarios.length
    ? {
        trajectory: cleanText(rawFuture.trajectory, 1400),
        turningPoints: cleanList(rawFuture.turningPoints, 6, 300),
        scenarios: futureScenarios,
        compass: cleanList(rawFuture.compass, 6, 260),
      }
    : undefined;
  const overview = cleanText(raw.overview, 1800);
  if (!overview) throw new Error('AI 没有返回可用的自我画像，请重试。');
  const portrait: SelfPortraitDoc = {
    generatedAt: now,
    model: config.model || 'deepseek-flash',
    sourceChatCount: chatIds.length,
    sourceSummaryCount: summaryCount,
    headline: cleanText(raw.headline, 60) || '来自聊天总结的自我画像',
    overview,
    traits: rawTraits,
    strengths: rawStrengths,
    growthAreas: rawGrowth,
    relationships: rawRelationships,
    ...(rawDeepDives.length ? { deepDives: rawDeepDives } : {}),
    ...(futureOutlook ? { futureOutlook } : {}),
    communicationPatterns: cleanList(raw.communicationPatterns, 12, 220),
    replyPlaybook: {
      pauseSteps: cleanList(rawPlay.pauseSteps, 8, 220),
      angles,
      nextLines,
      techniques,
      avoid: cleanList(rawPlay.avoid, 12, 220),
    },
    practices: rawPractices,
  };
  workspace.selfPortrait = portrait;
  workspace.updatedAt = now;
  return portrait;
}
