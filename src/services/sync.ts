import type {
  Conversation,
  IndexedDocument,
  MoodEntry,
  ConversationTemplate,
} from '../types';
import { loadTombstones, saveTombstones } from './storage';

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
  deletedConversationIds?: string[];
  deletedDocumentNames?: string[];
  deletedMemories?: string[];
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

/** Pushes the local snapshot (plus tombstones); the server merges and returns
 *  the canonical state. Strips heavy embedding floats on the wire to stay fast. */
export async function pushSyncState(snapshot: SyncSnapshot): Promise<SyncSnapshot | null> {
  try {
    const tombstones = loadTombstones();
    const wirePayload: SyncSnapshot = {
      ...snapshot,
      documents: snapshot.documents.map((d) => ({
        ...d,
        chunks: d.chunks.map(({ embedding: _emb, ...rest }) => rest),
      })),
      deletedConversationIds: tombstones.conversations,
      deletedDocumentNames: tombstones.documents,
      deletedMemories: tombstones.memories,
    };
    const res = await fetch('/api/sync/push', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(wirePayload),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const merged = (data.state as SyncSnapshot) ?? null;
    if (merged) {
      saveTombstones({
        conversations: [
          ...tombstones.conversations,
          ...(merged.deletedConversationIds ?? []),
        ],
        documents: [
          ...tombstones.documents,
          ...(merged.deletedDocumentNames ?? []),
        ],
        memories: [
          ...tombstones.memories,
          ...(merged.deletedMemories ?? []),
        ],
      });
    }
    return merged;
  } catch {
    return null;
  }
}

/** Merges a server snapshot into local state using the same tombstone-aware
 *  rules as the server (conversations by id+updatedAt; deletions honored). */
export function mergeServerIntoLocal(
  local: SyncSnapshot,
  server: Partial<SyncSnapshot>
): SyncSnapshot {
  const tombstones = loadTombstones();
  const deletedConvs = new Set<string>([
    ...tombstones.conversations,
    ...(server.deletedConversationIds ?? []),
  ]);
  const deletedDocs = new Set<string>([
    ...tombstones.documents,
    ...(server.deletedDocumentNames ?? []),
  ]);
  const deletedMems = new Set<string>([
    ...tombstones.memories.map((m) => m.toLowerCase()),
    ...(server.deletedMemories ?? []).map((m) => m.toLowerCase()),
  ]);

  saveTombstones({
    conversations: Array.from(deletedConvs),
    documents: Array.from(deletedDocs),
    memories: Array.from(deletedMems),
  });

  const convMap = new Map<string, Conversation>();
  for (const c of local.conversations) {
    if (!deletedConvs.has(c.id)) convMap.set(c.id, c);
  }
  for (const c of server.conversations ?? []) {
    if (deletedConvs.has(c.id)) continue;
    const existing = convMap.get(c.id);
    if (!existing || c.updatedAt >= existing.updatedAt) convMap.set(c.id, c);
  }

  const memSet = new Map<string, string>();
  for (const m of local.memories) {
    if (!deletedMems.has(m.toLowerCase())) memSet.set(m.toLowerCase(), m);
  }
  for (const m of server.memories ?? []) {
    if (!deletedMems.has(m.toLowerCase())) memSet.set(m.toLowerCase(), m);
  }

  const moodMap = new Map<string, MoodEntry>();
  for (const m of local.moods) moodMap.set(m.id, m);
  for (const m of server.moods ?? []) moodMap.set(m.id, m);

  const docMap = new Map<string, IndexedDocument>();
  for (const d of local.documents) {
    if (!deletedDocs.has(d.name)) docMap.set(d.name, d);
  }
  for (const d of server.documents ?? []) {
    if (deletedDocs.has(d.name)) continue;
    const existing = docMap.get(d.name);
    // Preserve local semantic embeddings, local PDF blob flag, and merge annotations by id
    if (!existing) {
      docMap.set(d.name, d);
    } else {
      const mergedAnnMap = new Map<string, NonNullable<IndexedDocument['annotations']>[number]>();
      for (const a of existing.annotations ?? []) mergedAnnMap.set(a.id, a);
      for (const a of d.annotations ?? []) mergedAnnMap.set(a.id, a);
      const mergedAnnotations = Array.from(mergedAnnMap.values()).sort(
        (a, b) => a.createdAt - b.createdAt
      );
      const base = d.addedAt > existing.addedAt ? d : existing;
      docMap.set(d.name, {
        ...base,
        hasPdfBlob: existing.hasPdfBlob || base.hasPdfBlob,
        annotations: mergedAnnotations.length > 0 ? mergedAnnotations : undefined,
      });
    }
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
