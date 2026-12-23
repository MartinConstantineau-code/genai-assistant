// Agent capabilities: weather, reminders, routines, morning briefing.
// Split from server.ts for size; everything operates on the per-user JSON
// store and the shared union-merge semantics.

import fs from 'node:fs';
import path from 'node:path';

export interface Reminder {
  id: string;
  text: string;
  dueAt: number; // epoch ms
  createdAt: number;
  done: boolean;
  fired: boolean;
}

export interface Routine {
  id: string;
  prompt: string;
  timeHHMM: string; // "07:30" local user time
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

export interface AgentStore {
  reminders?: Reminder[];
  routines?: Routine[];
  notifications?: NovaNotification[];
  timezone?: string;
  latitude?: number;
  longitude?: number;
  locationName?: string;
  briefingCache?: { day: string; text: string };
  [key: string]: unknown;
}

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ---------------------------------------------------------------------------
// Weather (open-meteo, no API key)
// ---------------------------------------------------------------------------

interface GeoResult {
  latitude: number;
  longitude: number;
  name: string;
  country?: string;
}

export async function geocode(place: string): Promise<GeoResult | null> {
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(place)}&count=1&language=en&format=json`;
    const res = await fetch(url);
    const json = (await res.json()) as { results?: GeoResult[] };
    return json.results?.[0] ?? null;
  } catch {
    return null;
  }
}

const WEATHER_CODES: Record<number, string> = {
  0: 'clear sky', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast',
  45: 'fog', 48: 'icy fog', 51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'heavy freezing rain',
  71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains',
  80: 'light showers', 81: 'showers', 82: 'violent showers',
  85: 'light snow showers', 86: 'snow showers',
  95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with heavy hail',
};

export async function getWeather(args: {
  location?: string;
  latitude?: number;
  longitude?: number;
}): Promise<Record<string, unknown>> {
  let lat = args.latitude;
  let lon = args.longitude;
  const name = args.location ?? 'your location';

  let resolvedName = name;
  if ((!lat || !lon) && args.location) {
    const geo = await geocode(args.location);
    if (!geo) return { error: `Could not find location "${args.location}".` };
    lat = geo.latitude;
    lon = geo.longitude;
    resolvedName = geo.name + (geo.country ? `, ${geo.country}` : '');
  }
  if (!lat || !lon) {
    return { error: 'No location available — ask the user where they are, or use their stored location.' };
  }

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code` +
      `&timezone=auto&forecast_days=2`;
    const res = await fetch(url);
    const json = (await res.json()) as {
      current?: {
        temperature_2m: number;
        apparent_temperature: number;
        weather_code: number;
        wind_speed_10m: number;
        relative_humidity_2m: number;
      };
      daily?: {
        temperature_2m_max: number[];
        temperature_2m_min: number[];
        precipitation_probability_max: number[];
        weather_code: number[];
      };
    };
    const c = json.current;
    if (!c) return { error: 'Weather lookup failed.' };
    return {
      location: resolvedName,
      now: {
        temperatureC: c.temperature_2m,
        feelsLikeC: c.apparent_temperature,
        conditions: WEATHER_CODES[c.weather_code] ?? `code ${c.weather_code}`,
        windKmh: c.wind_speed_10m,
        humidityPct: c.relative_humidity_2m,
      },
      today: json.daily
        ? {
            highC: json.daily.temperature_2m_max[0],
            lowC: json.daily.temperature_2m_min[0],
            precipChancePct: json.daily.precipitation_probability_max[0],
          }
        : undefined,
      tomorrow: json.daily
        ? {
            highC: json.daily.temperature_2m_max[1],
            lowC: json.daily.temperature_2m_min[1],
            precipChancePct: json.daily.precipitation_probability_max[1],
            conditions: WEATHER_CODES[json.daily.weather_code[1]] ?? undefined,
          }
        : undefined,
    };
  } catch (err) {
    return { error: `Weather lookup failed: ${err instanceof Error ? err.message : 'unknown'}` };
  }
}

// ---------------------------------------------------------------------------
// Scheduling helpers
// ---------------------------------------------------------------------------

export function nextRunTime(timeHHMM: string, repeat: Routine['repeat'], fromMs: number): number {
  const [hh, mm] = timeHHMM.split(':').map((x) => parseInt(x, 10));
  const base = new Date(fromMs);
  const candidate = new Date(base);
  candidate.setHours(hh || 8, mm || 0, 0, 0);
  if (candidate.getTime() <= fromMs) {
    candidate.setDate(candidate.getDate() + 1);
  }
  if (repeat === 'weekdays') {
    while (candidate.getDay() === 0 || candidate.getDay() === 6) {
      candidate.setDate(candidate.getDate() + 1);
    }
  } else if (repeat === 'weekly') {
    candidate.setDate(candidate.getDate() + 6); // roughly a week out from now
  }
  return candidate.getTime();
}

