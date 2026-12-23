import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import {
  AGENT_TOOL_DEFS,
  buildBriefingContext,
  executeAgentTool,
  makeAgentStoreIO,
  startScheduler,
} from './server-agent.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';
const MOCK_AI = process.env.NOVA_MOCK_AI === '1';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// Safe arithmetic expression evaluator (no eval/Function)
function evaluateMathExpression(expr: string): string {
  const cleaned = expr.replace(/\s+/g, '');
  if (!/^[0-9+\-*/().%^]+$/.test(cleaned)) {
    return 'Unsupported expression. Use numbers and + - * / ( ) ^ operators.';
  }
  try {
    const tokens = cleaned.match(/\d*\.?\d+|[+\-*/()^%]/g);
    if (!tokens) return 'Could not parse expression.';
    let pos = 0;

    function parseExpr(): number {
      let left = parseTerm();
      while (pos < tokens!.length && (tokens![pos] === '+' || tokens![pos] === '-')) {
        const op = tokens![pos++];
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    function parseTerm(): number {
      let left = parsePower();
      while (
        pos < tokens!.length &&
        (tokens![pos] === '*' || tokens![pos] === '/' || tokens![pos] === '%')
      ) {
        const op = tokens![pos++];
        const right = parsePower();
        if (op === '*') left *= right;
        else if (op === '/') {
          if (right === 0) throw new Error('Division by zero');
          left /= right;
        } else {
          left %= right;
        }
      }
      return left;
    }

    function parsePower(): number {
      const base = parseUnary();
      if (pos < tokens!.length && tokens![pos] === '^') {
        pos++;
        const exp = parsePower();
        return Math.pow(base, exp);
      }
      return base;
    }

    function parseUnary(): number {
      if (tokens![pos] === '-') {
        pos++;
        return -parseUnary();
      }
      if (tokens![pos] === '+') {
        pos++;
        return -parseUnary();
      }
      return parsePrimary();
    }

    function parsePrimary(): number {
      const tok = tokens![pos];
      if (tok === '(') {
        pos++;
        const val = parseExpr();
        if (tokens![pos] !== ')') throw new Error('Mismatched parentheses');
        pos++;
        return val;
      }
      pos++;
      const num = Number(tok);
      if (Number.isNaN(num)) throw new Error('Invalid number');
      return num;
    }

    const result = parseExpr();
    if (pos !== tokens.length || !Number.isFinite(result)) {
      return 'Invalid expression.';
    }
    return String(Number(result.toPrecision(12)));
  } catch (err) {
    return err instanceof Error ? err.message : 'Calculation failed.';
  }
}

interface IncomingHistoryMessage {
  role: 'user' | 'assistant' | 'system';
  text: string;
  imageDataUrl?: string;
}

interface ChatRequestBody {
  message: string;
  imageDataUrl?: string;
  history?: IncomingHistoryMessage[];
  systemInstruction?: string;
  ragContext?: string;
  webSearch?: boolean;
  disabledTools?: string[];
  clientTimezone?: string;
}

interface ClientAction {
  type: 'remember' | 'forget' | 'log_mood' | 'generated_image' | 'open_url';
  fact?: string;
  query?: string;
  mood?: number;
  note?: string;
  dataUrl?: string;
  prompt?: string;
  url?: string;
  label?: string;
}

function parseDataUrl(dataUrl: string): { mime_type: string; data: string } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return { mime_type: match[1], data: match[2] };
}

function buildNovaTools(disabledTools: string[], webSearch: boolean) {
  const disabled = new Set(disabledTools);
  const tools: Array<Record<string, unknown>> = [];

  if (webSearch && !disabled.has('web_search')) {
    tools.push({ type: 'google_search' });
  }

  const functionDefs = [
    {
      name: 'get_current_time',
      description: 'Returns the current date and time.',
      parameters: {
        type: 'object',
        properties: {
          timezone: {
            type: 'string',
            description: 'Optional IANA timezone name (e.g. America/Los_Angeles).',
          },
        },
      },
    },
    {
      name: 'calculate',
      description: 'Evaluates an arithmetic math expression accurately.',
      parameters: {
        type: 'object',
        properties: {
          expression: {
            type: 'string',
            description: 'Arithmetic expression such as (42 * 1.15) + 12.5',
          },
        },
        required: ['expression'],
      },
    },
    {
      name: 'remember',
      description:
        'Saves a durable fact or preference about the user to Nova persistent memory.',
      parameters: {
        type: 'object',
        properties: {
          fact: {
            type: 'string',
            description: 'Short factual statement about the user to remember.',
          },
        },
        required: ['fact'],
      },
    },
    {
      name: 'forget',
      description: 'Removes memories matching a keyword query.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Keyword or phrase matching the memory to forget.',
          },
        },
        required: ['query'],
      },
    },
    {
      name: 'log_mood',
      description:
        'Logs the user mood on a 1 (low) to 5 (great) scale with a short note when they express how they feel.',
      parameters: {
        type: 'object',
        properties: {
          mood: {
            type: 'integer',
            description: 'Mood rating from 1 (low) to 5 (great).',
          },
          note: {
            type: 'string',
            description: 'Short description of how the user is feeling (under 140 chars).',
          },
        },
        required: ['mood', 'note'],
      },
    },
  ];

  for (const fn of functionDefs) {
    if (!disabled.has(fn.name)) {
      tools.push({ type: 'function', ...fn });
    }
  }

  for (const fn of AGENT_TOOL_DEFS) {
    if (!disabled.has(fn.name)) {
      tools.push({ type: 'function', ...fn });
    }
  }

  return tools;
}

