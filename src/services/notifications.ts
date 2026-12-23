import { getUserId } from './sync';

export interface NovaNotification {
  id: string;
  kind: 'reminder' | 'routine' | 'briefing';
  title: string;
  body: string;
  at: number;
  delivered: boolean;
}

/** Polls for due notifications; the server marks them delivered. */
export async function pollNotifications(): Promise<NovaNotification[]> {
  try {
    const res = await fetch('/api/notifications', { headers: { 'x-nova-user': getUserId() } });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.notifications as NovaNotification[]) ?? [];
  } catch {
    return [];
  }
}

export async function notificationHistory(): Promise<NovaNotification[]> {
  try {
    const res = await fetch('/api/notifications/history', { headers: { 'x-nova-user': getUserId() } });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.notifications as NovaNotification[]) ?? [];
  } catch {
    return [];
  }
}