// ---------------------------------------------------------------------------
// Agent tool definitions (appended to the base Nova toolset)
// ---------------------------------------------------------------------------

export const AGENT_TOOL_DEFS = [
  {
    name: 'get_weather',
    description: 'Gets current weather and forecast for a place using a free weather service.',
    parameters: {
      type: 'object',
      properties: {
        location: {
          type: 'string',
          description: 'City or place name, e.g. "Montreal". Omit to use the user stored location.',
        },
      },
    },
  },
  {
    name: 'set_reminder',
    description:
      'Schedules a reminder that notifies the user at a future time. Compute remind_at from the current time (use get_current_time if unsure).',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'What to remind the user about.' },
        remind_at: {
          type: 'string',
          description: 'ISO 8601 datetime with timezone offset, e.g. 2026-12-23T18:00:00-05:00',
        },
      },
      required: ['text', 'remind_at'],
    },
  },
  {
    name: 'list_reminders',
    description: 'Lists pending (not yet fired or done) reminders.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'cancel_reminder',
    description: 'Cancels a pending reminder by id or text match.',
    parameters: {
      type: 'object',
      properties: {
        match: { type: 'string', description: 'Reminder id or a keyword from its text.' },
      },
      required: ['match'],
    },
  },
  {
    name: 'create_routine',
    description:
      'Creates a recurring automation: Nova runs the given prompt on a schedule and delivers the result as a notification, even when the app is closed.',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'The instruction Nova executes, e.g. "check the weather and tell me if I need an umbrella".',
        },
        time: { type: 'string', description: 'Local time of day HH:MM, e.g. "07:30".' },
        repeat: {
          type: 'string',
          description: 'one of: once, daily, weekdays, weekly',
        },
      },
      required: ['prompt', 'time', 'repeat'],
    },
  },
  {
    name: 'list_routines',
    description: 'Lists the user routines/automations.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'get_morning_briefing',
    description:
      'Generates the user morning briefing: weather, today reminders, and a short news digest. Call when the user asks for a briefing or their morning update.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'read_webpage',
    description: 'Fetches a web page and returns its main text content. Use when the user pastes a link or needs details beyond search snippets.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The full URL to fetch.' },
      },
      required: ['url'],
    },
  },
  {
    name: 'generate_image',
    description: 'Generates an image from a text description. The image is delivered to the user directly in chat.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Detailed description of the image to create.' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'draft_message',
    description:
      'Opens the user messaging app with a pre-filled draft SMS to a phone number or contact. Use when the user asks to text/message someone.',
    parameters: {
      type: 'object',
      properties: {
        recipient: { type: 'string', description: 'Phone number or contact name.' },
        message: { type: 'string', description: 'The drafted message text.' },
      },
      required: ['recipient', 'message'],
    },
  },
  {
    name: 'call_contact',
    description: 'Opens the phone dialer pre-filled with a number. The user still presses call themselves.',
    parameters: {
      type: 'object',
      properties: {
        recipient: { type: 'string', description: 'Phone number or contact name to dial.' },
      },
      required: ['recipient'],
    },
  },
  {
    name: 'set_location',
    description: 'Stores the user location for weather and briefings.',
    parameters: {
      type: 'object',
      properties: {
        location: { type: 'string', description: 'City or place name.' },
      },
      required: ['location'],
    },
  },
];

// ---------------------------------------------------------------------------
// Store access used by tool execution + scheduler + routes
// ---------------------------------------------------------------------------

export interface AgentStoreIO {
  read(userId: string): AgentStore;
  write(userId: string, state: AgentStore): void;
}

const userLocks = new Map<string, Promise<unknown>>();

