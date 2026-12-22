import sharedConfig from '../../shared/nova-config.json';
import type { ConversationTemplate, FocusModeDef, PersonalityTone } from '../types';

export const PERSONALITY_TONES: Record<
  PersonalityTone,
  { label: string; description: string; prompt: string }
> = sharedConfig.tones;

export const FOCUS_MODES: FocusModeDef[] = sharedConfig.focusModes;

export const BUILTIN_TEMPLATES: ConversationTemplate[] = sharedConfig.templates;

export interface AchievementDef {
  id: string;
  title: string;
  description: string;
}

export const ACHIEVEMENTS_CATALOG: AchievementDef[] = sharedConfig.achievements;

export const DEFAULT_QUICK_REPLIES: string[] = sharedConfig.quickReplies;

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
