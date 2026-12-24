import type {
  ChatContext,
  ChatDigest,
  ChatMemoryMapDoc,
  MemoryMapNode,
  Workspace,
} from '../shared/types';
import { formatFullDateTime } from '../shared/periods';
import { SPEAKER_ATTRIBUTION_RULES } from '../shared/speakerRules';
import { DEEP_ANALYSIS_RULES } from '../shared/analysisRules';
import { chatJSON, DeepSeekConfig, maskSensitive } from './deepseek';

const MAX_MAP_NODES = 180;
const MAX_BRANCHES = 10;
const MAX_CHILDREN = 8;
const MAX_DEPTH = 5;

function safeMask(text: string, mask: boolean): string {
  return mask ? maskSensitive(text) : text;
}

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function compactDigests(digests: ChatDigest[]): unknown[] {
  return [...digests]
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-20)
    .map((digest) => ({
      date: formatFullDateTime(digest.createdAt).slice(0, 16),
      mode: digest.mode,
      messageCount: digest.messageCount,
      headline: digest.headline.slice(0, 90),
      summary: digest.summary.slice(0, 900),
      selfSummary: (digest.selfSummary || '').slice(0, 900),
      keyPoints: digest.keyPoints.slice(0, 8).map((point) => ({ title: point.title, detail: point.detail.slice(0, 260), evidenceIds: point.evidenceIds })),
      newTopics: digest.newTopics.slice(0, 8),
      nextFocus: digest.nextFocus.slice(0, 5),
    }));
}

function compactContext(context: ChatContext): unknown {
  return {
    rollingSummary: (context.rollingSummary || '').slice(0, 2500),
    selfSummary: (context.selfSummary || '').slice(0, 1600),
    facts: context.facts.slice(-40).map((fact) => ({ text: fact.text.slice(0, 160), kind: fact.kind, sourceMessageId: fact.sourceMessageId || null })),
    themes: context.themes.slice(0, 12),
    correctionNotes: (context.correctionNotes || []).slice(-10).map((note) => note.text.slice(0, 300)),
  };
}

function validEvidenceIds(ws: Workspace, chatId: string, context: ChatContext): Set<string> {
  const ids = new Set<string>();
  for (const digest of ws.digests.filter((item) => item.chatId === chatId)) {
    digest.evidenceIds.forEach((id) => ids.add(id));
    digest.keyPoints.forEach((point) => point.evidenceIds.forEach((id) => ids.add(id)));
  }
  context.facts.forEach((fact) => { if (fact.sourceMessageId) ids.add(fact.sourceMessageId); });
  return ids;
}

interface SanitizeState { count: number; validIds: Set<string> }

function sanitizeNodes(raw: unknown, prefix: string, depth: number, state: SanitizeState): MemoryMapNode[] {
  if (!Array.isArray(raw) || depth > MAX_DEPTH || state.count >= MAX_MAP_NODES) return [];
  const out: MemoryMapNode[] = [];
  for (const [index, item] of raw.slice(0, MAX_CHILDREN).entries()) {
    if (state.count >= MAX_MAP_NODES) break;
    if (!item || typeof item !== 'object') continue;
    const value = item as Record<string, unknown>;
    const title = cleanText(value.title, 80);
    if (!title) continue;
    state.count += 1;
    const id = `${prefix}-${index}`;
    const summary = cleanText(value.summary, 600);
    const evidenceIds = Array.isArray(value.evidenceIds)
      ? [...new Set(value.evidenceIds.filter((ev): ev is string => typeof ev === 'string' && state.validIds.has(ev)))].slice(0, 8)
      : [];
    const children = sanitizeNodes(value.children, id, depth + 1, state).slice(0, 6);
    out.push({
      id,
      title,
      ...(summary ? { summary } : {}),
      ...(evidenceIds.length ? { evidenceIds } : {}),
      ...(children.length ? { children } : {}),
    });
  }
  return out;
}

function findNode(nodes: MemoryMapNode[], id: string, depth = 1): { node: MemoryMapNode; depth: number; path: string[] } | null {
  for (const node of nodes) {
    if (node.id === id) return { node, depth, path: [node.title] };
    if (node.children?.length) {
      const found = findNode(node.children, id, depth + 1);
      if (found) return { node: found.node, depth: found.depth, path: [node.title, ...found.path] };
    }
  }
  return null;
}

function countNodes(nodes: MemoryMapNode[]): number {
  return nodes.reduce((sum, node) => sum + 1 + countNodes(node.children || []), 0);
}