/** Shared: build the stateless step-replay input from history + current message. */
function buildInputSteps(body: ChatRequestBody): Array<Record<string, unknown>> {
  const inputSteps: Array<Record<string, unknown>> = [];
  const recentHistory = (body.history ?? []).slice(-16);

  for (const msg of recentHistory) {
    if (msg.role === 'user') {
      const content: Array<Record<string, unknown>> = [];
      if (msg.imageDataUrl) {
        const parsed = parseDataUrl(msg.imageDataUrl);
        if (parsed) {
          content.push({
            type: 'image',
            mime_type: parsed.mime_type,
            data: parsed.data,
          });
        }
      }
      if (msg.text) {
        content.push({ type: 'text', text: msg.text });
      }
      if (content.length > 0) {
        inputSteps.push({ type: 'user_input', content });
      }
    } else if (msg.role === 'assistant' && msg.text) {
      inputSteps.push({
        type: 'model_output',
        content: [{ type: 'text', text: msg.text }],
      });
    }
  }

  const userMessage = (body.message ?? '').trim();
  const currentContent: Array<Record<string, unknown>> = [];
  if (body.imageDataUrl) {
    const parsed = parseDataUrl(body.imageDataUrl);
    if (parsed) {
      currentContent.push({
        type: 'image',
        mime_type: parsed.mime_type,
        data: parsed.data,
      });
    }
  }

  const finalUserText = body.ragContext
    ? `${body.ragContext}\n\nUser question: ${userMessage || 'Describe this image.'}`
    : userMessage || 'Describe this image.';
  currentContent.push({ type: 'text', text: finalUserText });
  inputSteps.push({ type: 'user_input', content: currentContent });
  return inputSteps;
}

