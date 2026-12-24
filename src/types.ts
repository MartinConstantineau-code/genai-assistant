export type MessageRole = 'user' | 'assistant' | 'system';

export interface WebSource {
  url: string;
  title?: string;
}

export interface ChatMessage {
  id: string;
  role: MessageRole;
  text: string;
  createdAt: number;
  imageDataUrl?: string;
  attachmentName?: string;
  sources?: string[];
  webSources?: WebSource[];
  toolsUsed?: string[];
  starred?: boolean;
  error?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  instructions?: string;
  templateId?: string;
  pinned?: boolean;
  messages: ChatMessage[];
}

export interface RagChunk {
  id: string;
  docName: string;
  chunkIndex: number;
  content: string;
  embedding?: number[];
}

export type AnnotationColor = 'amber' | 'teal' | 'rose' | 'sky';
export type AnnotationKind = 'highlight' | 'note' | 'text';

export interface DocumentAnnotation {
  id: string;
  kind: AnnotationKind;
  color: AnnotationColor;
  /** 1-indexed PDF page number for visual page highlights & sticky notes */
  page?: number;
  /** Normalized 0..1 coordinates relative to the rendered PDF page */
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** Quoted text excerpt (for text highlights or passages) */
  quote?: string;
  /** User's written annotation note */
  note: string;
  createdAt: number;
}

export interface IndexedDocument {
  name: string;
  addedAt: number;
  sizeBytes: number;
  chunks: RagChunk[];
  annotations?: DocumentAnnotation[];
  hasPdfBlob?: boolean;
}

export interface MoodEntry {
  id: string;
  at: number;
  mood: number; // 1 to 5
  note: string;
}

export type PersonalityTone = 'concise' | 'friendly' | 'formal';

export interface FocusModeDef {
  id: string;
  name: string;
  emoji: string;
  instructions: string;
  disabledTools: string[];
}

export interface ConversationTemplate {
  id: string;
  name: string;
  emoji: string;
  instructions: string;
  custom?: boolean;
}

export type ThinkingMode = 'fast' | 'deep';
export type VoiceEngine = 'auto' | 'local';
export type NovaVoiceName = 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir';
export type LocalAiProvider = 'webgpu' | 'chrome-ai' | 'ollama';
export type AccentTint = 'teal' | 'ocean' | 'indigo' | 'amber' | 'rose' | 'slate';
export type BubbleTintStyle = 'soft' | 'solid' | 'outlined';
export type AppFontFamily = 'system' | 'inter' | 'serif' | 'mono';

export interface NovaSettings {
  assistantName: string;
  tone: PersonalityTone;
  focusModeId: string;
  speakReplies: boolean;
  webSearch: boolean;
  thinkingMode: ThinkingMode;
  /** When true, chat runs on-device / local AI first instead of cloud Gemini */
  preferLocalAi: boolean;
  /** Opt-in cross-device cloud sync. Off means personal data stays on this device. */
  cloudSyncEnabled: boolean;
  /** Which local AI engine to use on Web */
  localAiProvider: LocalAiProvider;
  /** Selected WebGPU MLC model id */
  webGpuModel: string;
  /** Local Ollama / LM Studio / llama.cpp base URL */
  localServerUrl: string;
  /** Selected model name on local Ollama / LM Studio server */
  localServerModel: string;
  /** Optional local embedding model on Ollama (e.g. nomic-embed-text) */
  localEmbedModel: string;
  /** Automatically fall back to local AI when offline or cloud fails */
  autoFallbackToLocal: boolean;
  voiceEngine: VoiceEngine;
  voiceName: NovaVoiceName;
  darkMode: boolean;
  highContrast: boolean;
  textScale: number;
  /** Application font family */
  fontFamily: AppFontFamily;
  /** Chat bubble corner radius in px (4–28) */
  chatBubbleRadius: number;
  /** Accent tint palette */
  accentTint: AccentTint;
  /** User & assistant bubble tint treatment */
  bubbleTintStyle: BubbleTintStyle;
  quickReplies: string[];
  onboardingDone: boolean;
}

export type ActiveView =
  | 'chat'
  | 'automation'
  | 'media'
  | 'documents'
  | 'memories'
  | 'wellbeing'
  | 'achievements'
  | 'starred'
  | 'settings';

export interface Reminder {
  id: string;
  text: string;
  dueAt: number;
  createdAt: number;
  done: boolean;
  fired: boolean;
}

export interface Routine {
  id: string;
  prompt: string;
  timeHHMM: string;
  repeat: 'once' | 'daily' | 'weekdays' | 'weekly';
  nextRunAt: number;
  createdAt: number;
  enabled: boolean;
}

export interface NovaNotification {
  id: string;
  kind: 'reminder' | 'routine' | 'briefing';
  title: string;
  body: string;
  at: number;
  delivered: boolean;
}

export interface AgentOverview {
  reminders: Reminder[];
  routines: Routine[];
  notifications: NovaNotification[];
  locationName: string | null;
}