const MAP_SYSTEM = '你是“拾语”的长期记忆整理师。你要把已经生成的聊天总结和长期记忆，整理成一份可以逐层点开的思维导图。不要重新编造原文，不要调用工具，只基于输入中已有的信息。' + DEEP_ANALYSIS_RULES + ' 只返回 JSON 对象，不要 Markdown。';

async function mapSource(ws: Workspace, chatId: string, context: ChatContext, mask: boolean): Promise<string> {
  const digests = ws.digests.filter((item) => item.chatId === chatId);
  const snapshot = {
    digests: compactDigests(digests),
    context: compactContext(context),
    currentVersion: context.version,
  };
  return safeMask(JSON.stringify(snapshot, null, 1), mask);
}

export async function generateDeepSeekChatMemoryMapInWorkspace(
  workspace: Workspace,
  chatId: string,
  config: DeepSeekConfig,
  opts: { now?: number } = {},
): Promise<ChatMemoryMapDoc> {
  const now = opts.now ?? Date.now();
  const chat = workspace.chats.find((item) => item.id === chatId);
  if (!chat) throw new Error('找不到这个聊天。');
  const context = workspace.contexts[chatId];
  if (!context) throw new Error('这个聊天还没有总结，暂时不能生成记忆导图。请先手动生成一次总结。');
  const digests = workspace.digests.filter((item) => item.chatId === chatId);
  if (digests.length === 0 && context.facts.length === 0 && !context.rollingSummary) {
    throw new Error('还没有可整理的摘要和长期记忆，请先手动生成一次总结。');
  }
  const mask = config.mask !== false;
  const source = await mapSource(workspace, chatId, context, mask);
  const raw = await chatJSON<{ rootTitle?: string; branches?: unknown[] }>(
    config,
    MAP_SYSTEM,
    `请把下面「${safeMask(chat.name, mask)}」的已有总结和长期记忆，整理成一份**层层展开的思维导图**。这些是已经由你总结过的内容，不需要重新阅读原始聊天。
${source}

${SPEAKER_ATTRIBUTION_RULES}

必须包含这些一级维度（名称和顺序尽量一致；没有内容的维度用一个“暂无记录”的叶子节点说明，不要编造）：
1. 时间主线：按时间阶段串起这段关系/事情的发展、关键转折和各阶段变化；
2. 事件主线：重要事件、决定、约定、未完成事项及其起因、经过、结果和影响；
3. 人物与关系：对方、你、重要人物，以及关系位置、互动模式、角色和循环；
4. 关于你：你的近况、想法、情绪、需要、偏好、计划、在关系/事件中的角色与变化；
5. 偏好与习惯：口味、作息、兴趣、沟通方式、雷点、边界等；
6. 话题脉络：反复聊的话题及演进；
7. 后续跟进：待确认、待兑现、值得继续聊的事；
8. 深层模式与例外：反复出现的动力、矛盾/冲突、反例和变化（不要做心理诊断或贴标签）。
如果已有“人工纠偏/纠偏备注”，必须优先遵守，已被用户否定的内容不得写回。

层级与规模：
- 一级：上面的 8 个维度（有纠偏时可加“人工纠偏”作为第 9 个）。
- 二级：每个一级下 2–5 个主题/阶段/类别（用 children 表示），先给结论性主题。
- 三级：在真正有细节的二级下再放 1–4 个更细的子节点；不要把全部内容堆成扁平列表，也不要为了凑层级重复父节点。
- 总节点控制在 45–80 个；每个节点都要有简洁的 title（≤24字）和具体 summary（1–4 句，≤180字），不能只写空泛标题或“暂无”以外的空话。summary 要包括可核对的事实、条件、原因、影响或例外；不要只罗列关键词。
- 同一事件要在时间、事件、人物、偏好等不同视角中被恰当地串联，但不要机械重复；若摘要之间冲突，以较晚时间且有证据的说法为准，并在节点中写明条件/不确定性。
- 每个节点可以带 evidenceIds，只能原样使用输入里出现过的消息 ID；没有就留空。不要编造。
- rootTitle 用「${safeMask(chat.name, mask)} · 记忆导图」。
- summary 用自然、具体的简体中文；不要口号和生造词。先保证覆盖与证据，再控制长度，不要为了短而丢掉关键细节。

严格返回 JSON：
{"rootTitle":"...","branches":[{"title":"时间主线","summary":"维度说明","children":[{"title":"阶段/主题","summary":"...","children":[{"title":"细节","summary":"..."}],"evidenceIds":["m_..."]}]}]}`,
    { temperature: 0.2, maxTokens: 8192 },
  );
  const validIds = validEvidenceIds(workspace, chatId, context);
  const state: SanitizeState = { count: 0, validIds };
  const branches = sanitizeNodes(
    Array.isArray(raw?.branches) ? raw.branches.slice(0, MAX_BRANCHES) : [],
    'map-b',
    1,
    state,
  );
  if (branches.length === 0) throw new Error('AI 没有返回可用的导图结构，请重试。');
  const rootTitle = cleanText(raw?.rootTitle, 80) || `${chat.name} · 记忆导图`;
  const memoryMap: ChatMemoryMapDoc = {
    rootTitle,
    branches,
    generatedAt: now,
    model: config.model || 'deepseek-flash',
    fromContextVersion: context.version,
  };
  context.memoryMap = memoryMap;
  context.updatedAt = now;
  workspace.updatedAt = now;
  return memoryMap;
}

