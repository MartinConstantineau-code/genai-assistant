import type { LocalAiProvider } from '../types';

export interface WebGpuModelPreset {
  id: string;
  label: string;
  sizeLabel: string;
  description: string;
}

export const WEBGPU_MODEL_PRESETS: WebGpuModelPreset[] = [
  {
    id: 'SmolLM2-360M-Instruct-q4f16_1-MLC',
    label: 'SmolLM2 360M',
    sizeLabel: '~260 MB',
    description: 'Fastest download — quick offline notes & summaries',
  },
  {
    id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    label: 'Llama 3.2 1B',
    sizeLabel: '~750 MB',
    description: 'Balanced speed & quality on most laptops/phones',
  },
  {
    id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen 2.5 1.5B',
    sizeLabel: '~1.0 GB',
    description: 'Strong coding, reasoning, and multilingual replies',
  },
  {
    id: 'Gemma-2-2b-it-q4f16_1-MLC',
    label: 'Gemma 2 2B',
    sizeLabel: '~1.5 GB',
    description: 'Richest on-device writing & conversational quality',
  },
];

export interface LocalAiProgress {
  progress: number; // 0..1
  text: string;
}

export interface LocalChatMessage {
  role: 'user' | 'assistant' | 'system';
  text: string;
}

export interface LocalChatConfig {
  provider: LocalAiProvider;
  webGpuModel: string;
  localServerUrl: string;
  localServerModel: string;
}

// ---- Capability Checks ------------------------------------------------------

export function hasWebGpuSupport(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}

interface ChromeLanguageModelSession {
  promptStreaming: (input: string, options?: { signal?: AbortSignal }) => AsyncIterable<string>;
  prompt: (input: string, options?: { signal?: AbortSignal }) => Promise<string>;
  destroy?: () => void;
}

interface ChromeLanguageModelApi {
  availability?: () => Promise<'available' | 'downloadable' | 'downloading' | 'unavailable'>;
  capabilities?: () => Promise<{ available: 'readily' | 'after-download' | 'no' }>;
  create: (options?: {
    systemPrompt?: string;
    initialPrompts?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    signal?: AbortSignal;
  }) => Promise<ChromeLanguageModelSession>;
}

function getChromeLanguageModelApi(): ChromeLanguageModelApi | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  if (w.LanguageModel && typeof (w.LanguageModel as ChromeLanguageModelApi).create === 'function') {
    return w.LanguageModel as ChromeLanguageModelApi;
  }
  const ai = w.ai as Record<string, unknown> | undefined;
  if (ai?.languageModel && typeof (ai.languageModel as ChromeLanguageModelApi).create === 'function') {
    return ai.languageModel as ChromeLanguageModelApi;
  }
  return null;
}

export async function checkChromeAiAvailability(): Promise<'available' | 'downloadable' | 'unavailable'> {
  const api = getChromeLanguageModelApi();
  if (!api) return 'unavailable';
  try {
    if (typeof api.availability === 'function') {
      const status = await api.availability();
      if (status === 'available') return 'available';
      if (status === 'downloadable' || status === 'downloading') return 'downloadable';
      return 'unavailable';
    }
    if (typeof api.capabilities === 'function') {
      const cap = await api.capabilities();
      if (cap.available === 'readily') return 'available';
      if (cap.available === 'after-download') return 'downloadable';
    }
  } catch {
    // ignore
  }
  return 'unavailable';
}

// ---- WebGPU Engine Singleton (lazy-loaded @mlc-ai/web-llm) ------------------

type WebLlmEngineLike = {
  chat: {
    completions: {
      create: (req: {
        messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
        stream: true;
        temperature?: number;
        max_tokens?: number;
      }) => Promise<AsyncIterable<{ choices?: Array<{ delta?: { content?: string } }> }>>;
    };
  };
  interruptGenerate: () => void;
  unload: () => Promise<void>;
};

let activeWebGpuEngine: WebLlmEngineLike | null = null;
let activeWebGpuModelId: string | null = null;
let loadingPromise: Promise<WebLlmEngineLike> | null = null;