/** Shared: execute one Nova tool call, recording client actions + usage. */
async function executeToolCall(
  name: string,
  args: Record<string, unknown>,
  body: ChatRequestBody,
  actions: ClientAction[],
  toolsUsed: string[],
  userId: string
): Promise<Record<string, unknown>> {
  toolsUsed.push(name);

  if (name === 'get_morning_briefing') {
    const facts = await buildBriefingContext(userId, agentStore);
    return {
      briefing_facts: facts,
      instruction:
        'Compose a warm, concise morning briefing from these facts. If web search is enabled, add a 3-item news digest.',
    };
  }

  if (name === 'generate_image') {
    const prompt = String(args.prompt ?? '').trim();
    if (!prompt) return { error: 'empty prompt' };
    if (MOCK_AI) {
      // 1x1 teal pixel placeholder in mock mode
      actions.push({
        type: 'generated_image',
        dataUrl:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        prompt,
      });
      return { status: 'image generated and delivered to the user' };
    }
    try {
      const ai = getAiClient();
      const result = await ai.models.generateImages({
        model: 'imagen-3.0-generate-002',
        prompt,
        config: { numberOfImages: 1 },
      });
      const img = result.generatedImages?.[0]?.image;
      const bytes = img?.imageBytes;
      const mime = img?.mimeType ?? 'image/png';
      if (!bytes) return { error: 'image generation returned no image' };
      actions.push({
        type: 'generated_image',
        dataUrl: `data:${mime};base64,${bytes}`,
        prompt,
      });
      return { status: 'image generated and delivered to the user in chat' };
    } catch (err) {
      return { error: `image generation failed: ${err instanceof Error ? err.message : 'unknown'}` };
    }
  }

  if (name === 'draft_message') {
    const recipient = String(args.recipient ?? '').trim();
    const message = String(args.message ?? '');
    if (!recipient) return { error: 'empty recipient' };
    const url = `sms:${encodeURIComponent(recipient)}?body=${encodeURIComponent(message)}`;
    actions.push({ type: 'open_url', url, label: `Draft to ${recipient}` });
    return { status: 'draft opened on the user device — they review and send it themselves' };
  }
  if (name === 'call_contact') {
    const recipient = String(args.recipient ?? '').trim();
    if (!recipient) return { error: 'empty recipient' };
    actions.push({ type: 'open_url', url: `tel:${encodeURIComponent(recipient)}`, label: `Call ${recipient}` });
    return { status: 'dialer opened on the user device — they press call themselves' };
  }

  const agentResult = await executeAgentTool(name, args, userId, agentStore);
  if (agentResult !== null) {
    return agentResult;
  }
  if (name === 'get_current_time') {
    const tz =
      typeof args.timezone === 'string' && args.timezone
        ? args.timezone
        : body.clientTimezone || 'UTC';
    try {
      const now = new Date();
      const formatted = new Intl.DateTimeFormat('en-US', {
        dateStyle: 'full',
        timeStyle: 'short',
        timeZone: tz,
      }).format(now);
      return { now: formatted, timezone: tz, iso: now.toISOString() };
    } catch {
      const now = new Date();
      return { now: now.toUTCString(), timezone: 'UTC', iso: now.toISOString() };
    }
  }
  if (name === 'calculate') {
    const expr = String(args.expression ?? '');
    return { expression: expr, result: evaluateMathExpression(expr) };
  }
  if (name === 'remember') {
    const fact = String(args.fact ?? '').trim();
    if (fact) {
      actions.push({ type: 'remember', fact });
      return { status: 'remembered', fact };
    }
    return { status: 'empty fact, not stored' };
  }
  if (name === 'forget') {
    const query = String(args.query ?? '').trim();
    if (query) {
      actions.push({ type: 'forget', query });
      return { status: 'forgot matching memories', query };
    }
    return { status: 'empty query' };
  }
  if (name === 'log_mood') {
    const rawMood = Number(args.mood ?? 3);
    const mood = Math.max(1, Math.min(5, Math.round(rawMood)));
    const note = String(args.note ?? '').slice(0, 140);
    actions.push({ type: 'log_mood', mood, note });
    return { status: 'logged', mood, note };
  }
  return { error: `Unknown tool: ${name}` };
}

/** Shared: pull web citation sources out of interaction steps. */
function extractWebSources(
  steps: Array<Record<string, unknown>>
): Array<{ url: string; title?: string }> {
  const webSources: Array<{ url: string; title?: string }> = [];
  for (const step of steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of (step.content ?? []) as Array<Record<string, unknown>>) {
        if (block.type === 'text') {
          for (const ann of (block.annotations ?? []) as Array<Record<string, unknown>>) {
            if (ann.type === 'url_citation' && ann.url) {
              if (!webSources.some((s) => s.url === ann.url)) {
                webSources.push({ url: String(ann.url), title: ann.title as string | undefined });
              }
            }
          }
        }
      }
    }
  }
  return webSources;
}

// ---------------------------------------------------------------------------
// Server-side per-user store (sync backend)
// ---------------------------------------------------------------------------

const DATA_DIR = path.join(__dirname, 'data');

interface SyncState {
  conversations?: unknown[];
  memories?: string[];
  moods?: unknown[];
  documents?: unknown[];
  journalDays?: string[];
  achievements?: string[];
  customTemplates?: unknown[];
  totalMessages?: number;
}

function safeUserId(req: express.Request): string {
  const raw = String(req.headers['x-nova-user'] ?? 'default');
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return cleaned || 'default';
}

function storePath(userId: string): string {
  return path.join(DATA_DIR, `${userId}.json`);
}

function readStore(userId: string): SyncState | null {
  try {
    const raw = fs.readFileSync(storePath(userId), 'utf8');
    return JSON.parse(raw) as SyncState;
  } catch {
    return null;
  }
}

function writeStore(userId: string, state: SyncState): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = storePath(userId) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, storePath(userId));
}

