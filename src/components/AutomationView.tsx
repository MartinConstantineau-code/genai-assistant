import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CalendarClock,
  Check,
  Clock,
  Inbox,
  MapPin,
  Menu,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Sun,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import type { NovaNotification, Reminder, Routine } from '../types';
import {
  createReminder,
  createRoutine,
  deleteReminder,
  deleteRoutine,
  fetchAgentOverview,
  loadCachedOverview,
  runMorningBriefing,
  saveCachedOverview,
  setAgentLocation,
  updateReminder,
  updateRoutine,
} from '../services/agent';
import { triggerHaptic } from '../services/haptics';

interface AutomationViewProps {
  onBack: () => void;
  onOpenMobileMenu: () => void;
  onOpenInChat: (prompt: string) => void;
  onCountsChanged?: (pendingReminders: number, unreadCount: number) => void;
}

type TabId = 'reminders' | 'routines' | 'inbox';

function toLocalDateTimeValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultDueLocal(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
  return toLocalDateTimeValue(d.getTime());
}

export const AutomationView: React.FC<AutomationViewProps> = ({
  onOpenMobileMenu,
  onOpenInChat,
  onCountsChanged,
}) => {
  const [tab, setTab] = useState<TabId>('reminders');
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [notifications, setNotifications] = useState<NovaNotification[]>([]);
  const [locationName, setLocationName] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [offlineCache, setOfflineCache] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Location editor
  const [editingLocation, setEditingLocation] = useState(false);
  const [locationDraft, setLocationDraft] = useState('');
  const [savingLocation, setSavingLocation] = useState(false);

  // Reminder form
  const [remText, setRemText] = useState('');
  const [remDue, setRemDue] = useState(defaultDueLocal);
  const [savingRem, setSavingRem] = useState(false);

  // Reminder inline edit
  const [editingRemId, setEditingRemId] = useState<string | null>(null);
  const [editRemText, setEditRemText] = useState('');
  const [editRemDue, setEditRemDue] = useState('');

  // Routine form
  const [rtnPrompt, setRtnPrompt] = useState('');
  const [rtnTime, setRtnTime] = useState('08:00');
  const [rtnRepeat, setRtnRepeat] = useState<Routine['repeat']>('daily');
  const [savingRtn, setSavingRtn] = useState(false);

  // Routine inline edit
  const [editingRtnId, setEditingRtnId] = useState<string | null>(null);
  const [editRtnPrompt, setEditRtnPrompt] = useState('');
  const [editRtnTime, setEditRtnTime] = useState('08:00');
  const [editRtnRepeat, setEditRtnRepeat] = useState<Routine['repeat']>('daily');

  // Morning briefing
  const [runningBriefing, setRunningBriefing] = useState(false);
  const [latestBriefing, setLatestBriefing] = useState<string | null>(null);

  const persistCache = useCallback(
    (
      nextRem: Reminder[],
      nextRtn: Routine[],
      nextNtf: NovaNotification[],
      nextLoc: string | null
    ) => {
      saveCachedOverview({
        reminders: nextRem,
        routines: nextRtn,
        notifications: nextNtf,
        locationName: nextLoc,
      });
    },
    []
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    let hadCache = false;
    const cached = await loadCachedOverview();
    if (cached) {
      hadCache = true;
      setReminders(cached.reminders);
      setRoutines(cached.routines);
      setNotifications(cached.notifications);
      setLocationName(cached.locationName);
      onCountsChanged?.(
        cached.reminders.filter((r) => !r.done).length,
        cached.notifications.length
      );
    }
    try {
      const data = await fetchAgentOverview();
      setReminders(data.reminders);
      setRoutines(data.routines);
      setNotifications(data.notifications);
      setLocationName(data.locationName);
      setOfflineCache(false);
      const pending = data.reminders.filter((r) => !r.done).length;
      onCountsChanged?.(pending, data.notifications.length);
    } catch (err) {
      if (hadCache) {
        setOfflineCache(true);
      } else {
        setError(err instanceof Error ? err.message : 'Could not load automation data.');
      }
    } finally {
      setLoading(false);
    }
  }, [onCountsChanged]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    const city = locationDraft.trim();
    if (!city) return;
    setSavingLocation(true);
    setError(null);
    try {
      const resolved = await setAgentLocation(city);
      setLocationName(resolved);
      setEditingLocation(false);
      setLocationDraft('');
      persistCache(reminders, routines, notifications, resolved);
      triggerHaptic(8);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not set location');
    } finally {
      setSavingLocation(false);
    }
  };

  const handleAddReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = remText.trim();
    const dueMs = Date.parse(remDue);
    if (!text || Number.isNaN(dueMs)) return;
    setSavingRem(true);
    setError(null);
    try {
      const created = await createReminder(text, dueMs);
      triggerHaptic(8);
      setReminders((prev) => {
        const next = [...prev, created].sort((a, b) => a.dueAt - b.dueAt);
        onCountsChanged?.(next.filter((r) => !r.done).length, notifications.length);
        persistCache(next, routines, notifications, locationName);
        return next;
      });
      setRemText('');
      setRemDue(defaultDueLocal());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add reminder');
    } finally {
      setSavingRem(false);
    }
  };

  const handleToggleReminder = async (rem: Reminder) => {
    triggerHaptic(6);
    try {
      const updated = await updateReminder(rem.id, { done: !rem.done });
      setReminders((prev) => {
        const next = prev.map((r) => (r.id === rem.id ? updated : r));
        onCountsChanged?.(next.filter((r) => !r.done).length, notifications.length);
        persistCache(next, routines, notifications, locationName);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update reminder');
    }
  };

  const handleSaveReminderEdit = async (id: string) => {
    const text = editRemText.trim();
    const dueMs = Date.parse(editRemDue);
    if (!text || Number.isNaN(dueMs)) return;
    setError(null);
    try {
      const updated = await updateReminder(id, { text, dueAt: dueMs });
      triggerHaptic(8);
      setReminders((prev) => {
        const next = prev.map((r) => (r.id === id ? updated : r)).sort((a, b) => a.dueAt - b.dueAt);
        persistCache(next, routines, notifications, locationName);
        return next;
      });
      setEditingRemId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save reminder');
    }
  };

  const handleDeleteReminder = async (id: string) => {
    triggerHaptic(6);
    try {
      await deleteReminder(id);
      setReminders((prev) => {
        const next = prev.filter((r) => r.id !== id);
        onCountsChanged?.(next.filter((r) => !r.done).length, notifications.length);
        persistCache(next, routines, notifications, locationName);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete reminder');
    }
  };

  const handleAddRoutine = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = rtnPrompt.trim();
    if (!prompt) return;
    setSavingRtn(true);
    setError(null);
    try {
      const created = await createRoutine(prompt, rtnTime, rtnRepeat);
      triggerHaptic(8);
      setRoutines((prev) => {
        const next = [...prev, created];
        persistCache(reminders, next, notifications, locationName);
        return next;
      });
      setRtnPrompt('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add routine');
    } finally {
      setSavingRtn(false);
    }
  };

  const handleToggleRoutine = async (rtn: Routine) => {
    triggerHaptic(6);
    try {
      const updated = await updateRoutine(rtn.id, { enabled: !rtn.enabled });
      setRoutines((prev) => {
        const next = prev.map((r) => (r.id === rtn.id ? updated : r));
        persistCache(reminders, next, notifications, locationName);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update routine');
    }
  };

  const handleSaveRoutineEdit = async (id: string) => {
    const prompt = editRtnPrompt.trim();
    if (!prompt) return;
    setError(null);
    try {
      const updated = await updateRoutine(id, {
        prompt,
        timeHHMM: editRtnTime,
        repeat: editRtnRepeat,
      });
      triggerHaptic(8);
      setRoutines((prev) => {
        const next = prev.map((r) => (r.id === id ? updated : r));
        persistCache(reminders, next, notifications, locationName);
        return next;
      });
      setEditingRtnId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save routine');
    }
  };

  const handleDeleteRoutine = async (id: string) => {
    triggerHaptic(6);
    try {
      await deleteRoutine(id);
      setRoutines((prev) => {
        const next = prev.filter((r) => r.id !== id);
        persistCache(reminders, next, notifications, locationName);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete routine');
    }
  };

  const handleRunBriefing = async () => {
    setRunningBriefing(true);
    setError(null);
    triggerHaptic(10);
    try {
      const res = await runMorningBriefing();
      setLatestBriefing(res.text);
      setNotifications((prev) => {
        const next = [res.notification, ...prev];
        persistCache(reminders, routines, next, locationName);
        return next;
      });
      setTab('inbox');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not run morning briefing');
    } finally {
      setRunningBriefing(false);
    }
  };

  const activeReminders = reminders.filter((r) => !r.done);
  const completedReminders = reminders.filter((r) => r.done);

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <header
        className="h-14 px-3 sm:px-4 flex items-center gap-2 border-b shrink-0"
        style={{
          backgroundColor: 'var(--nova-bar)',
          borderColor: 'var(--nova-border)',
        }}
      >
        <button
          type="button"
          onClick={onOpenMobileMenu}
          title="Open menu"
          className="p-2 rounded-full lg:hidden cursor-pointer"
          style={{ color: 'var(--nova-text)' }}
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex-1 min-w-0">
          <h1 className="text-lg font-medium truncate">Reminders &amp; Routines</h1>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          title="Refresh"
          className="p-2 rounded-full hover:bg-black/5 cursor-pointer"
          style={{ color: 'var(--nova-muted)' }}
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-2xl mx-auto space-y-5">
          {/* Morning Briefing Hero Action */}
          <div
            className="p-4 sm:p-5 rounded-2xl border space-y-3"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <div
                className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: 'var(--nova-primary-container)',
                  color: 'var(--nova-on-primary-container)',
                }}
              >
                <Sun className="w-6 h-6" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold">Morning Briefing</div>
                <p className="text-xs mt-0.5" style={{ color: 'var(--nova-muted)' }}>
                  Pulls live weather{locationName ? ` for ${locationName}` : ''}, today&apos;s
                  reminders, and a crisp focus summary into your inbox.
                </p>
                <div className="mt-1.5 flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      setLocationDraft(locationName ?? '');
                      setEditingLocation((v) => !v);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium hover:underline cursor-pointer"
                    style={{ color: 'var(--nova-primary)' }}
                  >
                    <MapPin className="w-3 h-3" />
                    <span>{locationName ? `${locationName} · Change city` : 'Set city for weather'}</span>
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={handleRunBriefing}
                disabled={runningBriefing}
                className="px-4 py-2.5 rounded-full text-sm font-medium text-white flex items-center justify-center gap-2 shrink-0 disabled:opacity-50 cursor-pointer"
                style={{ backgroundColor: 'var(--nova-primary)' }}
              >
                <Sparkles className={`w-4 h-4 ${runningBriefing ? 'animate-pulse' : ''}`} />
                <span>{runningBriefing ? 'Generating…' : 'Run Briefing'}</span>
              </button>
            </div>

            {editingLocation && (
              <form
                onSubmit={(e) => void handleSaveLocation(e)}
                className="flex items-center gap-2 pt-2 border-t"
                style={{ borderColor: 'var(--nova-border)' }}
              >
                <input
                  type="text"
                  value={locationDraft}
                  onChange={(e) => setLocationDraft(e.target.value)}
                  placeholder="Enter city (e.g. Toronto, Tokyo, London)…"
                  className="flex-1 px-3 py-1.5 rounded-xl border text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--nova-bg)',
                    borderColor: 'var(--nova-border)',
                    color: 'var(--nova-text)',
                  }}
                />
                <button
                  type="submit"
                  disabled={savingLocation || !locationDraft.trim()}
                  className="px-3.5 py-1.5 rounded-full text-xs font-medium text-white disabled:opacity-40 cursor-pointer"
                  style={{ backgroundColor: 'var(--nova-primary)' }}
                >
                  {savingLocation ? 'Saving…' : 'Save'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingLocation(false)}
                  className="p-1.5 rounded-full hover:bg-black/5 cursor-pointer"
                  style={{ color: 'var(--nova-muted)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            )}
          </div>

          {offlineCache && (
            <div
              className="px-4 py-2 rounded-xl border text-xs flex items-center gap-2"
              style={{
                backgroundColor: 'var(--nova-surface-alt)',
                borderColor: 'var(--nova-border)',
                color: 'var(--nova-muted)',
              }}
            >
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span>Offline — showing cached reminders, routines, and inbox items.</span>
            </div>
          )}

          {latestBriefing && (
            <div
              className="p-4 rounded-2xl border space-y-2.5"
              style={{
                backgroundColor: 'var(--nova-surface-alt)',
                borderColor: 'var(--nova-primary)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--nova-primary)' }}>
                  Latest Morning Briefing
                </span>
                <button
                  type="button"
                  onClick={() => onOpenInChat('Give me a deeper follow-up on my morning briefing.')}
                  className="text-xs font-medium underline cursor-pointer"
                  style={{ color: 'var(--nova-primary)' }}
                >
                  Discuss in chat
                </button>
              </div>
              <p className="text-sm whitespace-pre-wrap leading-relaxed">{latestBriefing}</p>
            </div>
          )}

          {error && (
            <div className="px-4 py-2.5 rounded-xl border border-red-400/40 bg-red-500/10 text-xs text-red-600 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Segmented Tabs */}
          <div
            className="grid grid-cols-3 p-1 rounded-2xl border"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            {(
              [
                {
                  id: 'reminders' as TabId,
                  label: 'Reminders',
                  icon: <Bell className="w-4 h-4" />,
                  count: activeReminders.length,
                },
                {
                  id: 'routines' as TabId,
                  label: 'Routines',
                  icon: <CalendarClock className="w-4 h-4" />,
                  count: routines.filter((r) => r.enabled).length,
                },
                {
                  id: 'inbox' as TabId,
                  label: 'Inbox',
                  icon: <Inbox className="w-4 h-4" />,
                  count: notifications.length,
                },
              ]
            ).map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className="py-2 px-2 rounded-xl text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--nova-primary-container)' : 'transparent',
                    color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-muted)',
                  }}
                >
                  {t.icon}
                  <span>{t.label}</span>
                  {t.count > 0 && (
                    <span className="text-[11px] opacity-80">({t.count})</span>
                  )}
                </button>
              );
            })}
          </div>

          {/* REMINDERS TAB */}
          {tab === 'reminders' && (
            <div className="space-y-4">
              <form
                onSubmit={handleAddReminder}
                className="p-4 rounded-2xl border space-y-3"
                style={{
                  backgroundColor: 'var(--nova-surface)',
                  borderColor: 'var(--nova-border)',
                }}
              >
                <div className="text-sm font-semibold">New reminder</div>
                <input
                  type="text"
                  value={remText}
                  onChange={(e) => setRemText(e.target.value)}
                  placeholder="e.g. Call the dentist, review Q3 notes…"
                  maxLength={280}
                  className="w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--nova-bg)',
                    borderColor: 'var(--nova-border)',
                    color: 'var(--nova-text)',
                  }}
                />
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="datetime-local"
                    value={remDue}
                    onChange={(e) => setRemDue(e.target.value)}
                    className="flex-1 px-3.5 py-2 rounded-xl border text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--nova-bg)',
                      borderColor: 'var(--nova-border)',
                      color: 'var(--nova-text)',
                    }}
                  />
                  <button
                    type="submit"
                    disabled={savingRem || !remText.trim()}
                    className="px-5 py-2 rounded-full text-sm font-medium text-white flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer"
                    style={{ backgroundColor: 'var(--nova-primary)' }}
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add reminder</span>
                  </button>
                </div>
              </form>

              {activeReminders.length === 0 ? (
                <div className="py-10 text-center text-sm" style={{ color: 'var(--nova-muted)' }}>
                  No active reminders. Add one above or ask Nova in chat (&ldquo;remind me at 5pm…&rdquo;).
                </div>
              ) : (
                <div
                  className="rounded-2xl border divide-y overflow-hidden"
                  style={{
                    backgroundColor: 'var(--nova-surface)',
                    borderColor: 'var(--nova-border)',
                  }}
                >
                  {activeReminders.map((rem) => {
                    const overdue = rem.dueAt < Date.now();
                    const isEditing = editingRemId === rem.id;
                    return (
                      <div key={rem.id} className="px-4 py-3">
                        {isEditing ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              value={editRemText}
                              onChange={(e) => setEditRemText(e.target.value)}
                              className="w-full px-3 py-1.5 rounded-xl border text-sm outline-none"
                              style={{
                                backgroundColor: 'var(--nova-bg)',
                                borderColor: 'var(--nova-border)',
                                color: 'var(--nova-text)',
                              }}
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="datetime-local"
                                value={editRemDue}
                                onChange={(e) => setEditRemDue(e.target.value)}
                                className="flex-1 px-3 py-1.5 rounded-xl border text-xs outline-none"
                                style={{
                                  backgroundColor: 'var(--nova-bg)',
                                  borderColor: 'var(--nova-border)',
                                  color: 'var(--nova-text)',
                                }}
                              />
                              <button
                                type="button"
                                onClick={() => void handleSaveReminderEdit(rem.id)}
                                className="px-3.5 py-1.5 rounded-full text-xs font-medium text-white cursor-pointer"
                                style={{ backgroundColor: 'var(--nova-primary)' }}
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingRemId(null)}
                                className="px-3 py-1.5 rounded-full text-xs cursor-pointer"
                                style={{ color: 'var(--nova-muted)' }}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => void handleToggleReminder(rem)}
                              title="Mark complete"
                              className="w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 cursor-pointer"
                              style={{ borderColor: 'var(--nova-primary)' }}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-medium break-words">{rem.text}</div>
                              <div
                                className="text-xs flex items-center gap-1 mt-0.5"
                                style={{ color: overdue ? '#dc2626' : 'var(--nova-muted)' }}
                              >
                                <Clock className="w-3 h-3" />
                                <span>
                                  {new Date(rem.dueAt).toLocaleString(undefined, {
                                    month: 'short',
                                    day: 'numeric',
                                    hour: 'numeric',
                                    minute: '2-digit',
                                  })}
                                  {rem.fired ? ' · Notified' : overdue ? ' · Due' : ''}
                                </span>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRemId(rem.id);
                                setEditRemText(rem.text);
                                setEditRemDue(toLocalDateTimeValue(rem.dueAt));
                              }}
                              title="Edit reminder"
                              className="p-2 rounded-full hover:bg-black/5 cursor-pointer"
                              style={{ color: 'var(--nova-muted)' }}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteReminder(rem.id)}
                              title="Delete reminder"
                              className="p-2 rounded-full hover:bg-black/5 cursor-pointer"
                              style={{ color: 'var(--nova-muted)' }}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {completedReminders.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--nova-muted)' }}>
                    Completed ({completedReminders.length})
                  </div>
                  <div
                    className="rounded-2xl border divide-y overflow-hidden opacity-75"
                    style={{
                      backgroundColor: 'var(--nova-surface)',
                      borderColor: 'var(--nova-border)',
                    }}
                  >
                    {completedReminders.slice(0, 15).map((rem) => (
                      <div key={rem.id} className="px-4 py-2.5 flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => void handleToggleReminder(rem)}
                          title="Mark incomplete"
                          className="w-5 h-5 rounded-full flex items-center justify-center shrink-0 text-white cursor-pointer"
                          style={{ backgroundColor: 'var(--nova-primary)' }}
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <div className="flex-1 min-w-0 text-sm line-through" style={{ color: 'var(--nova-muted)' }}>
                          {rem.text}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteReminder(rem.id)}
                          className="p-1.5 rounded-full hover:bg-black/5 cursor-pointer"
                          style={{ color: 'var(--nova-muted)' }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ROUTINES TAB */}
          {tab === 'routines' && (
            <div className="space-y-4">
              <form
                onSubmit={handleAddRoutine}
                className="p-4 rounded-2xl border space-y-3"
                style={{
                  backgroundColor: 'var(--nova-surface)',
                  borderColor: 'var(--nova-border)',
                }}
              >
                <div className="text-sm font-semibold">New scheduled routine</div>
                <p className="text-xs" style={{ color: 'var(--nova-muted)' }}>
                  Nova executes this prompt automatically on schedule and delivers the result to your inbox.
                </p>
                <input
                  type="text"
                  value={rtnPrompt}
                  onChange={(e) => setRtnPrompt(e.target.value)}
                  placeholder="e.g. Check today's weather and tell me if I need an umbrella"
                  maxLength={500}
                  className="w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--nova-bg)',
                    borderColor: 'var(--nova-border)',
                    color: 'var(--nova-text)',
                  }}
                />
                <div className="flex flex-wrap gap-2">
                  <input
                    type="time"
                    value={rtnTime}
                    onChange={(e) => setRtnTime(e.target.value)}
                    className="px-3.5 py-2 rounded-xl border text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--nova-bg)',
                      borderColor: 'var(--nova-border)',
                      color: 'var(--nova-text)',
                    }}
                  />
                  <select
                    value={rtnRepeat}
                    onChange={(e) => setRtnRepeat(e.target.value as Routine['repeat'])}
                    className="px-3.5 py-2 rounded-xl border text-sm outline-none"
                    style={{
                      backgroundColor: 'var(--nova-bg)',
                      borderColor: 'var(--nova-border)',
                      color: 'var(--nova-text)',
                    }}
                  >
                    <option value="daily">Daily</option>
                    <option value="weekdays">Weekdays</option>
                    <option value="weekly">Weekly</option>
                    <option value="once">Once</option>
                  </select>
                  <button
                    type="submit"
                    disabled={savingRtn || !rtnPrompt.trim()}
                    className="ml-auto px-5 py-2 rounded-full text-sm font-medium text-white flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                    style={{ backgroundColor: 'var(--nova-primary)' }}
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create routine</span>
                  </button>
                </div>
              </form>

              {routines.length === 0 ? (
                <div className="py-10 text-center text-sm" style={{ color: 'var(--nova-muted)' }}>
                  No routines yet. Create one above to run background prompts automatically.
                </div>
              ) : (
                <div
                  className="rounded-2xl border divide-y overflow-hidden"
                  style={{
                    backgroundColor: 'var(--nova-surface)',
                    borderColor: 'var(--nova-border)',
                  }}
                >
                  {routines.map((rtn) => {
                    const isEditing = editingRtnId === rtn.id;
                    return (
                      <div key={rtn.id} className="px-4 py-3.5">
                        {isEditing ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              value={editRtnPrompt}
                              onChange={(e) => setEditRtnPrompt(e.target.value)}
                              className="w-full px-3 py-1.5 rounded-xl border text-sm outline-none"
                              style={{
                                backgroundColor: 'var(--nova-bg)',
                                borderColor: 'var(--nova-border)',
                                color: 'var(--nova-text)',
                              }}
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="time"
                                value={editRtnTime}
                                onChange={(e) => setEditRtnTime(e.target.value)}
                                className="px-3 py-1.5 rounded-xl border text-xs outline-none"
                                style={{
                                  backgroundColor: 'var(--nova-bg)',
                                  borderColor: 'var(--nova-border)',
                                  color: 'var(--nova-text)',
                                }}
                              />
                              <select
                                value={editRtnRepeat}
                                onChange={(e) => setEditRtnRepeat(e.target.value as Routine['repeat'])}
                                className="px-3 py-1.5 rounded-xl border text-xs outline-none"
                                style={{
                                  backgroundColor: 'var(--nova-bg)',
                                  borderColor: 'var(--nova-border)',
                                  color: 'var(--nova-text)',
                                }}
                              >
                                <option value="daily">Daily</option>
                                <option value="weekdays">Weekdays</option>
                                <option value="weekly">Weekly</option>
                                <option value="once">Once</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => void handleSaveRoutineEdit(rtn.id)}
                                className="ml-auto px-3.5 py-1.5 rounded-full text-xs font-medium text-white cursor-pointer"
                                style={{ backgroundColor: 'var(--nova-primary)' }}
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingRtnId(null)}
                                className="px-3 py-1.5 rounded-full text-xs cursor-pointer"
                                style={{ color: 'var(--nova-muted)' }}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start gap-3">
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-medium break-words">{rtn.prompt}</div>
                              <div className="text-xs mt-1 flex flex-wrap items-center gap-2" style={{ color: 'var(--nova-muted)' }}>
                                <span>{rtn.timeHHMM}</span>
                                <span>·</span>
                                <span className="capitalize">{rtn.repeat}</span>
                                <span>·</span>
                                <span>
                                  Next:{' '}
                                  {new Date(rtn.nextRunAt).toLocaleString(undefined, {
                                    month: 'short',
                                    day: 'numeric',
                                    hour: 'numeric',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                role="switch"
                                aria-checked={rtn.enabled}
                                onClick={() => void handleToggleRoutine(rtn)}
                                className="w-11 h-6 rounded-full transition-colors relative cursor-pointer"
                                style={{
                                  backgroundColor: rtn.enabled ? 'var(--nova-primary)' : 'var(--nova-border)',
                                }}
                              >
                                <span
                                  className="block w-4 h-4 rounded-full bg-white transition-transform absolute top-1"
                                  style={{
                                    transform: rtn.enabled ? 'translateX(24px)' : 'translateX(4px)',
                                  }}
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingRtnId(rtn.id);
                                  setEditRtnPrompt(rtn.prompt);
                                  setEditRtnTime(rtn.timeHHMM);
                                  setEditRtnRepeat(rtn.repeat);
                                }}
                                title="Edit routine"
                                className="p-2 rounded-full hover:bg-black/5 cursor-pointer"
                                style={{ color: 'var(--nova-muted)' }}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteRoutine(rtn.id)}
                                title="Delete routine"
                                className="p-2 rounded-full hover:bg-black/5 cursor-pointer"
                                style={{ color: 'var(--nova-muted)' }}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* INBOX TAB */}
          {tab === 'inbox' && (
            <div className="space-y-3">
              {notifications.length === 0 ? (
                <div className="py-12 text-center text-sm" style={{ color: 'var(--nova-muted)' }}>
                  Your notification inbox is empty. Fired reminders, routine runs, and Morning
                  Briefings appear here.
                </div>
              ) : (
                notifications.map((ntf) => (
                  <div
                    key={ntf.id}
                    className="p-4 rounded-2xl border space-y-1.5"
                    style={{
                      backgroundColor: 'var(--nova-surface)',
                      borderColor: 'var(--nova-border)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full"
                        style={{
                          backgroundColor: 'var(--nova-primary-container)',
                          color: 'var(--nova-on-primary-container)',
                        }}
                      >
                        {ntf.kind}
                      </span>
                      <span className="text-xs" style={{ color: 'var(--nova-muted)' }}>
                        {new Date(ntf.at).toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="text-sm font-semibold">{ntf.title}</div>
                    <p className="text-sm whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--nova-muted)' }}>
                      {ntf.body}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
