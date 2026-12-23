import type {
  Conversation,
  IndexedDocument,
  MoodEntry,
  ConversationTemplate,
} from '../types';

const USER_KEY = 'nova_user_id_v1';

/** Stable per-install user id. Users can copy it between devices to pair
 *  them onto the same server-side namespace. */
export function getUserId(): string {
  try {
    const existing = localStorage.getItem(USER_KEY);
    if (existing) return existing;
    const id = `u_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    localStorage.setItem(USER_KEY, id);
    return id;
  } catch {
    return 'default';
  }
}

export function setUserId(id: string): void {
  try {
    localStorage.setItem(USER_KEY, id.trim());
  } catch {
    // ignore
  }
}

export interface SyncSnapshot {
  conversations: Conversation[];
  memories: string[];
  moods: MoodEntry[];
  documents: IndexedDocument[];
  journalDays: string[];
  achievements: string[];
  customTemplates: ConversationTemplate[];
  totalMessages: number;
}

function headers(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'x-nova-user': getUserId(),
  };
}

/** Pulls the server-side merged state; null when unreachable or empty. */
export async function pullSyncState(): Promise<Partial<SyncSnapshot> | null> {
  try {
    const res = await fetch('/api/sync/pull', { headers: headers() });
    if (!res.ok) return null;
    const data = await res.json();
    if (data.empty) return null;
    return data as Partial<SyncSnapshot>;
  } catch {
    return null;
  }
}

/** Pushes the local snapshot; the server union-merges and returns the
 *  canonical merged state, which callers should adopt. */
export async function pushSyncState(snapshot: SyncSnapshot): Promise<SyncSnapshot | null> {
  try {
    const res = await fetch('/api/sync/push', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(snapshot),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return (data.state as SyncSnapshot) ?? null;
  } catch {
    return null;
  }
}

/** Merges a server snapshot into local state using the same union rules as
 *  the server (conversations by id+updatedAt; sets unioned). */
export function mergeServerIntoLocal(
  local: SyncSnapshot,
  server: Partial<SyncSnapshot>
): SyncSnapshot {
  const convMap = new Map<string, Conversation>();
  for (const c of local.conversations) convMap.set(c.id, c);
  for (const c of server.conversations ?? []) {
    const existing = convMap.get(c.id);
    if (!existing || c.updatedAt >= existing.updatedAt) convMap.set(c.id, c);
  }

  const memSet = new Map<string, string>();
  for (const m of local.memories) memSet.set(m.toLowerCase(), m);
  for (const m of server.memories ?? []) memSet.set(m.toLowerCase(), m);

  const moodMap = new Map<string, MoodEntry>();
  for (const m of local.moods) moodMap.set(m.id, m);
  for (const m of server.moods ?? []) moodMap.set(m.id, m);

  const docMap = new Map<string, IndexedDocument>();
  for (const d of local.documents) docMap.set(d.name, d);
  for (const d of server.documents ?? []) {
    const existing = docMap.get(d.name);
    if (!existing || d.addedAt >= existing.addedAt) docMap.set(d.name, d);
  }

  const tplMap = new Map<string, ConversationTemplate>();
  for (const t of local.customTemplates) tplMap.set(t.id, t);
  for (const t of server.customTemplates ?? []) tplMap.set(t.id, t);

  return {
    conversations: Array.from(convMap.values()).sort((a, b) => b.updatedAt - a.updatedAt),
    memories: Array.from(memSet.values()),
    moods: Array.from(moodMap.values()),
    documents: Array.from(docMap.values()),
    journalDays: Array.from(new Set([...local.journalDays, ...(server.journalDays ?? [])])),
    achievements: Array.from(new Set([...local.achievements, ...(server.achievements ?? [])])),
    customTemplates: Array.from(tplMap.values()),
    totalMessages: Math.max(local.totalMessages, server.totalMessages ?? 0),
  };
}