export function getLoadedWebGpuModelId(): string | null {
  return activeWebGpuModelId;
}

export async function isWebGpuModelCached(modelId: string): Promise<boolean> {
  try {
    const webllm = await import('@mlc-ai/web-llm');
    if (typeof webllm.hasModelInCache === 'function') {
      return await webllm.hasModelInCache(modelId);
    }
  } catch {
    // ignore
  }
  return false;
}

export async function preloadWebGpuModel(
  modelId: string,
  onProgress?: (p: LocalAiProgress) => void
): Promise<WebLlmEngineLike> {
  if (!hasWebGpuSupport()) {
    throw new Error(
      'WebGPU is not enabled in this browser. Switch to Ollama / LM Studio or Chrome Built-in AI in Settings.'
    );
  }
  if (activeWebGpuEngine && activeWebGpuModelId === modelId) {
    onProgress?.({ progress: 1, text: 'On-device model ready' });
    return activeWebGpuEngine;
  }
  if (loadingPromise && activeWebGpuModelId === modelId) {
    return loadingPromise;
  }

  // Unload previous model cleanly before switching
  if (activeWebGpuEngine && activeWebGpuModelId !== modelId) {
    try {
      await activeWebGpuEngine.unload();
    } catch {
      // ignore
    }
    activeWebGpuEngine = null;
    activeWebGpuModelId = null;
  }

  activeWebGpuModelId = modelId;
  const presetLabel =
    WEBGPU_MODEL_PRESETS.find((m) => m.id === modelId)?.label ?? 'on-device model';

  const formatProgressText = (raw: string): string => {
    const mbMatch = raw.match(/(\d+(?:\.\d+)?\s*(?:MB|GB))/i);
    const lower = raw.toLowerCase();
    if (lower.includes('fetching param cache') || lower.includes('downloading')) {
      return mbMatch
        ? `Downloading ${presetLabel} (${mbMatch[1]} cached)`
        : `Downloading ${presetLabel} for offline use…`;
    }
    if (lower.includes('loading model from cache')) {
      return `Loading ${presetLabel} from local cache…`;
    }
    if (lower.includes('gpu') || lower.includes('shader') || lower.includes('finish')) {
      return `Preparing ${presetLabel} on GPU…`;
    }
    return `Loading ${presetLabel}…`;
  };

  loadingPromise = (async () => {
    const webllm = await import('@mlc-ai/web-llm');
    const engine = (await webllm.CreateMLCEngine(modelId, {
      initProgressCallback: (report) => {
        const progress = typeof report.progress === 'number' ? report.progress : 0;
        onProgress?.({
          progress,
          text: formatProgressText(report.text || ''),
        });
      },
    })) as unknown as WebLlmEngineLike;
    activeWebGpuEngine = engine;
    return engine;
  })();

  try {
    return await loadingPromise;
  } catch (err) {
    activeWebGpuModelId = null;
    activeWebGpuEngine = null;
    throw err;
  } finally {
    loadingPromise = null;
  }
}

export async function unloadWebGpuModel(): Promise<void> {
  if (activeWebGpuEngine) {
    try {
      await activeWebGpuEngine.unload();
    } catch {
      // ignore
    }
  }
  activeWebGpuEngine = null;
  activeWebGpuModelId = null;
}

export async function deleteWebGpuModelCache(modelId: string): Promise<void> {
  if (activeWebGpuModelId === modelId) {
    await unloadWebGpuModel();
  }
  const webllm = await import('@mlc-ai/web-llm');
  if (typeof webllm.deleteModelAllInfoInCache === 'function') {
    await webllm.deleteModelAllInfoInCache(modelId);
  }
}

// ---- Local Ollama / LM Studio / OpenAI-Compatible Server --------------------

export function normalizeLocalServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return 'http://localhost:11434';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'http://localhost:11434';
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return 'http://localhost:11434';
  }
}

