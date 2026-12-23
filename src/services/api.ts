import type { WebSource } from '../types';
import { getUserId } from './sync';

export interface StreamCallbacks {
  onToken: (text: string) => void;
  onTool?: (name: string) => void;
  onDone: (result: {
    actions: Array<{
      type: 'remember' | 'forget' | 'log_mood' | 'generated_image' | 'open_url';
      fact?: string;
      query?: string;
      mood?: number;
      note?: string;
      dataUrl?: string;
      prompt?: string;
      url?: string;
      label?: string;
    }>;
    toolsUsed: string[];
    webSources: WebSource[];
  }) => void;
  onError: (error: string) => void;
}

export interface ChatRequestPayload {
  message: string;
  imageDataUrl?: string;
  history: Array<{ role: string; text: string; imageDataUrl?: string }>;
  systemInstruction: string;
  ragContext?: string;
  webSearch?: boolean;
  disabledTools?: string[];
  clientTimezone?: string;
  thinkingMode?: 'fast' | 'deep';
}

/**
 * Streams a chat reply from /api/chat/stream (SSE). Falls back to the
 * non-streaming endpoint when the stream endpoint is unreachable or the
 * response is not SSE (older server).
 */
export async function streamChat(
  payload: ChatRequestPayload,
  callbacks: StreamCallbacks,
  signal?: AbortSignal
): Promise<void> {
  let response: Response;
  try {
    response = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-nova-user': getUserId() },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if ((err as Error)?.name !== 'AbortError') {
      callbacks.onError(err instanceof Error ? err.message : 'Network error');
    }
    return;
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!response.ok || !contentType.includes('text/event-stream') || !response.body) {
    // Fall back to the classic one-shot endpoint.
    try {
      const fallback = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-nova-user': getUserId() },
        body: JSON.stringify(payload),
        signal,
      });
      const data = await fallback.json();
      if (!fallback.ok) {
        callbacks.onError(data.error || `Request failed (${fallback.status})`);
        return;
      }
      if (data.text) callbacks.onToken(data.text);
      callbacks.onDone({
        actions: data.actions ?? [],
        toolsUsed: data.toolsUsed ?? [],
        webSources: data.webSources ?? [],
      });
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        callbacks.onError(err instanceof Error ? err.message : 'Network error');
      }
    }
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const handleEvent = (jsonText: string) => {
    let ev: Record<string, unknown>;
    try {
      ev = JSON.parse(jsonText) as Record<string, unknown>;
    } catch {
      return;
    }
    if (ev.type === 'token' && typeof ev.text === 'string') {
      callbacks.onToken(ev.text as string);
    } else if (ev.type === 'tool' && typeof ev.name === 'string') {
      callbacks.onTool?.(ev.name as string);
    } else if (ev.type === 'done') {
      callbacks.onDone({
        actions: (ev.actions as never[]) ?? [],
        toolsUsed: (ev.toolsUsed as string[]) ?? [],
        webSources: (ev.webSources as WebSource[]) ?? [],
      });
    } else if (ev.type === 'error') {
      callbacks.onError(String(ev.error ?? 'Unknown server error'));
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        for (const line of chunk.split('\n')) {
          if (line.startsWith('data:')) {
            handleEvent(line.slice(5).trim());
          }
        }
      }
    }
  } catch (err) {
    if ((err as Error)?.name !== 'AbortError') {
      callbacks.onError(err instanceof Error ? err.message : 'Stream error');
    }
  }
}
