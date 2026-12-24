import type { NovaVoiceName, VoiceEngine } from '../types';
import { getUserId } from './sync';

export interface VoiceOption {
  id: NovaVoiceName;
  label: string;
  description: string;
}

export const NOVA_VOICES: VoiceOption[] = [
  { id: 'Zephyr', label: 'Zephyr', description: 'Bright & conversational' },
  { id: 'Kore', label: 'Kore', description: 'Calm & steady' },
  { id: 'Puck', label: 'Puck', description: 'Upbeat & expressive' },
  { id: 'Charon', label: 'Charon', description: 'Deep & clear' },
  { id: 'Fenrir', label: 'Fenrir', description: 'Warm & grounded' },
];

export function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' code block ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

let activeAudio: HTMLAudioElement | null = null;
let activeTtsAbort: AbortController | null = null;

export function stopAllSpeech(): void {
  if (activeTtsAbort) {
    activeTtsAbort.abort();
    activeTtsAbort = null;
  }
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {
      // ignore
    }
    activeAudio = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

function speakLocal(
  text: string,
  callbacks?: { onStart?: () => void; onEnd?: () => void }
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    callbacks?.onEnd?.();
    return;
  }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.onstart = () => callbacks?.onStart?.();
  utterance.onend = () => callbacks?.onEnd?.();
  utterance.onerror = () => callbacks?.onEnd?.();
  window.speechSynthesis.speak(utterance);
}

export async function speakWithFallback(
  rawText: string,
  options: {
    voiceEngine: VoiceEngine;
    voiceName: NovaVoiceName;
    onStart?: () => void;
    onEnd?: () => void;
  }
): Promise<'cloud' | 'local' | 'none'> {
  stopAllSpeech();
  const cleaned = stripMarkdownForSpeech(rawText);
  if (!cleaned) {
    options.onEnd?.();
    return 'none';
  }

  const canSpeakLocally = typeof window !== 'undefined' && 'speechSynthesis' in window;
  if (canSpeakLocally) {
    speakLocal(cleaned, { onStart: options.onStart, onEnd: options.onEnd });
    return 'local';
  }

  if (options.voiceEngine === 'local') {
    options.onEnd?.();
    return 'none';
  }

  const controller = new AbortController();
  activeTtsAbort = controller;

  try {
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-nova-user': getUserId(),
      },
      body: JSON.stringify({
        text: cleaned.slice(0, 1800),
        voice: options.voiceName,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`TTS HTTP ${res.status}`);
    }

    const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
    if (!data.audioBase64) {
      throw new Error('Missing audio payload');
    }

    if (controller.signal.aborted) {
      return 'none';
    }

    const mime = data.mimeType || 'audio/wav';
    const audio = new Audio(`data:${mime};base64,${data.audioBase64}`);
    activeAudio = audio;

    audio.onplay = () => options.onStart?.();
    audio.onended = () => {
      if (activeAudio === audio) activeAudio = null;
      options.onEnd?.();
    };
    audio.onerror = () => {
      if (activeAudio === audio) activeAudio = null;
      speakLocal(cleaned, { onStart: options.onStart, onEnd: options.onEnd });
    };

    await audio.play();
    return 'cloud';
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return 'none';
    }
    // Local-first resilience: automatically fall back to local device speech
    speakLocal(cleaned, { onStart: options.onStart, onEnd: options.onEnd });
    return 'local';
  } finally {
    if (activeTtsAbort === controller) {
      activeTtsAbort = null;
    }
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const idx = reader.result.indexOf(',');
        resolve(idx >= 0 ? reader.result.slice(idx + 1) : reader.result);
      } else {
        reject(new Error('Failed to encode audio'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read audio'));
    reader.readAsDataURL(blob);
  });
}

export async function transcribeAudioBlob(blob: Blob): Promise<string> {
  const audioBase64 = await blobToBase64(blob);
  const res = await fetch('/api/transcribe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-nova-user': getUserId(),
    },
    body: JSON.stringify({
      audioBase64,
      mimeType: blob.type || 'audio/webm',
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Transcription failed (${res.status})`);
  }
  return (data.text ?? '').trim();
}