export async function expandDeepSeekChatMemoryMapNodeInWorkspace(
  workspace: Workspace,
  chatId: string,
  nodeId: string,
  config: DeepSeekConfig,
  opts: { now?: number } = {},
): Promise<MemoryMapNode[]> {
  const now = opts.now ?? Date.now();
  const chat = workspace.chats.find((item) => item.id === chatId);
  if (!chat) throw new Error('找不到这个聊天。');
  const context = workspace.contexts[chatId];
  const memoryMap = context?.memoryMap;
  if (!context || !memoryMap) throw new Error('请先点「AI 生成细致导图」，再展开节点。');
  const found = findNode(memoryMap.branches, nodeId);
  if (!found) throw new Error('找不到这个导图节点，请重新生成导图。');
  if (found.node.children?.length) throw new Error('这个节点已经有子节点，请展开它的子节点继续看，或重新生成导图。');
  if (found.depth >= MAX_DEPTH) throw new Error('这一层已经足够细了；继续查看已有子节点或重新生成导图即可。');
  const existingCount = countNodes(memoryMap.branches);
  if (existingCount >= MAX_MAP_NODES - 4) throw new Error('导图节点已经很多了，建议重新生成一份更聚焦的导图。');
  const mask = config.mask !== false;
  const source = await mapSource(workspace, chatId, context, mask);
  const raw = await chatJSON<{ children?: unknown[] }>(
    config,
    MAP_SYSTEM,
    `这是「${safeMask(chat.name, mask)}」记忆导图中的一个节点，请把它**继续向下展开**为 2–4 个更细的子节点。
【从根到当前节点的路径】
${found.path.map((title) => `- ${safeMask(title, mask)}`).join('\n')}
【当前节点】
标题：${safeMask(found.node.title, mask)}
说明：${safeMask(found.node.summary || '（无）', mask)}

【可参考的已有总结与长期记忆】
${source}

${SPEAKER_ATTRIBUTION_RULES}

要求：
- 只补充当前节点里更细的事实、例证、子阶段或具体表现；不要简单重复当前节点已经说过的原句，不要编造输入中没有的事实，也不要调用工具。
- 每个子节点给出 title（≤20字）和 1–3 句 summary（≤120字）；内容足够时可以再带 1–2 个 grandchildren；如果没有更细的信息，就返回 1 个说明“暂无更细记录”的叶子节点。
- 优先遵守“人工纠偏”；已被用户否定的内容不要写回。
- evidenceIds 只能使用输入中出现过的消息 ID；没有就留空。
- 最多 4 个直接子节点，总新增节点不超过 12 个。

严格返回 JSON：{"children":[{"title":"更细的子节点","summary":"...","children":[{"title":"...","summary":"..."}],"evidenceIds":["m_..."]}]}`,
    { temperature: 0.2, maxTokens: 4096 },
  );
  const validIds = validEvidenceIds(workspace, chatId, context);
  const state: SanitizeState = { count: 0, validIds };
  const children = sanitizeNodes(Array.isArray(raw?.children) ? raw.children.slice(0, 4) : [], `${nodeId}-e`, found.depth + 1, state);
  if (children.length === 0) throw new Error('AI 没有返回可展开的内容，请重试或重新生成导图。');
  found.node.children = children;
  memoryMap.model = config.model || memoryMap.model;
  context.updatedAt = now;
  workspace.updatedAt = now;
  return children;
}
