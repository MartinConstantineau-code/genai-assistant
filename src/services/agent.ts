import type { AgentOverview, NovaNotification, Reminder, Routine } from '../types';
import { idbGet, idbSet } from './idb';
import { getUserId } from './sync';

const AGENT_CACHE_KEY = 'nova_agent_overview_cache_v1';

function headers(json = true): Record<string, string> {
  const h: Record<string, string> = { 'x-nova-user': getUserId() };
  if (json) h['Content-Type'] = 'application/json';
  return h;
}

export function saveCachedOverview(overview: AgentOverview): void {
  void idbSet(AGENT_CACHE_KEY, overview);
  try {
    localStorage.setItem(AGENT_CACHE_KEY, JSON.stringify(overview));
  } catch {
    // ignore quota errors
  }
}

export async function loadCachedOverview(): Promise<AgentOverview | null> {
  const fromIdb = await idbGet<AgentOverview>(AGENT_CACHE_KEY);
  if (fromIdb) return fromIdb;
  try {
    const raw = localStorage.getItem(AGENT_CACHE_KEY);
    return raw ? (JSON.parse(raw) as AgentOverview) : null;
  } catch {
    return null;
  }
}

export async function fetchAgentOverview(): Promise<AgentOverview> {
  const res = await fetch('/api/agent/overview', { headers: headers(false) });
  if (!res.ok) throw new Error('Failed to load automation overview');
  const data = (await res.json()) as AgentOverview;
  saveCachedOverview(data);
  return data;
}

export async function setAgentLocation(location: string): Promise<string> {
  const res = await fetch('/api/agent/location', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ location }),
  });
  const data = (await res.json()) as { locationName?: string; error?: string };
  if (!res.ok || !data.locationName) {
    throw new Error(data.error || 'Could not update location');
  }
  return data.locationName;
}

export async function createReminder(text: string, dueAt: number): Promise<Reminder> {
  const res = await fetch('/api/reminders', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ text, dueAt }),
  });
  const data = (await res.json()) as { reminder?: Reminder; error?: string };
  if (!res.ok || !data.reminder) throw new Error(data.error || 'Could not create reminder');
  return data.reminder;
}

export async function updateReminder(
  id: string,
  patch: Partial<Pick<Reminder, 'done' | 'text' | 'dueAt'>>
): Promise<Reminder> {
  const res = await fetch(`/api/reminders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify(patch),
  });
  const data = (await res.json()) as { reminder?: Reminder; error?: string };
  if (!res.ok || !data.reminder) throw new Error(data.error || 'Could not update reminder');
  return data.reminder;
}

export async function deleteReminder(id: string): Promise<void> {
  const res = await fetch(`/api/reminders/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: headers(false),
  });
  if (!res.ok) throw new Error('Could not delete reminder');
}

export async function createRoutine(
  prompt: string,
  timeHHMM: string,
  repeat: Routine['repeat']
): Promise<Routine> {
  const res = await fetch('/api/routines', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ prompt, timeHHMM, repeat }),
  });
  const data = (await res.json()) as { routine?: Routine; error?: string };
  if (!res.ok || !data.routine) throw new Error(data.error || 'Could not create routine');
  return data.routine;
}

export async function updateRoutine(
  id: string,
  patch: Partial<Pick<Routine, 'enabled' | 'prompt' | 'timeHHMM' | 'repeat'>>
): Promise<Routine> {
  const res = await fetch(`/api/routines/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: headers(),
    body: JSON.stringify(patch),
  });
  const data = (await res.json()) as { routine?: Routine; error?: string };
  if (!res.ok || !data.routine) throw new Error(data.error || 'Could not update routine');
  return data.routine;
}

export async function deleteRoutine(id: string): Promise<void> {
  const res = await fetch(`/api/routines/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: headers(false),
  });
  if (!res.ok) throw new Error('Could not delete routine');
}

export async function runMorningBriefing(): Promise<{
  text: string;
  context: string;
  notification: NovaNotification;
}> {
  const res = await fetch('/api/briefing/run', {
    method: 'POST',
    headers: headers(),
  });
  const data = (await res.json()) as {
    text?: string;
    context?: string;
    notification?: NovaNotification;
    error?: string;
  };
  if (!res.ok || !data.text || !data.notification) {
    throw new Error(data.error || 'Could not generate morning briefing');
  }
  return {
    text: data.text,
    context: data.context ?? '',
    notification: data.notification,
  };
}

export async function extractDocumentFile(
  filename: string,
  dataBase64: string
): Promise<{ text: string; filename: string; charCount: number }> {
  const res = await fetch('/api/documents/extract', {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ filename, dataBase64 }),
  });
  const data = (await res.json()) as {
    text?: string;
    filename?: string;
    charCount?: number;
    error?: string;
  };
  if (!res.ok || !data.text) {
    throw new Error(data.error || `Could not extract text from ${filename}`);
  }
  return {
    text: data.text,
    filename: data.filename ?? filename,
    charCount: data.charCount ?? data.text.length,
  };
}

export async function fetchEmbeddings(texts: string[]): Promise<number[][] | null> {
  if (texts.length === 0) return null;
  try {
    const res = await fetch('/api/embeddings', {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ texts }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { embeddings?: number[][] | null };
    return Array.isArray(data.embeddings) ? data.embeddings : null;
  } catch {
    return null;
  }
}
