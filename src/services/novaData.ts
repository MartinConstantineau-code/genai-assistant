import type { ConversationTemplate, FocusModeDef, PersonalityTone } from '../types';

export const PERSONALITY_TONES: Record<
  PersonalityTone,
  { label: string; description: string; prompt: string }
> = {
  concise: {
    label: 'Concise',
    description: 'Few words, no pleasantries',
    prompt: 'Answer in as few words as possible. No pleasantries.',
  },
  friendly: {
    label: 'Friendly',
    description: 'Warm, brief, conversational',
    prompt:
      'Answer briefly in plain sentences unless asked for detail. Be warm and conversational.',
  },
  formal: {
    label: 'Formal',
    description: 'Precise, professional register',
    prompt:
      'Answer with precise, complete sentences. Use a professional, formal register.',
  },
};

export const FOCUS_MODES: FocusModeDef[] = [
  {
    id: 'none',
    name: 'No focus mode',
    emoji: '⚪',
    instructions: '',
    disabledTools: [],
  },
  {
    id: 'personal',
    name: 'Personal',
    emoji: '🏠',
    instructions:
      'The user is in personal time. Be relaxed and warm; hobbies, family and home topics are welcome.',
    disabledTools: [],
  },
  {
    id: 'work',
    name: 'Work',
    emoji: '💼',
    instructions:
      'The user is working. Be efficient and professional. Keep answers factual and short. Avoid casual tangents.',
    disabledTools: [],
  },
  {
    id: 'study',
    name: 'Study',
    emoji: '📚',
    instructions:
      'The user is studying. Explain concepts step by step, use simple analogies, and check understanding with a short question at the end of explanations.',
    disabledTools: [],
  },
  {
    id: 'driving',
    name: 'Driving',
    emoji: '🚗',
    instructions:
      'The user is driving. Answers must be extremely short — one or two spoken sentences maximum, no lists, no markdown. Never ask follow-up questions that need reading.',
    disabledTools: ['web_search'],
  },
];

export const BUILTIN_TEMPLATES: ConversationTemplate[] = [
  {
    id: 'daily_journal',
    name: 'Daily journal',
    emoji: '📔',
    instructions:
      'This conversation is a daily journal. Help the user reflect on their day: ask one gentle follow-up question at a time, keep your replies short and warm, never lecture. When they seem finished, offer a one-line summary of the entry. When the user expresses how they feel, record it with log_mood.',
  },
  {
    id: 'workout_log',
    name: 'Workout log',
    emoji: '🏋️',
    instructions:
      'This conversation is a workout log. Record exercises, sets, reps and weights concisely. When the user reports a workout, confirm it compactly (e.g. "Squat 3x10 at 60kg — logged") and note progress versus anything mentioned earlier in this conversation. No motivational speeches unless asked.',
  },
  {
    id: 'meeting_notes',
    name: 'Meeting notes',
    emoji: '🗒️',
    instructions:
      'This conversation is for meeting notes. Help capture decisions, action items and owners. Keep formatting tight: short bullets. When asked, summarize the meeting as: decisions, action items with owners, open questions.',
  },
  {
    id: 'brainstorm',
    name: 'Brainstorm',
    emoji: '💡',
    instructions:
      "This conversation is a brainstorm. Generate many ideas fast, build on the user's ideas before critiquing them, and only narrow down when asked. Prefer quantity and variety; use short bullets, no long explanations.",
  },
  {
    id: 'language_practice',
    name: 'Language practice',
    emoji: '🗣️',
    instructions:
      'This conversation is language practice. Ask the user which language they want to practice, then converse in that language at a simple level. Gently correct one mistake per message at most, in parentheses, and keep the conversation flowing.',
  },
];

export interface AchievementDef {
  id: string;
  title: string;
  description: string;
}

export const ACHIEVEMENTS_CATALOG: AchievementDef[] = [
  { id: 'first_chat', title: 'First conversation', description: 'Sent your first message to Nova' },
  { id: 'streak_3', title: 'Warming up', description: 'Journaled 3 days in a row' },
  { id: 'streak_7', title: 'One week strong', description: 'Journaled 7 days in a row' },
  { id: 'streak_30', title: 'Monthly ritual', description: 'Journaled 30 days in a row' },
  { id: 'chat_100', title: 'Century', description: 'Sent 100 messages' },
  { id: 'chat_1000', title: 'Power user', description: 'Sent 1,000 messages' },
  { id: 'mood_first', title: 'Self-aware', description: 'Logged your first mood' },
  { id: 'vision_first', title: 'Eyes open', description: 'Sent your first photo to Nova' },
  { id: 'voice_first', title: 'Heard', description: 'Used voice input with Nova' },
  { id: 'doc_first', title: 'Bookworm', description: 'Imported your first document' },
  { id: 'memory_10', title: 'Known', description: 'Nova remembers 10 things about you' },
];

export const DEFAULT_QUICK_REPLIES = [
  'Morning briefing',
  'What time is it?',
  'Summarize my notes',
  'Log my mood',
];

export function buildSystemInstruction(params: {
  assistantName: string;
  tone: PersonalityTone;
  focusModeId: string;
  memories: string[];
  conversationInstructions?: string;
}): string {
  const name = params.assistantName.trim() || 'Nova';
  const toneLine = PERSONALITY_TONES[params.tone]?.prompt ?? PERSONALITY_TONES.friendly.prompt;
  const focus = FOCUS_MODES.find((m) => m.id === params.focusModeId);

  let prompt =
    `You are ${name}, a private personal assistant. ${toneLine} ` +
    'When a tool can answer — time, math, remembering or forgetting user facts, logging mood — call it; never guess values a tool provides. ' +
    'Never invent facts, weather, news, prices, or events. ' +
    'When document excerpts are provided below, ground your answer in them accurately. ' +
    'When a tool fails, say so in one short sentence and stop.';

  if (focus && focus.instructions) {
    prompt += `\n\nFocus mode (${focus.name}): ${focus.instructions}`;
  }

  if (params.memories.length > 0) {
    prompt +=
      '\n\nKnown facts about the user (use them naturally, do not recite them unless asked):\n' +
      params.memories.map((m) => `- ${m}`).join('\n');
  }

  if (params.conversationInstructions && params.conversationInstructions.trim()) {
    prompt += `\n\nConversation instructions:\n${params.conversationInstructions.trim()}`;
  }

  return prompt;
}
