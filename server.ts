import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Modality } from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';
import JSZip from 'jszip';
import { extractText as extractPdfText } from 'unpdf';
import {
  AGENT_TOOL_DEFS,
  buildBriefingContext,
  executeAgentTool,
  geocode,
  makeAgentStoreIO,
  makeId,
  nextRunTime,
  startScheduler,
  withUserLock,
  type NovaNotification,
  type Reminder,
  type Routine,
} from './server-agent.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';
const MOCK_AI = process.env.NOVA_MOCK_AI === '1';

const ALLOWED_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

function normalizeVoice(raw?: unknown): string {
  const v = typeof raw === 'string' ? raw.trim() : '';
  return ALLOWED_VOICES.has(v) ? v : 'Zephyr';
}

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

let cachedAudioAi: GoogleGenAI | null = null;
function getAudioAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check Settings > Secrets.'
    );
  }
  if (!cachedAudioAi) {
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAudioAi;
}

let cachedLiveAi: GoogleGenAI | null = null;
function getLiveAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check Settings > Secrets.'
    );
  }
  if (!cachedLiveAi) {
    cachedLiveAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedLiveAi;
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
  thinkingMode?: 'fast' | 'deep';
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
  deletedConversationIds?: string[];
  deletedDocumentNames?: string[];
  deletedMemories?: string[];
  [key: string]: unknown;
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
  const deletedConvs = new Set<string>([
    ...(server.deletedConversationIds ?? []),
    ...(client.deletedConversationIds ?? []),
  ]);
  const deletedDocs = new Set<string>([
    ...(server.deletedDocumentNames ?? []),
    ...(client.deletedDocumentNames ?? []),
  ]);
  const deletedMems = new Set<string>([
    ...(server.deletedMemories ?? []).map((m) => m.toLowerCase()),
    ...(client.deletedMemories ?? []).map((m) => m.toLowerCase()),
  ]);

  const memSet = new Map<string, string>();
  for (const m of server.memories ?? []) {
    if (!deletedMems.has(m.toLowerCase())) memSet.set(m.toLowerCase(), m);
  }
  for (const m of client.memories ?? []) {
    if (!deletedMems.has(m.toLowerCase())) memSet.set(m.toLowerCase(), m);
  }

  const moodMap = new Map<string, unknown>();
  for (const m of (server.moods ?? []) as Mergeable[]) if (m.id) moodMap.set(m.id, m);
  for (const m of (client.moods ?? []) as Mergeable[]) if (m.id) moodMap.set(m.id, m);

  const docMap = new Map<string, unknown>();
  for (const d of (server.documents ?? []) as Array<{ name?: string }>) {
    if (d.name && !deletedDocs.has(d.name)) docMap.set(d.name, d);
  }
  for (const d of (client.documents ?? []) as Array<{ name?: string; addedAt?: number }>) {
    if (!d.name || deletedDocs.has(d.name)) continue;
    const existing = docMap.get(d.name) as { addedAt?: number } | undefined;
    if (!existing || (d.addedAt ?? 0) >= (existing.addedAt ?? 0)) docMap.set(d.name, d);
  }

  const tplMap = new Map<string, unknown>();
  for (const t of (server.customTemplates ?? []) as Mergeable[]) if (t.id) tplMap.set(t.id, t);
  for (const t of (client.customTemplates ?? []) as Mergeable[]) if (t.id) tplMap.set(t.id, t);

  const mergedConvs = mergeById(
    (server.conversations ?? []) as Mergeable[],
    (client.conversations ?? []) as Mergeable[]
  ).filter((c) => !c.id || !deletedConvs.has(c.id));

  return {
    ...server,
    conversations: mergedConvs as unknown[],
    memories: Array.from(memSet.values()).slice(0, 50),
    moods: Array.from(moodMap.values()),
    documents: Array.from(docMap.values()),
    journalDays: Array.from(new Set([...(server.journalDays ?? []), ...(client.journalDays ?? [])])),
    achievements: Array.from(new Set([...(server.achievements ?? []), ...(client.achievements ?? [])])),
    customTemplates: Array.from(tplMap.values()),
    totalMessages: Math.max(server.totalMessages ?? 0, client.totalMessages ?? 0),
    deletedConversationIds: Array.from(deletedConvs).slice(-500),
    deletedDocumentNames: Array.from(deletedDocs).slice(-500),
    deletedMemories: Array.from(deletedMems).slice(-500),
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

  app.post('/api/sync/push', async (req, res) => {
    try {
      const userId = safeUserId(req);
      const clientState = (req.body ?? {}) as SyncState;
      const merged = await withUserLock(userId, () => {
        const serverState = readStore(userId) ?? {};
        const next = mergeStates(serverState, clientState);
        writeStore(userId, next);
        return next;
      });
      res.json({ ok: true, state: merged });
    } catch (err) {
      console.error('Sync push error:', err);
      res.status(500).json({ error: 'sync failed' });
    }
  });

  // ---- Notifications ------------------------------------------------------

  app.get('/api/notifications', async (req, res) => {
    const userId = safeUserId(req);
    const pending = await withUserLock(userId, () => {
      const state = agentStore.read(userId);
      const all = state.notifications ?? [];
      const undelivered = all.filter((n) => !n.delivered);
      if (undelivered.length > 0) {
        for (const n of all) n.delivered = true;
        state.notifications = all;
        agentStore.write(userId, state);
      }
      return undelivered;
    });
    res.json({ notifications: pending });
  });

  app.get('/api/notifications/history', (req, res) => {
    const userId = safeUserId(req);
    const state = agentStore.read(userId);
    res.json({ notifications: (state.notifications ?? []).slice(-50).reverse() });
  });

  // ---- Agent Automation: Reminders, Routines, Overview, Morning Briefing ---

  app.get('/api/agent/overview', (req, res) => {
    const userId = safeUserId(req);
    const state = agentStore.read(userId);
    const reminders = [...(state.reminders ?? [])].sort((a, b) => a.dueAt - b.dueAt);
    const routines = [...(state.routines ?? [])].sort((a, b) => a.createdAt - b.createdAt);
    const notifications = [...(state.notifications ?? [])].slice(-50).reverse();
    res.json({
      reminders,
      routines,
      notifications,
      locationName: state.locationName ?? null,
    });
  });

  app.post('/api/agent/location', async (req, res) => {
    const userId = safeUserId(req);
    const place = String(req.body?.location ?? '').trim();
    if (!place) {
      res.status(400).json({ error: 'Please enter a city or place name.' });
      return;
    }
    const geo = await geocode(place);
    if (!geo) {
      res.status(404).json({ error: `Could not find location "${place}".` });
      return;
    }
    const locationName = geo.name + (geo.country ? `, ${geo.country}` : '');
    await withUserLock(userId, () => {
      const state = agentStore.read(userId);
      state.latitude = geo.latitude;
      state.longitude = geo.longitude;
      state.locationName = locationName;
      agentStore.write(userId, state);
    });
    res.json({ locationName, latitude: geo.latitude, longitude: geo.longitude });
  });

  app.post('/api/reminders', async (req, res) => {
    const userId = safeUserId(req);
    const text = String(req.body?.text ?? '').trim();
    const rawDue = req.body?.dueAt;
    const dueAt =
      typeof rawDue === 'number' && Number.isFinite(rawDue)
        ? rawDue
        : Date.parse(String(rawDue ?? ''));
    if (!text || Number.isNaN(dueAt)) {
      res.status(400).json({ error: 'Reminder text and valid dueAt are required.' });
      return;
    }
    const reminder = await withUserLock(userId, () => {
      const state = agentStore.read(userId);
      const item: Reminder = {
        id: makeId('rem'),
        text: text.slice(0, 280),
        dueAt,
        createdAt: Date.now(),
        done: false,
        fired: false,
      };
      state.reminders = [...(state.reminders ?? []), item];
      agentStore.write(userId, state);
      return item;
    });
    res.status(201).json({ reminder });
  });

  app.patch('/api/reminders/:id', async (req, res) => {
    const userId = safeUserId(req);
    const id = String(req.params.id ?? '');
    const target = await withUserLock(userId, () => {
      const state = agentStore.read(userId);
      const reminders = state.reminders ?? [];
      const found = reminders.find((r) => r.id === id);
      if (!found) return null;
      if (typeof req.body?.done === 'boolean') found.done = req.body.done;
      if (typeof req.body?.text === 'string' && req.body.text.trim()) {
        found.text = req.body.text.trim().slice(0, 280);
      }
      if (typeof req.body?.dueAt === 'number' && Number.isFinite(req.body.dueAt)) {
        found.dueAt = req.body.dueAt;
        if (found.dueAt > Date.now()) found.fired = false;
      }
      state.reminders = reminders;
      agentStore.write(userId, state);
      return found;
    });
    if (!target) {
      res.status(404).json({ error: 'Reminder not found.' });
      return;
    }
    res.json({ reminder: target });
  });

  app.delete('/api/reminders/:id', async (req, res) => {
    const userId = safeUserId(req);
    const id = String(req.params.id ?? '');
    const deleted = await withUserLock(userId, () => {
      const state = agentStore.read(userId);
      const before = state.reminders ?? [];
      state.reminders = before.filter((r) => r.id !== id);
      agentStore.write(userId, state);
      return before.length - state.reminders.length;
    });
    res.json({ ok: true, deleted });
  });

  app.post('/api/routines', async (req, res) => {
    const userId = safeUserId(req);
    const prompt = String(req.body?.prompt ?? '').trim();
    const rawTime = String(req.body?.timeHHMM ?? req.body?.time ?? '08:00').trim();
    const timeHHMM = /^\d{1,2}:\d{2}$/.test(rawTime) ? rawTime.padStart(5, '0') : '08:00';
    const repeatRaw = String(req.body?.repeat ?? 'daily').trim();
    const repeat = (['once', 'daily', 'weekdays', 'weekly'].includes(repeatRaw)
      ? repeatRaw
      : 'daily') as Routine['repeat'];
    if (!prompt) {
      res.status(400).json({ error: 'Routine prompt is required.' });
      return;
    }
    const routine = await withUserLock(userId, () => {
      const state = agentStore.read(userId);
      const item: Routine = {
        id: makeId('rtn'),
        prompt: prompt.slice(0, 500),
        timeHHMM,
        repeat,
        nextRunAt: nextRunTime(timeHHMM, repeat, Date.now()),
        createdAt: Date.now(),
        enabled: true,
      };
      state.routines = [...(state.routines ?? []), item];
      agentStore.write(userId, state);
      return item;
    });
    res.status(201).json({ routine });
  });

  app.patch('/api/routines/:id', async (req, res) => {
    const userId = safeUserId(req);
    const id = String(req.params.id ?? '');
    const target = await withUserLock(userId, () => {
      const state = agentStore.read(userId);
      const routines = state.routines ?? [];
      const found = routines.find((r) => r.id === id);
      if (!found) return null;
      if (typeof req.body?.enabled === 'boolean') {
        found.enabled = req.body.enabled;
        if (found.enabled && found.nextRunAt <= Date.now()) {
          found.nextRunAt = nextRunTime(found.timeHHMM, found.repeat, Date.now());
        }
      }
      if (typeof req.body?.prompt === 'string' && req.body.prompt.trim()) {
        found.prompt = req.body.prompt.trim().slice(0, 500);
      }
      if (typeof req.body?.timeHHMM === 'string' && /^\d{1,2}:\d{2}$/.test(req.body.timeHHMM)) {
        found.timeHHMM = req.body.timeHHMM.padStart(5, '0');
        found.nextRunAt = nextRunTime(found.timeHHMM, found.repeat, Date.now());
      }
      if (
        typeof req.body?.repeat === 'string' &&
        ['once', 'daily', 'weekdays', 'weekly'].includes(req.body.repeat)
      ) {
        found.repeat = req.body.repeat as Routine['repeat'];
        found.nextRunAt = nextRunTime(found.timeHHMM, found.repeat, Date.now());
      }
      state.routines = routines;
      agentStore.write(userId, state);
      return found;
    });
    if (!target) {
      res.status(404).json({ error: 'Routine not found.' });
      return;
    }
    res.json({ routine: target });
  });

  app.delete('/api/routines/:id', async (req, res) => {
    const userId = safeUserId(req);
    const id = String(req.params.id ?? '');
    const deleted = await withUserLock(userId, () => {
      const state = agentStore.read(userId);
      const before = state.routines ?? [];
      state.routines = before.filter((r) => r.id !== id);
      agentStore.write(userId, state);
      return before.length - state.routines.length;
    });
    res.json({ ok: true, deleted });
  });

  app.post('/api/briefing/run', async (req, res) => {
    try {
      const userId = safeUserId(req);
      const context = await buildBriefingContext(userId, agentStore);
      const nowLabel = new Date().toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
      });

      let briefingText: string;
      if (MOCK_AI || !process.env.GEMINI_API_KEY) {
        briefingText = `Good morning — here is your briefing for ${nowLabel}:\n\n${context || 'No reminders due today. Enjoy a clear schedule!'}`;
      } else {
        const ai = getAiClient();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const interaction: any = await ai.interactions.create({
          model: 'gemini-helium',
          input: [
            {
              type: 'user_input',
              content: [
                {
                  type: 'text',
                  text: `Date: ${nowLabel}\n\nPersonal context:\n${context}\n\nWrite a crisp, friendly Morning Briefing (under 150 words) covering weather, today's reminders, and one quick motivating focus suggestion for the day.`,
                },
              ],
            },
          ] as never,
          system_instruction:
            'You are Nova, a warm and concise personal assistant delivering a structured morning briefing.',
          store: false,
        });
        briefingText =
          typeof interaction.output_text === 'string' && interaction.output_text.trim()
            ? interaction.output_text.trim()
            : `Good morning (${nowLabel})!\n\n${context}`;
      }

      const notification = await withUserLock(userId, () => {
        const state = agentStore.read(userId);
        const item: NovaNotification = {
          id: makeId('ntf'),
          kind: 'briefing',
          title: `Morning Briefing — ${nowLabel}`,
          body: briefingText.slice(0, 2500),
          at: Date.now(),
          delivered: true,
        };
        state.notifications = [...(state.notifications ?? []), item].slice(-100);
        state.briefingCache = {
          day: new Date().toISOString().slice(0, 10),
          text: briefingText,
        };
        agentStore.write(userId, state);
        return item;
      });
      res.json({ text: briefingText, context, notification });
    } catch (err) {
      console.error('Morning briefing error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate morning briefing.',
      });
    }
  });

  // ---- Document Extraction (PDF, DOCX, EPUB) ------------------------------

  app.post('/api/documents/extract', async (req, res) => {
    try {
      const filename = String(req.body?.filename ?? 'document').trim();
      const dataBase64 = String(req.body?.dataBase64 ?? '').trim();
      if (!dataBase64) {
        res.status(400).json({ error: 'Missing file content.' });
        return;
      }

      const cleanB64 = dataBase64.includes(',') ? dataBase64.split(',').pop() ?? '' : dataBase64;
      const buf = Buffer.from(cleanB64, 'base64');
      const ext = filename.toLowerCase().split('.').pop() ?? '';
      let extracted = '';

      if (ext === 'pdf') {
        const result = await extractPdfText(new Uint8Array(buf), { mergePages: true });
        extracted = Array.isArray(result.text) ? result.text.join('\n\n') : String(result.text ?? '');
      } else if (ext === 'docx') {
        const zip = await JSZip.loadAsync(buf);
        const docXml = await zip.file('word/document.xml')?.async('string');
        if (!docXml) {
          res.status(400).json({ error: 'Invalid DOCX file (missing word/document.xml).' });
          return;
        }
        extracted = docXml
          .replace(/<w:p[^>]*>/g, '\n')
          .replace(/<w:tab\/>/g, ' ')
          .replace(/<[^>]+>/g, '')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&apos;/g, "'")
          .replace(/\n{3,}/g, '\n\n')
          .trim();
      } else if (ext === 'epub') {
        const zip = await JSZip.loadAsync(buf);
        const chapterFiles = Object.keys(zip.files)
          .filter((f) => /\.(xhtml|html|htm)$/i.test(f) && !zip.files[f].dir)
          .sort();
        const parts: string[] = [];
        for (const fileKey of chapterFiles.slice(0, 80)) {
          const html = await zip.file(fileKey)?.async('string');
          if (!html) continue;
          const plain = html
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;|&apos;/g, "'")
            .replace(/\s+/g, ' ')
            .trim();
          if (plain) parts.push(plain);
        }
        extracted = parts.join('\n\n');
      } else {
        extracted = buf.toString('utf8');
      }

      const trimmed = extracted.trim();
      if (!trimmed) {
        res.status(422).json({ error: 'No readable text could be extracted from this file.' });
        return;
      }

      res.json({
        filename,
        text: trimmed.slice(0, 500_000),
        charCount: trimmed.length,
      });
    } catch (err) {
      console.error('Document extraction error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to extract document text.',
      });
    }
  });

  // ---- Semantic Embeddings (Hybrid RAG) -----------------------------------

  app.post('/api/embeddings', async (req, res) => {
    try {
      const texts = Array.isArray(req.body?.texts)
        ? (req.body.texts as unknown[])
            .map((t) => String(t ?? '').trim().slice(0, 2000))
            .filter(Boolean)
            .slice(0, 32)
        : [];
      if (texts.length === 0) {
        res.status(400).json({ error: 'texts array is required.' });
        return;
      }
      if (MOCK_AI || !process.env.GEMINI_API_KEY) {
        res.json({ embeddings: null });
        return;
      }

      const ai = getAiClient();
      const response = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: texts,
      });
      const embeddings = (response.embeddings ?? []).map((e) => e.values ?? []);
      res.json({ embeddings: embeddings.length === texts.length ? embeddings : null });
    } catch (err) {
      console.error('Embeddings error (falling back to TF-IDF):', err);
      res.json({ embeddings: null });
    }
  });

  // ---- Neural TTS (Gemini 3.8 Flash-Lite TTS) -----------------------------

  app.post('/api/tts', async (req, res) => {
    try {
      const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!rawText) {
        res.status(400).json({ error: 'Text is required.' });
        return;
      }
      if (MOCK_AI || !process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Cloud TTS unavailable; use local device speech.' });
        return;
      }
      const text = rawText.slice(0, 2000);
      const voice = normalizeVoice(req.body?.voice);
      const audioAi = getAudioAiClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const interaction: any = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [{ type: 'text', text }] as never,
        response_format: { type: 'audio' } as never,
        generation_config: {
          speech_config: [{ language: 'en-US', voice }],
        } as never,
        store: false,
      });

      const audioBase64 =
        interaction?.output_audio?.data ??
        interaction?.outputs?.find((o: Record<string, unknown>) => o.type === 'audio')?.data;
      if (typeof audioBase64 !== 'string' || !audioBase64) {
        res.status(502).json({ error: 'TTS did not return audio data.' });
        return;
      }
      res.json({
        audioBase64,
        mimeType: 'audio/wav',
        voice,
      });
    } catch (err) {
      console.error('TTS API error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'TTS generation failed.',
      });
    }
  });

  // ---- Audio Transcription (Gemini 3.5 Transcribe) ------------------------

  const ALLOWED_AUDIO_MIMES = new Set([
    'audio/webm',
    'audio/mp4',
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/ogg',
    'audio/aac',
    'audio/x-m4a',
    'audio/m4a',
    'audio/3gpp',
    'audio/flac',
  ]);

  app.post('/api/transcribe', async (req, res) => {
    try {
      const rawB64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
      const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : 'audio/webm';
      if (!rawB64) {
        res.status(400).json({ error: 'audioBase64 is required.' });
        return;
      }
      const cleanB64 = rawB64.includes(',') ? rawB64.split(',').pop() ?? '' : rawB64;
      if (cleanB64.length > 16_000_000) {
        res.status(413).json({ error: 'Audio clip is too large (max ~12MB).' });
        return;
      }
      if (MOCK_AI || !process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Cloud transcription unavailable.' });
        return;
      }
      const baseMime = rawMime.split(';')[0].trim().toLowerCase();
      const normalizedMime = ALLOWED_AUDIO_MIMES.has(baseMime)
        ? baseMime === 'audio/m4a' || baseMime === 'audio/x-m4a'
          ? 'audio/mp4'
          : baseMime
        : 'audio/webm';

      const audioAi = getAudioAiClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const interaction: any = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          { type: 'audio', data: cleanB64, mime_type: normalizedMime },
          {
            type: 'text',
            text: 'Transcribe this audio accurately. Return only the spoken words with natural punctuation, no extra commentary.',
          },
        ] as never,
        store: false,
      });

      const text = typeof interaction?.output_text === 'string' ? interaction.output_text.trim() : '';
      res.json({ text });
    } catch (err) {
      console.error('Transcription API error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Audio transcription failed.',
      });
    }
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

      const thinkingLevel = body.thinkingMode === 'deep' ? 'high' : 'low';
      const generationConfig = { thinking_level: thinkingLevel };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let interaction: any = await ai.interactions.create({
        model,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        input: inputSteps as any,
        system_instruction: systemInstruction,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        tools: tools as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        generation_config: generationConfig as any,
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
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          generation_config: generationConfig as any,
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

      const thinkingLevel = body.thinkingMode === 'deep' ? 'high' : 'low';
      const generationConfig = { thinking_level: thinkingLevel };

      for (let round = 0; round < 4; round++) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const stream: any = await ai.interactions.create({
          model,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          input: accumulatedSteps as any,
          system_instruction: systemInstruction,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          tools: tools as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          generation_config: generationConfig as any,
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
    // HMR is disabled in this environment; serve a WebSocket-free /@vite/client
    // shim before Vite middlewares so dev CSS injection works without opening
    // a doomed WebSocket connection.
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  const noop = () => {};
  return {
    data: {},
    accept: noop,
    acceptExports: noop,
    dispose: noop,
    prune: noop,
    invalidate: noop,
    on: noop,
    off: noop,
    send: noop,
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay extends HTMLElement {}
`);
    });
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

  const httpServer = http.createServer(app);
  const liveWss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/ws/live') {
      liveWss.handleUpgrade(request, socket, head, (ws) => {
        liveWss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  liveWss.on('connection', (ws: WebSocket) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let liveSession: any = null;
    let closed = false;

    const sendJson = (payload: Record<string, unknown>) => {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    };

    const closeLiveSession = () => {
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore teardown errors
        }
        liveSession = null;
      }
    };

    ws.on('message', async (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'setup') {
        if (MOCK_AI || !process.env.GEMINI_API_KEY) {
          sendJson({
            type: 'error',
            error: 'Gemini Live requires an active cloud connection and API key.',
          });
          return;
        }
        closeLiveSession();
        const voiceName = normalizeVoice(msg.voice);
        const systemInstruction =
          typeof msg.systemInstruction === 'string' && msg.systemInstruction.trim()
            ? msg.systemInstruction.trim().slice(0, 4000)
            : 'You are Nova, a warm, concise, natural-sounding personal voice assistant. Keep spoken responses brief and conversational.';
        try {
          const liveAi = getLiveAiClient();
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          liveSession = await (liveAi.live as any).connect({
            model: 'gemini-4-live',
            config: {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
              systemInstruction,
            },
            callbacks: {
              onopen: () => {
                if (!closed) sendJson({ type: 'ready', voice: voiceName });
              },
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              onmessage: (serverMsg: any) => {
                if (closed) return;
                const sc = serverMsg?.serverContent;
                if (!sc) return;
                if (sc.interrupted) {
                  sendJson({ type: 'interrupted' });
                }
                if (sc.inputTranscription?.text) {
                  sendJson({ type: 'inputTranscript', text: String(sc.inputTranscription.text) });
                }
                if (sc.outputTranscription?.text) {
                  sendJson({ type: 'outputTranscript', text: String(sc.outputTranscription.text) });
                }
                const parts = sc.modelTurn?.parts;
                if (Array.isArray(parts)) {
                  for (const part of parts) {
                    if (part?.inlineData?.data) {
                      sendJson({
                        type: 'audio',
                        data: String(part.inlineData.data),
                        mimeType: String(part.inlineData.mimeType ?? 'audio/pcm;rate=24000'),
                      });
                    }
                  }
                }
                if (sc.turnComplete) {
                  sendJson({ type: 'turnComplete' });
                }
              },
              onerror: (err: unknown) => {
                const detail = err instanceof Error ? err.message : 'Live session error';
                sendJson({ type: 'error', error: detail });
              },
              onclose: () => {
                liveSession = null;
                if (!closed) sendJson({ type: 'closed' });
              },
            },
          });
        } catch (err) {
          console.error('Gemini Live connect error:', err);
          sendJson({
            type: 'error',
            error: err instanceof Error ? err.message : 'Could not connect to Gemini Live.',
          });
        }
        return;
      }

      if (!liveSession) return;

      if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
        try {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch {
          // ignore if session closing
        }
      } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        try {
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text.trim().slice(0, 2000) }] }],
            turnComplete: true,
          });
        } catch {
          // ignore
        }
      } else if (msg.type === 'stop') {
        closeLiveSession();
      }
    });

    ws.on('close', () => {
      closed = true;
      closeLiveSession();
    });

    ws.on('error', () => {
      closed = true;
      closeLiveSession();
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Nova server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