/** Serializes read-modify-write cycles on a given user's JSON store file. */
export async function withUserLock<T>(userId: string, fn: () => Promise<T> | T): Promise<T> {
  const prev = userLocks.get(userId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(() => fn());
  userLocks.set(userId, next);
  try {
    return await next;
  } finally {
    if (userLocks.get(userId) === next) {
      userLocks.delete(userId);
    }
  }
}

export function makeAgentStoreIO(dataDir: string): AgentStoreIO {
  return {
    read(userId) {
      try {
        const raw = fs.readFileSync(path.join(dataDir, `${userId}.json`), 'utf8');
        return JSON.parse(raw) as AgentStore;
      } catch {
        return {};
      }
    },
    write(userId, state) {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = path.join(dataDir, `${userId}.json.tmp`);
      fs.writeFileSync(tmp, JSON.stringify(state));
      fs.renameSync(tmp, path.join(dataDir, `${userId}.json`));
    },
  };
}

/** Executes one agent tool against the user's store. Returns the tool output
 *  object, or null when the tool name is not an agent tool. */
export async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  userId: string,
  store: AgentStoreIO
): Promise<Record<string, unknown> | null> {
  if (name === 'get_weather') {
    const state = store.read(userId);
    return getWeather({
      location:
        typeof args.location === 'string' && args.location
          ? args.location
          : state.locationName,
      latitude: state.latitude,
      longitude: state.longitude,
    });
  }

  if (name === 'set_location') {
    const place = String(args.location ?? '').trim();
    if (!place) return { error: 'empty location' };
    const geo = await geocode(place);
    if (!geo) return { error: `Could not find "${place}".` };
    const state = store.read(userId);
    state.latitude = geo.latitude;
    state.longitude = geo.longitude;
    state.locationName = geo.name + (geo.country ? `, ${geo.country}` : '');
    store.write(userId, state);
    return { status: 'location stored', location: state.locationName };
  }

  if (name === 'draft_message' || name === 'call_contact') {
    // handled in server.ts — needs client-action emission
    return null;
  }

  if (name === 'read_webpage') {
    const url = String(args.url ?? '').trim();
    if (!/^https?:\/\//.test(url)) return { error: 'invalid url' };
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12_000);
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'NovaAssistant/1.0 (+personal use)' },
      });
      clearTimeout(timeout);
      if (!res.ok) return { error: `HTTP ${res.status}` };
      const html = await res.text();
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
        .replace(/<header[\s\S]*?<\/header>/gi, ' ')
        .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 5000);
      if (!text) return { error: 'page had no readable text' };
      return { url, content: text, truncated: html.length > 5000 };
    } catch (err) {
      return { error: `fetch failed: ${err instanceof Error ? err.message : 'unknown'}` };
    }
  }

  if (name === 'set_reminder') {
    const text = String(args.text ?? '').trim();
    const when = Date.parse(String(args.remind_at ?? ''));
    if (!text || Number.isNaN(when)) {
      return { error: 'need text and a valid remind_at datetime' };
    }
    const state = store.read(userId);
    const reminders = state.reminders ?? [];
    const reminder: Reminder = {
      id: makeId('rem'),
      text,
      dueAt: when,
      createdAt: Date.now(),
      done: false,
      fired: false,
    };
    reminders.push(reminder);
    state.reminders = reminders;
    store.write(userId, state);
    return {
      status: 'reminder set',
      id: reminder.id,
      text,
      fires_at: new Date(when).toLocaleString('en-US'),
    };
  }

  if (name === 'list_reminders') {
    const state = store.read(userId);
    const pending = (state.reminders ?? []).filter((r) => !r.done && !r.fired);
    return {
      reminders: pending.map((r) => ({
        id: r.id,
        text: r.text,
        fires_at: new Date(r.dueAt).toLocaleString('en-US'),
      })),
    };
  }

  if (name === 'cancel_reminder') {
    const match = String(args.match ?? '').toLowerCase();
    const state = store.read(userId);
    const reminders = state.reminders ?? [];
    const victim = reminders.find(
      (r) => !r.done && (r.id === match || r.text.toLowerCase().includes(match))
    );
    if (!victim) return { error: 'no matching pending reminder' };
    victim.done = true;
    state.reminders = reminders;
    store.write(userId, state);
    return { status: 'reminder cancelled', text: victim.text };
  }

  if (name === 'create_routine') {
    const prompt = String(args.prompt ?? '').trim();
    const time = String(args.time ?? '08:00').trim();
    const repeatRaw = String(args.repeat ?? 'daily').trim();
    const repeat = (['once', 'daily', 'weekdays', 'weekly'].includes(repeatRaw)
      ? repeatRaw
      : 'daily') as Routine['repeat'];
    if (!prompt) return { error: 'empty prompt' };
    const state = store.read(userId);
    const routines = state.routines ?? [];
    const routine: Routine = {
      id: makeId('rtn'),
      prompt,
      timeHHMM: /^\d{1,2}:\d{2}$/.test(time) ? time : '08:00',
      repeat,
      nextRunAt: nextRunTime(/^\d{1,2}:\d{2}$/.test(time) ? time : '08:00', repeat, Date.now()),
      createdAt: Date.now(),
      enabled: true,
    };
    routines.push(routine);
    state.routines = routines;
    store.write(userId, state);
    return {
      status: 'routine created',
      id: routine.id,
      prompt,
      time: routine.timeHHMM,
      repeat,
      next_run: new Date(routine.nextRunAt).toLocaleString('en-US'),
    };
  }

  if (name === 'list_routines') {
    const state = store.read(userId);
    return {
      routines: (state.routines ?? []).map((r) => ({
        id: r.id,
        prompt: r.prompt,
        time: r.timeHHMM,
        repeat: r.repeat,
        enabled: r.enabled,
        next_run: new Date(r.nextRunAt).toLocaleString('en-US'),
      })),
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Scheduler — fires reminders and routines into the notification queue
// ---------------------------------------------------------------------------

export interface RoutineRunner {
  (userId: string, prompt: string): Promise<string>;
}

export function startScheduler(
  dataDir: string,
  store: AgentStoreIO,
  runRoutine: RoutineRunner
): void {
  const tick = async () => {
    let users: string[] = [];
    try {
      users = fs
        .readdirSync(dataDir)
        .filter((f) => f.endsWith('.json') && !f.endsWith('.tmp'))
        .map((f) => f.replace(/\.json$/, ''));
    } catch {
      return;
    }

    for (const userId of users) {
      const dueRoutines: Array<{ prompt: string }> = [];
      await withUserLock(userId, () => {
        const state = store.read(userId);
        let dirty = false;
        const now = Date.now();
        const notifications = state.notifications ?? [];

        for (const reminder of state.reminders ?? []) {
          if (!reminder.done && !reminder.fired && reminder.dueAt <= now) {
            reminder.fired = true;
            notifications.push({
              id: makeId('ntf'),
              kind: 'reminder',
              title: 'Reminder',
              body: reminder.text,
              at: now,
              delivered: false,
            });
            dirty = true;
          }
        }

        for (const routine of state.routines ?? []) {
          if (!routine.enabled || routine.nextRunAt > now) continue;
          dirty = true;
          if (routine.repeat === 'once') {
            routine.enabled = false;
          } else {
            routine.nextRunAt = nextRunTime(routine.timeHHMM, routine.repeat, now);
          }
          dueRoutines.push({ prompt: routine.prompt });
        }

        if (notifications.length > 0) {
          state.notifications = notifications.slice(-100);
        }
        if (dirty) store.write(userId, state);
      });

      for (const routine of dueRoutines) {
        void runRoutine(userId, routine.prompt)
          .then((text) =>
            withUserLock(userId, () => {
              const s2 = store.read(userId);
              const n2 = s2.notifications ?? [];
              n2.push({
                id: makeId('ntf'),
                kind: 'routine',
                title: `Routine: ${routine.prompt.slice(0, 50)}`,
                body: text.slice(0, 2000),
                at: Date.now(),
                delivered: false,
              });
              s2.notifications = n2.slice(-100);
              store.write(userId, s2);
            })
          )
          .catch(() => {
            /* best effort */
          });
      }
    }
  };

  setInterval(() => {
    void tick().catch(() => {
      /* never crash the scheduler */
    });
  }, 30_000);
  void tick();
}

// ---------------------------------------------------------------------------
// Morning briefing
// ---------------------------------------------------------------------------

export async function buildBriefingContext(userId: string, store: AgentStoreIO): Promise<string> {
  const state = store.read(userId);
  const parts: string[] = [];

  if (state.latitude && state.longitude) {
    const weather = await getWeather({
      latitude: state.latitude,
      longitude: state.longitude,
      location: state.locationName,
    });
    if (!weather.error) {
      const now = weather.now as Record<string, unknown>;
      const today = weather.today as Record<string, unknown> | undefined;
      parts.push(
        `Weather in ${weather.location}: ${now.conditions}, ${now.temperatureC}°C` +
          (today ? ` (high ${today.highC}°, low ${today.lowC}°, ${today.precipChancePct}% precipitation chance)` : '')
      );
    }
  } else {
    parts.push('Weather: no location set yet — suggest the user set one with "my location is …".');
  }

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = new Date(todayStart);
  todayEnd.setDate(todayEnd.getDate() + 1);
  const todays = (state.reminders ?? []).filter(
    (r) => !r.done && r.dueAt >= todayStart.getTime() && r.dueAt < todayEnd.getTime()
  );
  if (todays.length > 0) {
    parts.push(
      'Reminders due today:\n' +
        todays.map((r) => `- ${new Date(r.dueAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}: ${r.text}`).join('\n')
    );
  }
  const pending = (state.reminders ?? []).filter((r) => !r.done && !r.fired);
  if (pending.length > todays.length) {
    parts.push(`(${pending.length - todays.length} more reminders scheduled beyond today.)`);
  }

  return parts.join('\n\n');
}