interface Mergeable {
  id?: string;
  updatedAt?: number;
}

function mergeById<T extends Mergeable>(server: T[], client: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of server) {
    if (item.id) map.set(item.id, item);
  }
  for (const item of client) {
    if (!item.id) continue;
    const existing = map.get(item.id);
    if (!existing || (item.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

function mergeStates(server: SyncState, client: SyncState): SyncState {
  const memSet = new Map<string, string>();
  for (const m of server.memories ?? []) memSet.set(m.toLowerCase(), m);
  for (const m of client.memories ?? []) memSet.set(m.toLowerCase(), m);

  const moodMap = new Map<string, unknown>();
  for (const m of (server.moods ?? []) as Mergeable[]) if (m.id) moodMap.set(m.id, m);
  for (const m of (client.moods ?? []) as Mergeable[]) if (m.id) moodMap.set(m.id, m);

  const docMap = new Map<string, unknown>();
  for (const d of (server.documents ?? []) as Array<{ name?: string }>) {
    if (d.name) docMap.set(d.name, d);
  }
  for (const d of (client.documents ?? []) as Array<{ name?: string; addedAt?: number }>) {
    if (!d.name) continue;
    const existing = docMap.get(d.name) as { addedAt?: number } | undefined;
    if (!existing || (d.addedAt ?? 0) >= (existing.addedAt ?? 0)) docMap.set(d.name, d);
  }

  const tplMap = new Map<string, unknown>();
  for (const t of (server.customTemplates ?? []) as Mergeable[]) if (t.id) tplMap.set(t.id, t);
  for (const t of (client.customTemplates ?? []) as Mergeable[]) if (t.id) tplMap.set(t.id, t);

  return {
    conversations: mergeById(
      (server.conversations ?? []) as Mergeable[],
      (client.conversations ?? []) as Mergeable[]
    ) as unknown[],
    memories: Array.from(memSet.values()).slice(0, 50),
    moods: Array.from(moodMap.values()),
    documents: Array.from(docMap.values()),
    journalDays: Array.from(new Set([...(server.journalDays ?? []), ...(client.journalDays ?? [])])),
    achievements: Array.from(new Set([...(server.achievements ?? []), ...(client.achievements ?? [])])),
    customTemplates: Array.from(tplMap.values()),
    totalMessages: Math.max(server.totalMessages ?? 0, client.totalMessages ?? 0),
  };
}

// ---------------------------------------------------------------------------
// Mock AI for development/verification without a Gemini key
// ---------------------------------------------------------------------------

function mockReplyFor(body: ChatRequestBody): { text: string; actions: ClientAction[] } {
  const msg = (body.message ?? '').toLowerCase();
  const actions: ClientAction[] = [];
  let text: string;
  if (msg.includes('remember')) {
    const fact = body.message.replace(/remember[:\s]*/i, '').trim() || 'something';
    actions.push({ type: 'remember', fact });
    text = `Got it — I'll remember that ${fact}.`;
  } else if (msg.includes('time')) {
    text = `It's ${new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} right now.`;
  } else if (/\d+\s*[+\-*/]\s*\d+/.test(msg)) {
    text = `That works out to ${evaluateMathExpression(msg.replace(/[^\d+\-*/().%\s]/g, ''))}.`;
  } else {
    text = `This is a mock Nova reply (no GEMINI_API_KEY configured). You said: "${body.message}". Streaming works token by token, and once a real key is set this becomes a genuine answer.`;
  }
  return { text, actions };
}

// ---------------------------------------------------------------------------

const agentStore = makeAgentStoreIO(path.join(__dirname, 'data'));

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, hasApiKey: Boolean(process.env.GEMINI_API_KEY), mock: MOCK_AI });
  });

  // ---- Sync endpoints -----------------------------------------------------

  app.get('/api/sync/pull', (req, res) => {
    const userId = safeUserId(req);
    const state = readStore(userId);
    if (!state) {
      res.json({ empty: true });
      return;
    }
    res.json(state);
  });

  app.post('/api/sync/push', (req, res) => {
    try {
      const userId = safeUserId(req);
      const clientState = (req.body ?? {}) as SyncState;
      const serverState = readStore(userId) ?? {};
      const merged = mergeStates(serverState, clientState);
      writeStore(userId, merged);
      res.json({ ok: true, state: merged });
    } catch (err) {
      console.error('Sync push error:', err);
      res.status(500).json({ error: 'sync failed' });
    }
  });

  // ---- Notifications ------------------------------------------------------

  app.get('/api/notifications', (req, res) => {
    const userId = safeUserId(req);
    const state = agentStore.read(userId);
    const all = state.notifications ?? [];
    const pending = all.filter((n) => !n.delivered);
    if (pending.length > 0) {
      for (const n of all) n.delivered = true;
      state.notifications = all;
      agentStore.write(userId, state);
    }
    res.json({ notifications: pending });
  });

  app.get('/api/notifications/history', (req, res) => {
    const userId = safeUserId(req);
    const state = agentStore.read(userId);
    res.json({ notifications: (state.notifications ?? []).slice(-50).reverse() });
  });

  // ---- Chat (non-streaming, kept for compatibility) -----------------------

  app.post('/api/chat', async (req, res) => {
    try {
      const userId = safeUserId(req);
      const body = req.body as ChatRequestBody;
      const userMessage = (body.message ?? '').trim();
      if (!userMessage && !body.imageDataUrl) {
        res.status(400).json({ error: 'Message or image is required.' });
        return;
      }

      if (MOCK_AI) {
        const mock = mockReplyFor(body);
        res.json({ text: mock.text, actions: mock.actions, toolsUsed: [], webSources: [] });
        return;
      }

      const ai = getAiClient();
      const model = 'gemini-helium';
      const tools = buildNovaTools(body.disabledTools ?? [], Boolean(body.webSearch));
      const inputSteps = buildInputSteps(body);
      const systemInstruction =
        body.systemInstruction ||
        'You are Nova, a helpful, concise personal assistant.';

      const actions: ClientAction[] = [];
      const toolsUsed: string[] = [];

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let interaction: any = await ai.interactions.create({
        model,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        input: inputSteps as any,
        system_instruction: systemInstruction,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        tools: tools as any,
        store: false,
      });

      let accumulatedSteps = [...inputSteps];
      for (let round = 0; round < 3; round++) {
        const steps = (interaction.steps ?? []) as Array<Record<string, unknown>>;
        const functionCalls = steps.filter((s) => s.type === 'function_call');
        if (functionCalls.length === 0) break;

        accumulatedSteps = [...accumulatedSteps, ...steps];

        const resultSteps = await Promise.all(functionCalls.map(async (call) => {
          const name = String(call.name ?? '');
          const args = (call.arguments ?? {}) as Record<string, unknown>;
          const output = await executeToolCall(name, args, body, actions, toolsUsed, userId);
          return {
            type: 'function_result',
            call_id: String(call.id ?? ''),
            name,
            result: JSON.stringify(output),
          };
        }));

        accumulatedSteps = [...accumulatedSteps, ...resultSteps];

        interaction = await ai.interactions.create({
          model,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          input: accumulatedSteps as any,
          system_instruction: systemInstruction,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          tools: tools as any,
          store: false,
        });
      }

      const webSources = extractWebSources(
        (interaction.steps ?? []) as Array<Record<string, unknown>>
      );

      const replyText =
        typeof interaction.output_text === 'string' && interaction.output_text.trim()
          ? interaction.output_text.trim()
          : 'Done.';

      res.json({
        text: replyText,
        actions,
        toolsUsed,
        webSources,
      });
    } catch (err) {
      console.error('Chat API error:', err);
      const message =
        err instanceof Error ? err.message : 'Failed to generate a response.';
      const status =
        message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
          ? 429
          : message.includes('403') || message.includes('PERMISSION_DENIED')
            ? 403
            : 500;
      res.status(status).json({ error: message });
    }
  });

  // ---- Chat (streaming, SSE) -----------------------------------------------
  //
  // SSE event shapes (one JSON object per `data:` line):
  //   { type: 'token', text }      — streamed reply fragment
  //   { type: 'tool', name }       — a tool call is being executed
  //   { type: 'done', actions, toolsUsed, webSources }
  //   { type: 'error', error }

  app.post('/api/chat/stream', async (req, res) => {
    const userId = safeUserId(req);
    const body = req.body as ChatRequestBody;
    const userMessage = (body.message ?? '').trim();
    if (!userMessage && !body.imageDataUrl) {
      res.status(400).json({ error: 'Message or image is required.' });
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (obj: Record<string, unknown>) => {
      res.write(`data: ${JSON.stringify(obj)}\n\n`);
    };

    try {
      if (MOCK_AI) {
        const mock = mockReplyFor(body);
        for (const word of mock.text.split(/(?<=\s)/)) {
          send({ type: 'token', text: word });
          await new Promise((r) => setTimeout(r, 25));
        }
        for (const a of mock.actions) send({ type: 'tool', name: a.type });
        send({ type: 'done', actions: mock.actions, toolsUsed: mock.actions.map((a) => a.type), webSources: [] });
        res.end();
        return;
      }

      const ai = getAiClient();
      const model = 'gemini-helium';
      const tools = buildNovaTools(body.disabledTools ?? [], Boolean(body.webSearch));
      const inputSteps = buildInputSteps(body);
      const systemInstruction =
        body.systemInstruction ||
        'You are Nova, a helpful, concise personal assistant.';

      const actions: ClientAction[] = [];
      const toolsUsed: string[] = [];
      let accumulatedSteps = [...inputSteps];
      let finalSteps: Array<Record<string, unknown>> = [];

      for (let round = 0; round < 4; round++) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const stream: any = await ai.interactions.create({
          model,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          input: accumulatedSteps as any,
          system_instruction: systemInstruction,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          tools: tools as any,
          store: false,
          stream: true,
        });

        const roundSteps = new Map<number, Record<string, unknown>>();
        let completedSteps: Array<Record<string, unknown>> | null = null;

        for await (const event of stream) {
          const ev = event as Record<string, unknown>;
          if (ev.event_type === 'step.delta') {
            const delta = ev.delta as Record<string, unknown> | undefined;
            if (delta && delta.type === 'text' && typeof delta.text === 'string') {
              send({ type: 'token', text: delta.text });
            }
          } else if (ev.event_type === 'step.start') {
            const step = (ev.step ?? {}) as Record<string, unknown>;
            const index = typeof ev.index === 'number' ? ev.index : roundSteps.size;
            roundSteps.set(index, { ...step });
          } else if (ev.event_type === 'interaction.completed') {
            const interaction = (ev.interaction ?? {}) as Record<string, unknown>;
            if (Array.isArray(interaction.steps)) {
              completedSteps = interaction.steps as Array<Record<string, unknown>>;
            }
          }
        }

        // Prefer the completed interaction's authoritative step list; fall
        // back to whatever step.start events accumulated during the stream.
        finalSteps =
          completedSteps && completedSteps.length > 0
            ? completedSteps
            : Array.from(roundSteps.values());
        const functionCalls = finalSteps.filter((s) => s.type === 'function_call');
        if (functionCalls.length === 0) break;

        accumulatedSteps = [...accumulatedSteps, ...finalSteps];
        const resultSteps = await Promise.all(functionCalls.map(async (call) => {
          const name = String(call.name ?? '');
          const args = (call.arguments ?? {}) as Record<string, unknown>;
          send({ type: 'tool', name });
          const output = await executeToolCall(name, args, body, actions, toolsUsed, userId);
          return {
            type: 'function_result',
            call_id: String(call.id ?? ''),
            name,
            result: JSON.stringify(output),
          };
        }));
        accumulatedSteps = [...accumulatedSteps, ...resultSteps];
      }

      const webSources = extractWebSources(finalSteps);
      send({ type: 'done', actions, toolsUsed, webSources });
      res.end();
    } catch (err) {
      console.error('Chat stream error:', err);
      const message =
        err instanceof Error ? err.message : 'Failed to generate a response.';
      send({ type: 'error', error: message });
      res.end();
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Scheduler: fires reminders + routines in the background.
  startScheduler(path.join(__dirname, 'data'), agentStore, async (userId, prompt) => {
    if (MOCK_AI) {
      return `[mock routine result] ${prompt}`;
    }
    try {
      const ai = getAiClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const interaction: any = await ai.interactions.create({
        model: 'gemini-helium',
        input: [{ type: 'user_input', content: [{ type: 'text', text: prompt }] }] as never,
        system_instruction:
          'You are Nova, a personal assistant running an automated routine. Produce a short, useful notification-style result (under 120 words).',
        tools: buildNovaTools([], true) as never,
        store: false,
      });
      return typeof interaction.output_text === 'string' && interaction.output_text.trim()
        ? interaction.output_text.trim()
        : 'Routine completed.';
    } catch (err) {
      return `Routine failed: ${err instanceof Error ? err.message : 'unknown error'}`;
    }
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nova server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
