import type { ChatContext, Message, Report } from './types';

/**
 * Messages that have not been covered by a report or chat summary yet.
 * Newer data records exact message IDs, so importing an older message into the
 * middle of an already summarized range is still detected. Older reports without
 * a coveredMessageIds field keep the previous timestamp-based behaviour.
 */
export function reportDeltaMessages(messages: Message[], report: Report | undefined): Message[] {
  if (!report) return messages;
  if (Array.isArray(report.coveredMessageIds)) {
    const covered = new Set(report.coveredMessageIds);
    return messages.filter((m) => !covered.has(m.id));
  }
  return messages.filter((m) => m.timestamp > report.sourceMaxTs);
}

/**
 * A legacy chat context that has no coveredMessageIds cannot prove which messages
 * it has seen. Return everything once so the next summary rebuilds an exact
 * coverage map instead of silently skipping older, later-imported messages.
 */
export function contextDeltaMessages(messages: Message[], context: ChatContext): Message[] {
  if (!context.initialComplete) return messages;
  if (Array.isArray(context.coveredMessageIds)) {
    const covered = new Set(context.coveredMessageIds);
    return messages.filter((m) => !covered.has(m.id));
  }
  return messages;
}
