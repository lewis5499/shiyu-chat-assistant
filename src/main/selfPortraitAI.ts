import type {
  ChatContext,
  ChatDigest,
  PortraitItem,
  PortraitRelationship,
  SelfPortraitDoc,
  Workspace,
} from '../shared/types';
import { formatFullDateTime } from '../shared/periods';
import { SPEAKER_ATTRIBUTION_RULES } from '../shared/speakerRules';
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
      const title = cleanText(item.title, 40);
      const summary = cleanText(item.summary, 360);
      if (!title || !summary) return null;
      const example = allowExample ? cleanText(item.example, 220) : '';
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
      yourSummary: safe(context.selfSummary || latest?.selfSummary || '', 360),
      rollingSummary: safe(context.rollingSummary || '', 360),
      recentHeadlines: digests.slice(-5).map((digest) => `${formatFullDateTime(digest.createdAt).slice(0, 10)} · ${safe(digest.headline, 50)}`),
      facts: context.facts.slice(-8).map((fact) => `${fact.kind}：${safe(fact.text, 90)}`),
      themes: context.themes.slice(0, 6).map((theme) => safe(theme, 20)),
      nextFocus: (latest?.nextFocus || []).slice(0, 3).map((item) => safe(item, 60)),
      correctionNotes: (context.correctionNotes || []).slice(-3).map((note) => safe(note.text, 140)),
    };
  });
  const summaryCount = chats.reduce((sum, chat) => sum + chat.summaryCount, 0);
  const source = JSON.stringify({ selfName: safe(workspace.selfName || '我', 30), totalChats: workspace.chats.length, chats }, null, 1);
  const raw = await chatJSON<Record<string, unknown>>(
    config,
    `你是“拾语”的自我成长教练，熟悉非暴力沟通、关系边界与反思性提问，但不做心理诊断、不贴人格或病理标签、不教操控他人的话术。你要基于用户与多个人的聊天总结、关于“你”的总结和长期记忆，生成一份温和、具体、可行动的自我画像与成长建议。只能依据输入，不编造；区分事实与推测，推测要用“可能/看起来/至少从这些总结里”。以用户自己的感受和选择为准。只返回 JSON 对象，不要 Markdown。`,
    `请为「${safe(workspace.selfName || '我', 30)}」生成一份**跨聊天的自我画像与成长分析**。资料是用户和多个聊天对象的既有总结、长期记忆、关于“你”的总结和人工纠偏，不是原始逐字聊天。
${source}

${SPEAKER_ATTRIBUTION_RULES}

目标：这个工具服务于用户自己的自我成长。请从多角度归纳：
- 我在不同关系中是谁、对方是谁：二者身份与互动模式（既看对方，也看“你”的样子）；
- 我做得好的地方、我的优势；
- 社交中可能的不足、盲点或过度使用的习惯（要温和、具体、可练习，不贴标签）；
- 我的沟通与关系模式；
- 下一句可以怎么说：给不同场景下的自然口语示例与思路；
- 回复时可以从哪些角度考虑、用什么思考技术（如事实—感受—需要—请求、先确认再回答、我句式、给选择、明确边界、延迟决定、复述确认、先问再答等）；
- 这周可以做的小练习。

要求：
1. 必须包含以下结构，数组保持非空且在数量上限内；所有内容用自然、具体的简体中文，不要口号、生造词或空泛鸡汤。
2. 证据不足处写明“从现有总结看”或“可能”，不要编造具体事件、时间或承诺；不要暴露任何电话、账号等敏感信息。
3. 对不足的描述要像教练而不是裁判：指出行为、可能的影响、可以替换的做法；避免“你就是自恋/回避型”等诊断式标签。
4. 尊重所有“人工纠偏”和最新总结；已被用户否定的内容不得写回。
5. relationships 里的 chat 要和输入聊天名一致（最多 8 个）；nextLines、angles 要可直接用于明天的对话；不要教用户冷暴力、操控或试探。
6. 如果不同聊天里的表现不同，请明确写出“在不同关系里你呈现了不同侧面”，不要强行合成单一人格。

严格返回 JSON：
{"headline":"总览标题，20字内","overview":"150-260字总览：你的关系底色、优势与最值得练习的一点","traits":[{"title":"特质/角色","summary":"1-2句，跨聊天观察"}],"strengths":[{"title":"做得好的地方","summary":"...","example":"在哪个聊天里如何体现"}],"growthAreas":[{"title":"可以练习的地方","summary":"具体行为、可能影响","example":"替代做法或小练习"}],"relationships":[{"chat":"聊天名","otherIdentity":"对方是谁/你眼中的对方","yourIdentity":"在这段关系里你是谁、呈现怎样的自己","dynamic":"互动模式与你的贡献"}],"communicationPatterns":["沟通习惯/关系模式"],"replyPlaybook":{"pauseSteps":["回复前先停一下的步骤"],"angles":[{"name":"思考角度","hint":"什么时候用、先问自己什么"}],"nextLines":[{"when":"场景","say":"下一句可以怎么说（自然口语）","why":"为什么这样说"}],"techniques":[{"name":"思考技术","how":"具体怎么做"}],"avoid":["容易让关系变差的做法或说法"]},"practices":[{"title":"这周的小练习","summary":"具体怎么做","example":"可执行的小步骤"}]}`,
    { temperature: 0.35, maxTokens: 8192 },
  );
  const rawTraits = cleanItems(raw.traits, 6, false);
  const rawStrengths = cleanItems(raw.strengths, 5);
  const rawGrowth = cleanItems(raw.growthAreas, 5);
  const rawPractices = cleanItems(raw.practices, 5);
  const rawRelationships: PortraitRelationship[] = Array.isArray(raw.relationships)
    ? raw.relationships
        .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
        .map((item) => ({
          chat: cleanText(item.chat, 60),
          otherIdentity: cleanText(item.otherIdentity, 300),
          yourIdentity: cleanText(item.yourIdentity, 300),
          dynamic: cleanText(item.dynamic, 400),
        }))
        .filter((item) => item.chat && item.otherIdentity && item.yourIdentity && item.dynamic)
        .slice(0, 8)
    : [];
  const rawPlay = raw.replyPlaybook && typeof raw.replyPlaybook === 'object' && !Array.isArray(raw.replyPlaybook)
    ? raw.replyPlaybook as Record<string, unknown>
    : {};
  const angles = Array.isArray(rawPlay.angles)
    ? rawPlay.angles
        .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
        .map((item) => ({ name: cleanText(item.name, 24), hint: cleanText(item.hint, 220) }))
        .filter((item) => item.name && item.hint)
        .slice(0, 8)
    : [];
  const nextLines = Array.isArray(rawPlay.nextLines)
    ? rawPlay.nextLines
        .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
        .map((item) => ({ when: cleanText(item.when, 120), say: cleanText(item.say, 240), why: cleanText(item.why, 160) }))
        .filter((item) => item.when && item.say)
        .slice(0, 8)
    : [];
  const techniques = Array.isArray(rawPlay.techniques)
    ? rawPlay.techniques
        .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
        .map((item) => ({ name: cleanText(item.name, 30), how: cleanText(item.how, 260) }))
        .filter((item) => item.name && item.how)
        .slice(0, 8)
    : [];
  const overview = cleanText(raw.overview, 1200);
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
    communicationPatterns: cleanList(raw.communicationPatterns, 8, 160),
    replyPlaybook: {
      pauseSteps: cleanList(rawPlay.pauseSteps, 6, 160),
      angles,
      nextLines,
      techniques,
      avoid: cleanList(rawPlay.avoid, 8, 160),
    },
    practices: rawPractices,
  };
  workspace.selfPortrait = portrait;
  workspace.updatedAt = now;
  return portrait;
}
