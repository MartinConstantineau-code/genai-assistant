import type {
  Conversation,
  ConversationTemplate,
  IndexedDocument,
  MoodEntry,
  NovaSettings,
} from '../types';
import { DEFAULT_QUICK_REPLIES } from './novaData';
import { idbGet, idbSet } from './idb';

const KEYS = {
  conversations: 'nova_conversations_v1',
  documents: 'nova_documents_v1',
  memories: 'nova_memories_v1',
  moods: 'nova_moods_v1',
  journalDays: 'nova_journal_days_v1',
  achievements: 'nova_achievements_v1',
  settings: 'nova_settings_v1',
  customTemplates: 'nova_custom_templates_v1',
  totalMessages: 'nova_total_messages_v1',
  tombstones: 'nova_tombstones_v1',
} as const;

export interface DeletionTombstones {
  conversations: string[];
  documents: string[];
  memories: string[];
}

export const DEFAULT_SETTINGS: NovaSettings = {
  assistantName: 'Nova',
  tone: 'friendly',
  focusModeId: 'none',
  speakReplies: false,
  webSearch: false,
  thinkingMode: 'fast',
  preferLocalAi: true,
  cloudSyncEnabled: false,
  localAiProvider: 'webgpu',
  webGpuModel: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
  localServerUrl: 'http://localhost:11434',
  localServerModel: 'llama3.2',
  localEmbedModel: 'nomic-embed-text',
  autoFallbackToLocal: true,
  voiceEngine: 'auto',
  voiceName: 'Zephyr',
  darkMode: false,
  highContrast: false,
  textScale: 1.0,
  fontFamily: 'system',
  chatBubbleRadius: 18,
  accentTint: 'teal',
  bubbleTintStyle: 'soft',
  quickReplies: DEFAULT_QUICK_REPLIES,
  onboardingDone: false,
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage quota exceeded — IndexedDB holds the full copy
  }
}

export function loadSettings(): NovaSettings {
  const stored = safeRead<Partial<NovaSettings>>(KEYS.settings, {});
  return { ...DEFAULT_SETTINGS, ...stored };
}

export function saveSettings(settings: NovaSettings): void {
  safeWrite(KEYS.settings, settings);
}

export function loadConversations(): Conversation[] {
  return safeRead<Conversation[]>(KEYS.conversations, []);
}

export async function loadConversationsFromIdb(): Promise<Conversation[] | null> {
  return idbGet<Conversation[]>(KEYS.conversations);
}

export function saveConversations(conversations: Conversation[]): void {
  // Always persist full fidelity (including images) in IndexedDB
  void idbSet(KEYS.conversations, conversations);
  // Write a lightweight copy to localStorage for instant first-paint; if quota
  // is tight, strip inline base64 images from the localStorage mirror only.
  try {
    localStorage.setItem(KEYS.conversations, JSON.stringify(conversations));
  } catch {
    const light = conversations.map((c) => ({
      ...c,
      messages: c.messages.map((m) =>
        m.imageDataUrl && m.imageDataUrl.length > 8000 ? { ...m, imageDataUrl: undefined } : m
      ),
    }));
    safeWrite(KEYS.conversations, light);
  }
}

export function loadDocuments(): IndexedDocument[] {
  return safeRead<IndexedDocument[]>(KEYS.documents, []);
}

export async function loadDocumentsFromIdb(): Promise<IndexedDocument[] | null> {
  return idbGet<IndexedDocument[]>(KEYS.documents);
}

export function saveDocuments(docs: IndexedDocument[]): void {
  // Persist full documents + float embedding vectors in IndexedDB
  void idbSet(KEYS.documents, docs);
  // Keep localStorage lean by stripping large embedding vectors from the sync fallback
  const light = docs.map((d) => ({
    ...d,
    chunks: d.chunks.map(({ embedding: _emb, ...rest }) => rest),
  }));
  safeWrite(KEYS.documents, light);
}

export function loadMemories(): string[] {
  return safeRead<string[]>(KEYS.memories, []);
}

export function saveMemories(memories: string[]): void {
  safeWrite(KEYS.memories, memories.slice(0, 50));
}

export function loadMoods(): MoodEntry[] {
  return safeRead<MoodEntry[]>(KEYS.moods, []);
}

export function saveMoods(moods: MoodEntry[]): void {
  safeWrite(KEYS.moods, moods.slice(-400));
}

export function loadJournalDays(): string[] {
  return safeRead<string[]>(KEYS.journalDays, []);
}

export function saveJournalDays(days: string[]): void {
  safeWrite(KEYS.journalDays, days);
}

export function loadAchievements(): string[] {
  return safeRead<string[]>(KEYS.achievements, []);
}

