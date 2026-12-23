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
}

export interface IndexedDocument {
  name: string;
  addedAt: number;
  sizeBytes: number;
  chunks: RagChunk[];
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

export interface NovaSettings {
  assistantName: string;
  tone: PersonalityTone;
  focusModeId: string;
  speakReplies: boolean;
  webSearch: boolean;
  darkMode: boolean;
  highContrast: boolean;
  textScale: number;
  quickReplies: string[];
  onboardingDone: boolean;
}

export type ActiveView =
  | 'chat'
  | 'documents'
  | 'memories'
  | 'wellbeing'
  | 'achievements'
  | 'starred'
  | 'settings';
