import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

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
        return parseUnary();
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
  type: 'remember' | 'forget' | 'log_mood';
  fact?: string;
  query?: string;
  mood?: number;
  note?: string;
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

  return tools;
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, hasApiKey: Boolean(process.env.GEMINI_API_KEY) });
  });

  app.post('/api/chat', async (req, res) => {
    try {
      const body = req.body as ChatRequestBody;
      const userMessage = (body.message ?? '').trim();
      if (!userMessage && !body.imageDataUrl) {
        res.status(400).json({ error: 'Message or image is required.' });
        return;
      }

      const ai = getAiClient();
      const model = 'gemini-helium';
      const tools = buildNovaTools(body.disabledTools ?? [], Boolean(body.webSearch));

      // Build conversation turns using Interactions API stateless step replay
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

      const systemInstruction =
        body.systemInstruction ||
        'You are Nova, a helpful, concise personal assistant.';

      const actions: ClientAction[] = [];
      const toolsUsed: string[] = [];

      // First turn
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

      // Handle up to 3 tool-call rounds
      let accumulatedSteps = [...inputSteps];
      for (let round = 0; round < 3; round++) {
        const steps = (interaction.steps ?? []) as Array<Record<string, unknown>>;
        const functionCalls = steps.filter((s) => s.type === 'function_call');
        if (functionCalls.length === 0) break;

        accumulatedSteps = [...accumulatedSteps, ...steps];

        const resultSteps = functionCalls.map((call) => {
          const name = String(call.name ?? '');
          const args = (call.arguments ?? {}) as Record<string, unknown>;
          toolsUsed.push(name);

          let output: Record<string, unknown>;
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
              output = { now: formatted, timezone: tz, iso: now.toISOString() };
            } catch {
              const now = new Date();
              output = { now: now.toUTCString(), timezone: 'UTC', iso: now.toISOString() };
            }
          } else if (name === 'calculate') {
            const expr = String(args.expression ?? '');
            output = { expression: expr, result: evaluateMathExpression(expr) };
          } else if (name === 'remember') {
            const fact = String(args.fact ?? '').trim();
            if (fact) {
              actions.push({ type: 'remember', fact });
              output = { status: 'remembered', fact };
            } else {
              output = { status: 'empty fact, not stored' };
            }
          } else if (name === 'forget') {
            const query = String(args.query ?? '').trim();
            if (query) {
              actions.push({ type: 'forget', query });
              output = { status: 'forgot matching memories', query };
            } else {
              output = { status: 'empty query' };
            }
          } else if (name === 'log_mood') {
            const rawMood = Number(args.mood ?? 3);
            const mood = Math.max(1, Math.min(5, Math.round(rawMood)));
            const note = String(args.note ?? '').slice(0, 140);
            actions.push({ type: 'log_mood', mood, note });
            output = { status: 'logged', mood, note };
          } else {
            output = { error: `Unknown tool: ${name}` };
          }

          return {
            type: 'function_result',
            call_id: String(call.id ?? ''),
            name,
            result: JSON.stringify(output),
          };
        });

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

      const webSources: Array<{ url: string; title?: string }> = [];
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url) {
                  if (!webSources.some((s) => s.url === ann.url)) {
                    webSources.push({ url: ann.url, title: ann.title });
                  }
                }
              }
            }
          }
        }
      }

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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nova server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
