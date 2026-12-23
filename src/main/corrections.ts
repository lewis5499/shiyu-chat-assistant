import type {
  ChatContext,
  ChatCorrectionRequest,
  ChatDigest,
  MemoryFact,
  Workspace,
} from '../shared/types';

const FACT_KINDS = ['person', 'preference', 'event', 'topic'] as const;

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function cleanList(value: unknown, maxItems: number, maxLength: number): string[] {
  return Array.isArray(value)
    ? [...new Set(value.map((item) => cleanText(item, maxLength)).filter(Boolean))].slice(0, maxItems)
    : [];
}

/**
 * Apply a local, user-authored correction to the latest chat digest and its
 * long-term context. Deliberately does not call any AI endpoint: the user owns
 * these edits, and future manual summaries receive them as authoritative notes.
 */
export function applyChatCorrection(
  workspace: Workspace,
  req: ChatCorrectionRequest,
  now = Date.now(),
): { digest: ChatDigest; context: ChatContext } {
  const context = workspace.contexts[req.chatId];
  if (!context) throw new Error('这个聊天还没有总结，暂时不能纠偏。请先手动生成一次总结。');
  const digest = workspace.digests
    .filter((item) => item.chatId === req.chatId)
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  if (!digest) throw new Error('还没有可纠偏的总结，请先生成一次总结。');

  const headline = cleanText(req.headline, 80);
  const summary = cleanText(req.summary, 2000);
  if (!headline || !summary) throw new Error('摘要标题和摘要不能为空。');

  const oldKeyPoints = digest.keyPoints;
  const rawKeyPoints = Array.isArray(req.keyPoints) ? req.keyPoints : [];
  const keyPoints: ChatDigest['keyPoints'] = rawKeyPoints
    .slice(0, 8)
    .map((point, index) => {
      const old = oldKeyPoints[index];
      let title = cleanText(point?.title, 60);
      let detail = cleanText(point?.detail, 220);
      if (!title && !detail) return null;
      if (!title) title = detail.slice(0, 44);
      if (!detail) detail = title;
      return {
        title,
        detail,
        isNew: old?.isNew ?? false,
        evidenceIds: old?.evidenceIds ?? [],
      };
    })
    .filter((point): point is ChatDigest['keyPoints'][number] => !!point);

  const oldFactById = new Map(context.facts.map((fact) => [fact.id, fact]));
  const usedFactIds = new Set<string>();
  const rawFacts = Array.isArray(req.facts) ? req.facts : [];
  const facts: MemoryFact[] = [];
  for (const [index, raw] of rawFacts.slice(0, 30).entries()) {
    const text = cleanText(raw?.text, 300);
    if (!text) continue;
    const old = raw?.id ? oldFactById.get(raw.id) : undefined;
    let id = old?.id || `fact_user_${now}_${index}`;
    while (!old && usedFactIds.has(id)) id = `${id}_${index}`;
    usedFactIds.add(id);
    facts.push({
      id,
      text,
      kind: old?.kind || (FACT_KINDS.includes(raw?.kind as (typeof FACT_KINDS)[number]) ? raw!.kind as MemoryFact['kind'] : 'topic'),
      addedAt: old?.addedAt ?? now,
      ...(old?.sourceMessageId ? { sourceMessageId: old.sourceMessageId } : {}),
    });
  }

  const removeNoteIds = new Set(Array.isArray(req.removeNoteIds) ? req.removeNoteIds.filter((id): id is string => typeof id === 'string') : []);
  const notes = (context.correctionNotes || []).filter((note) => !removeNoteIds.has(note.id));
  const noteText = cleanText(req.note, 1000);
  if (noteText) {
    notes.push({ id: `cn_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`, text: noteText, createdAt: now });
  }
  const correctionNotes = notes.slice(-20);

  digest.headline = headline;
  digest.summary = summary;
  const selfSummary = cleanText(req.selfSummary, 1200);
  if (selfSummary) digest.selfSummary = selfSummary;
  else delete digest.selfSummary;
  digest.keyPoints = keyPoints;
  digest.newTopics = cleanList(req.newTopics, 6, 28);
  digest.nextFocus = cleanList(req.nextFocus, 5, 90);
  digest.editedAt = now;

  context.rollingSummary = cleanText(req.rollingSummary, 4000) || summary;
  if (selfSummary) context.selfSummary = selfSummary;
  else delete context.selfSummary;
  context.facts = facts;
  context.themes = cleanList(req.themes, 12, 20);
  context.correctionNotes = correctionNotes;
  context.updatedAt = now;
  workspace.updatedAt = now;
  return { digest, context };
}