export async function discoverLocalServerModels(
  baseUrl: string
): Promise<{ ok: boolean; kind: 'ollama' | 'openai' | 'unknown'; models: string[]; error?: string }> {
  const url = normalizeLocalServerUrl(baseUrl);

  // 1) Try Ollama /api/tags
  try {
    const res = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const data = (await res.json()) as { models?: Array<{ name?: string; model?: string }> };
      const names = (data.models ?? [])
        .map((m) => m.name || m.model || '')
        .filter(Boolean);
      return { ok: true, kind: 'ollama', models: names };
    }
  } catch {
    // Try OpenAI-compatible next
  }

  // 2) Try OpenAI-compatible /v1/models (LM Studio, llama-server, vLLM, etc.)
  try {
    const v1Base = url.endsWith('/v1') ? url : `${url}/v1`;
    const res = await fetch(`${v1Base}/models`, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      const names = (data.data ?? []).map((m) => m.id || '').filter(Boolean);
      return { ok: true, kind: 'openai', models: names };
    }
  } catch {
    // Unreachable
  }

  return {
    ok: false,
    kind: 'unknown',
    models: [],
    error: `Could not reach local server at ${url}. Ensure Ollama or LM Studio is running with CORS allowed.`,
  };
}

/**
 * Fetches real semantic embeddings from a local Ollama or OpenAI-compatible server.
 * Returns null if unreachable so RAG seamlessly falls back to local hybrid vectors.
 */
export async function fetchLocalServerEmbeddings(
  baseUrl: string,
  texts: string[],
  embedModel = 'nomic-embed-text'
): Promise<number[][] | null> {
  if (!texts.length || !embedModel.trim()) return null;
  const url = normalizeLocalServerUrl(baseUrl);

  // Try Ollama /api/embed (supports batch array input)
  try {
    const res = await fetch(`${url}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: embedModel.trim(), input: texts }),
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const data = (await res.json()) as { embeddings?: number[][] };
      if (Array.isArray(data.embeddings) && data.embeddings.length === texts.length) {
        return data.embeddings;
      }
    }
  } catch {
    // Try OpenAI-compatible /v1/embeddings
  }

  try {
    const v1Base = url.endsWith('/v1') ? url : `${url}/v1`;
    const res = await fetch(`${v1Base}/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: embedModel.trim(), input: texts }),
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const data = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
      const vecs = (data.data ?? []).map((d) => d.embedding ?? []);
      if (vecs.length === texts.length && vecs.every((v) => v.length > 0)) {
        return vecs;
      }
    }
  } catch {
    // Unreachable
  }
  return null;
}

// ---- Unified Local Chat Streaming -------------------------------------------

function buildPromptMessages(
  systemInstruction: string,
  ragContext: string,
  history: LocalChatMessage[],
  userMessage: string
): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  const sysParts = [systemInstruction.trim()];
  if (ragContext.trim()) {
    sysParts.push(ragContext.trim());
  }
  const msgs: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: sysParts.filter(Boolean).join('\n\n') },
  ];
  for (const h of history.slice(-10)) {
    if (h.role === 'user' || h.role === 'assistant') {
      msgs.push({ role: h.role, content: h.text.slice(0, 4000) });
    }
  }
  msgs.push({ role: 'user', content: userMessage });
  return msgs;
}

async function streamViaOllamaOrOpenAi(
  baseUrl: string,
  model: string,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  onToken: (token: string) => void,
  signal?: AbortSignal
): Promise<void> {
  const url = normalizeLocalServerUrl(baseUrl);
  const useOpenAi = url.endsWith('/v1');

  if (!useOpenAi) {
    // Try Ollama /api/chat first
    const res = await fetch(`${url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: model.trim() || 'llama3.2', messages, stream: true }),
      signal,
    });
    if (res.ok && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed) as { message?: { content?: string } };
            if (parsed.message?.content) onToken(parsed.message.content);
          } catch {
            // ignore partial JSON
          }
        }
      }
      return;
    }
  }

  // OpenAI-compatible /v1/chat/completions (LM Studio, llama-server, etc.)
  const v1Base = url.endsWith('/v1') ? url : `${url}/v1`;
  const res = await fetch(`${v1Base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: model.trim() || 'local-model', messages, stream: true }),
    signal,
  });
  if (!res.ok || !res.body) {
    throw new Error(`Local server returned HTTP ${res.status}. Check your model name and CORS settings.`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const dataStr = trimmed.slice(5).trim();
      if (dataStr === '[DONE]') return;
      try {
        const parsed = JSON.parse(dataStr) as {
          choices?: Array<{ delta?: { content?: string } }>;
        };
        const delta = parsed.choices?.[0]?.delta?.content;
        if (delta) onToken(delta);
      } catch {
        // ignore partial SSE
      }
    }
  }
}