export function saveAchievements(ids: string[]): void {
  safeWrite(KEYS.achievements, Array.from(new Set(ids)));
}

export function loadCustomTemplates(): ConversationTemplate[] {
  return safeRead<ConversationTemplate[]>(KEYS.customTemplates, []);
}

export function saveCustomTemplates(templates: ConversationTemplate[]): void {
  safeWrite(KEYS.customTemplates, templates);
}

export function loadTotalMessages(): number {
  return safeRead<number>(KEYS.totalMessages, 0);
}

export function saveTotalMessages(count: number): void {
  safeWrite(KEYS.totalMessages, count);
}

export function loadTombstones(): DeletionTombstones {
  const raw = safeRead<Partial<DeletionTombstones>>(KEYS.tombstones, {});
  return {
    conversations: Array.isArray(raw.conversations) ? raw.conversations : [],
    documents: Array.isArray(raw.documents) ? raw.documents : [],
    memories: Array.isArray(raw.memories) ? raw.memories : [],
  };
}

export function saveTombstones(tombstones: DeletionTombstones): void {
  safeWrite(KEYS.tombstones, {
    conversations: Array.from(new Set(tombstones.conversations)).slice(-500),
    documents: Array.from(new Set(tombstones.documents)).slice(-500),
    memories: Array.from(new Set(tombstones.memories.map((m) => m.toLowerCase()))).slice(-500),
  });
}

export function recordDeletedConversation(id: string): void {
  const t = loadTombstones();
  if (!t.conversations.includes(id)) {
    t.conversations.push(id);
    saveTombstones(t);
  }
}

export function recordDeletedDocument(name: string): void {
  const t = loadTombstones();
  if (!t.documents.includes(name)) {
    t.documents.push(name);
    saveTombstones(t);
  }
}

export function clearDeletedDocument(name: string): void {
  const t = loadTombstones();
  if (t.documents.includes(name)) {
    t.documents = t.documents.filter((d) => d !== name);
    saveTombstones(t);
  }
}

export function recordDeletedMemory(fact: string): void {
  const key = fact.trim().toLowerCase();
  if (!key) return;
  const t = loadTombstones();
  if (!t.memories.includes(key)) {
    t.memories.push(key);
    saveTombstones(t);
  }
}

export function clearDeletedMemory(fact: string): void {
  const key = fact.trim().toLowerCase();
  if (!key) return;
  const t = loadTombstones();
  if (t.memories.includes(key)) {
    t.memories = t.memories.filter((m) => m !== key);
    saveTombstones(t);
  }
}

export function getDayKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export function computeJournalStreak(days: string[]): number {
  if (days.length === 0) return 0;
  const set = new Set(days);
  const cursor = new Date();
  if (!set.has(getDayKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!set.has(getDayKey(cursor))) return 0;
  }
  let streak = 0;
  while (set.has(getDayKey(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function exportAllBackup(
  overrides?: { conversations?: Conversation[]; documents?: IndexedDocument[] }
): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      app: 'Nova',
      version: 1,
      settings: loadSettings(),
      conversations: overrides?.conversations ?? loadConversations(),
      documents: overrides?.documents ?? loadDocuments(),
      memories: loadMemories(),
      moods: loadMoods(),
      journalDays: loadJournalDays(),
      achievements: loadAchievements(),
      customTemplates: loadCustomTemplates(),
      totalMessages: loadTotalMessages(),
    },
    null,
    2
  );
}

export function importAllBackup(jsonStr: string): boolean {
  try {
    const parsed = JSON.parse(jsonStr) as Record<string, unknown>;
    if (parsed.settings && typeof parsed.settings === 'object') {
      saveSettings({ ...DEFAULT_SETTINGS, ...(parsed.settings as Partial<NovaSettings>) });
    }
    if (Array.isArray(parsed.conversations)) saveConversations(parsed.conversations as Conversation[]);
    if (Array.isArray(parsed.documents)) saveDocuments(parsed.documents as IndexedDocument[]);
    if (Array.isArray(parsed.memories)) saveMemories(parsed.memories as string[]);
    if (Array.isArray(parsed.moods)) saveMoods(parsed.moods as MoodEntry[]);
    if (Array.isArray(parsed.journalDays)) saveJournalDays(parsed.journalDays as string[]);
    if (Array.isArray(parsed.achievements)) saveAchievements(parsed.achievements as string[]);
    if (Array.isArray(parsed.customTemplates)) {
      saveCustomTemplates(parsed.customTemplates as ConversationTemplate[]);
    }
    if (typeof parsed.totalMessages === 'number') saveTotalMessages(parsed.totalMessages);
    return true;
  } catch {
    return false;
  }
}
