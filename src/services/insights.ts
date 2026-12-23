import type { Conversation } from '../types';

export interface UsageInsights {
  messagesSent: number;
  replies: number;
  estimatedTokens: number;
  activeDays: number;
  since: number | null;
  topTools: Array<{ name: string; count: number }>;
  conversations: number;
  starred: number;
}

export function computeInsights(conversations: Conversation[], totalMessages: number): UsageInsights {
  let replies = 0;
  let chars = 0;
  let starred = 0;
  const days = new Set<string>();
  const tools = new Map<string, number>();
  let since: number | null = null;

  for (const conv of conversations) {
    for (const m of conv.messages) {
      days.add(new Date(m.createdAt).toISOString().slice(0, 10));
      if (!since || m.createdAt < since) since = m.createdAt;
      if (m.role === 'user') {
        chars += m.text.length;
      } else {
        replies++;
        chars += m.text.length;
        if (m.starred) starred++;
        for (const t of m.toolsUsed ?? []) {
          tools.set(t, (tools.get(t) ?? 0) + 1);
        }
      }
    }
  }

  const topTools = Array.from(tools.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  return {
    messagesSent: totalMessages,
    replies,
    estimatedTokens: Math.round(chars / 4),
    activeDays: days.size,
    since,
    topTools,
    conversations: conversations.length,
    starred,
  };
}