async function streamViaChromeAi(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  onToken: (token: string) => void,
  signal?: AbortSignal
): Promise<void> {
  const api = getChromeLanguageModelApi();
  if (!api) {
    throw new Error('Chrome Built-in AI is not available in this browser.');
  }
  const systemMsg = messages.find((m) => m.role === 'system')?.content;
  const userTurn = messages[messages.length - 1]?.content ?? '';
  const prior = messages.slice(1, -1);

  const session = await api.create({
    systemPrompt: systemMsg,
    initialPrompts: prior.length > 0 ? prior : undefined,
    signal,
  });

  try {
    if (typeof session.promptStreaming === 'function') {
      const stream = session.promptStreaming(userTurn, { signal });
      let prev = '';
      for await (const chunk of stream) {
        if (signal?.aborted) break;
        // Chrome Prompt API implementations may emit cumulative text or incremental deltas
        const delta = chunk.startsWith(prev) ? chunk.slice(prev.length) : chunk;
        prev = chunk.startsWith(prev) ? chunk : prev + chunk;
        if (delta) onToken(delta);
      }
    } else {
      const full = await session.prompt(userTurn, { signal });
      if (full) onToken(full);
    }
  } finally {
    session.destroy?.();
  }
}

export async function streamLocalChat(
  config: LocalChatConfig,
  params: {
    message: string;
    history: LocalChatMessage[];
    systemInstruction: string;
    ragContext: string;
  },
  callbacks: {
    onProgress?: (p: LocalAiProgress) => void;
    onToken: (token: string) => void;
    onDone: () => void;
    onError: (error: string) => void;
  },
  signal?: AbortSignal
): Promise<void> {
  const messages = buildPromptMessages(
    params.systemInstruction,
    params.ragContext,
    params.history,
    params.message
  );

  try {
    if (config.provider === 'ollama') {
      await streamViaOllamaOrOpenAi(
        config.localServerUrl,
        config.localServerModel,
        messages,
        callbacks.onToken,
        signal
      );
      callbacks.onDone();
      return;
    }

    if (config.provider === 'chrome-ai') {
      await streamViaChromeAi(messages, callbacks.onToken, signal);
      callbacks.onDone();
      return;
    }

    // Default: in-browser WebGPU via @mlc-ai/web-llm
    const engine = await preloadWebGpuModel(config.webGpuModel, callbacks.onProgress);
    if (signal?.aborted) {
      callbacks.onDone();
      return;
    }

    const abortHandler = () => {
      try {
        engine.interruptGenerate();
      } catch {
        // ignore
      }
    };
    signal?.addEventListener('abort', abortHandler, { once: true });

    try {
      const stream = await engine.chat.completions.create({
        messages,
        stream: true,
        temperature: 0.7,
      });
      for await (const chunk of stream) {
        if (signal?.aborted) break;
        const delta = chunk.choices?.[0]?.delta?.content;
        if (delta) callbacks.onToken(delta);
      }
      callbacks.onDone();
    } finally {
      signal?.removeEventListener('abort', abortHandler);
    }
  } catch (err) {
    if (signal?.aborted) {
      callbacks.onDone();
      return;
    }
    const msg = err instanceof Error ? err.message : 'Local AI generation failed.';
    callbacks.onError(msg);
  }
}
