import React, { useMemo, useState } from 'react';
import { Flame, Menu, Smile, TrendingDown, TrendingUp } from 'lucide-react';
import type { MoodEntry } from '../types';
import { computeJournalStreak } from '../services/storage';

interface WellbeingViewProps {
  moods: MoodEntry[];
  journalDays: string[];
  onBack: () => void;
  onOpenMobileMenu: () => void;
  onLogMood: (mood: number, note: string) => void;
  onStartJournal: () => void;
}

const MOOD_LABELS: Record<number, { emoji: string; label: string }> = {
  1: { emoji: '😞', label: 'Low' },
  2: { emoji: '😕', label: 'Down' },
  3: { emoji: '😐', label: 'Okay' },
  4: { emoji: '🙂', label: 'Good' },
  5: { emoji: '😄', label: 'Great' },
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

interface DayPoint {
  dateKey: string;
  label: string;
  avg: number | null;
  count: number;
  latestNote: string;
}

export const WellbeingView: React.FC<WellbeingViewProps> = ({
  moods,
  journalDays,
  onOpenMobileMenu,
  onLogMood,
  onStartJournal,
}) => {
  const [selectedMood, setSelectedMood] = useState<number>(4);
  const [note, setNote] = useState('');
  const [activeDayIdx, setActiveDayIdx] = useState<number | null>(null);

  const streak = useMemo(() => computeJournalStreak(journalDays), [journalDays]);

  const { weeklyAvg, deltaVsPrevWeek } = useMemo(() => {
    const now = Date.now();
    const weekMs = 7 * 24 * 60 * 60 * 1000;
    const thisWeek = moods.filter((m) => m.at >= now - weekMs);
    const prevWeek = moods.filter((m) => m.at >= now - 2 * weekMs && m.at < now - weekMs);
    const avgThis =
      thisWeek.length > 0 ? thisWeek.reduce((a, m) => a + m.mood, 0) / thisWeek.length : null;
    const avgPrev =
      prevWeek.length > 0 ? prevWeek.reduce((a, m) => a + m.mood, 0) / prevWeek.length : null;
    return {
      weeklyAvg: avgThis !== null ? avgThis.toFixed(1) : null,
      deltaVsPrevWeek: avgThis !== null && avgPrev !== null ? avgThis - avgPrev : null,
    };
  }, [moods]);

  // 14-day daily average series
  const last14Days = useMemo<DayPoint[]>(() => {
    const buckets = new Map<string, MoodEntry[]>();
    for (const m of moods) {
      const k = new Date(m.at).toISOString().slice(0, 10);
      const arr = buckets.get(k) ?? [];
      arr.push(m);
      buckets.set(k, arr);
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const out: DayPoint[] = [];
    for (let offset = 13; offset >= 0; offset--) {
      const d = new Date(today);
      d.setDate(d.getDate() - offset);
      const key = d.toISOString().slice(0, 10);
      const entries = buckets.get(key) ?? [];
      const avg =
        entries.length > 0
          ? entries.reduce((sum, e) => sum + e.mood, 0) / entries.length
          : null;
      const latestWithNote = [...entries].reverse().find((e) => e.note.trim());
      out.push({
        dateKey: key,
        label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        avg,
        count: entries.length,
        latestNote: latestWithNote?.note ?? '',
      });
    }
    return out;
  }, [moods]);

  // Weekday averages
  const weekdayStats = useMemo(() => {
    const sums = Array(7).fill(0) as number[];
    const counts = Array(7).fill(0) as number[];
    for (const m of moods) {
      const dow = new Date(m.at).getDay();
      sums[dow] += m.mood;
      counts[dow] += 1;
    }
    return WEEKDAYS.map((day, i) => ({
      day,
      avg: counts[i] > 0 ? sums[i] / counts[i] : 0,
      count: counts[i],
    }));
  }, [moods]);

  const handleLog = (e: React.FormEvent) => {
    e.preventDefault();
    onLogMood(selectedMood, note.trim());
    setNote('');
  };

  // Chart coordinates
  const chartW = 560;
  const chartH = 150;
  const padX = 24;
  const padY = 18;
  const xFor = (idx: number) => padX + (idx / 13) * (chartW - padX * 2);
  const yFor = (val: number) => padY + ((5 - val) / 4) * (chartH - padY * 2);

  const validPoints = last14Days
    .map((pt, idx) => (pt.avg !== null ? { idx, pt, x: xFor(idx), y: yFor(pt.avg) } : null))
    .filter((v): v is { idx: number; pt: DayPoint; x: number; y: number } => v !== null);

  const polylinePoints = validPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const activePoint =
    activeDayIdx !== null
      ? last14Days[activeDayIdx]
      : validPoints.length > 0
        ? validPoints[validPoints.length - 1].pt
        : null;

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
        <h1 className="text-lg font-medium">Wellbeing</h1>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-2xl mx-auto space-y-6">
          {/* Summary cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div
              className="p-4 rounded-2xl border"
              style={{
                backgroundColor: 'var(--nova-surface)',
                borderColor: 'var(--nova-border)',
              }}
            >
              <div className="flex items-center gap-1.5 text-xs mb-1" style={{ color: 'var(--nova-muted)' }}>
                <Flame className="w-4 h-4" style={{ color: 'var(--nova-primary)' }} />
                <span>Journal streak</span>
              </div>
              <div className="text-2xl font-semibold">
                {streak} day{streak === 1 ? '' : 's'}
              </div>
            </div>

            <div
              className="p-4 rounded-2xl border"
              style={{
                backgroundColor: 'var(--nova-surface)',
                borderColor: 'var(--nova-border)',
              }}
            >
              <div className="flex items-center gap-1.5 text-xs mb-1" style={{ color: 'var(--nova-muted)' }}>
                <Smile className="w-4 h-4" style={{ color: 'var(--nova-primary)' }} />
                <span>7-day mood</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-semibold">
                  {weeklyAvg ? `${weeklyAvg} / 5` : 'No data'}
                </span>
                {deltaVsPrevWeek !== null && Math.abs(deltaVsPrevWeek) >= 0.05 && (
                  <span
                    className="inline-flex items-center gap-0.5 text-xs font-medium"
                    style={{ color: deltaVsPrevWeek >= 0 ? '#059669' : '#dc2626' }}
                  >
                    {deltaVsPrevWeek >= 0 ? (
                      <TrendingUp className="w-3.5 h-3.5" />
                    ) : (
                      <TrendingDown className="w-3.5 h-3.5" />
                    )}
                    {deltaVsPrevWeek >= 0 ? '+' : ''}
                    {deltaVsPrevWeek.toFixed(1)}
                  </span>
                )}
              </div>
            </div>

            <div
              className="p-4 rounded-2xl border col-span-2 sm:col-span-1 flex flex-col justify-between"
              style={{
                backgroundColor: 'var(--nova-surface)',
                borderColor: 'var(--nova-border)',
              }}
            >
              <div className="text-xs mb-2" style={{ color: 'var(--nova-muted)' }}>
                Daily journal ({journalDays.length} total)
              </div>
              <button
                type="button"
                onClick={onStartJournal}
                className="py-1.5 px-3 rounded-full text-xs font-medium text-white cursor-pointer"
                style={{ backgroundColor: 'var(--nova-primary)' }}
              >
                Open journal chat
              </button>
            </div>
          </div>

          {/* Mood check-in */}
          <form
            onSubmit={handleLog}
            className="p-4 sm:p-5 rounded-2xl border space-y-4"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <h2 className="text-sm font-semibold">Check in your mood</h2>
            <div className="grid grid-cols-5 gap-2">
              {[1, 2, 3, 4, 5].map((level) => {
                const info = MOOD_LABELS[level];
                const active = selectedMood === level;
                return (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setSelectedMood(level)}
                    className="py-2.5 rounded-xl border flex flex-col items-center gap-1 transition-colors cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--nova-primary-container)' : 'var(--nova-bg)',
                      borderColor: active ? 'var(--nova-primary)' : 'var(--nova-border)',
                      color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                    }}
                  >
                    <span className="text-xl">{info.emoji}</span>
                    <span className="text-xs font-medium">{info.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                maxLength={140}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional note about how you feel..."
                className="flex-1 px-3.5 py-2 rounded-xl border text-sm outline-none"
                style={{
                  backgroundColor: 'var(--nova-bg)',
                  borderColor: 'var(--nova-border)',
                  color: 'var(--nova-text)',
                }}
              />
              <button
                type="submit"
                className="px-5 py-2 rounded-full text-sm font-medium text-white cursor-pointer"
                style={{ backgroundColor: 'var(--nova-primary)' }}
              >
                Log mood
              </button>
            </div>
          </form>

          {/* Interactive 14-day Mood Trend Chart */}
          <div
            className="p-4 sm:p-5 rounded-2xl border space-y-3"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">14-day mood trend</h2>
              {activePoint && activePoint.avg !== null && (
                <span className="text-xs font-medium" style={{ color: 'var(--nova-primary)' }}>
                  {activePoint.label} ·{' '}
                  {MOOD_LABELS[Math.round(activePoint.avg)]?.emoji ?? '🙂'}{' '}
                  {activePoint.avg.toFixed(1)}/5
                </span>
              )}
            </div>

            {validPoints.length === 0 ? (
              <p className="text-xs py-6 text-center" style={{ color: 'var(--nova-muted)' }}>
                Log your first mood check-in to plot your 14-day trend line.
              </p>
            ) : (
              <>
                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  className="w-full h-40 overflow-visible select-none"
                  role="img"
                  aria-label="14-day mood trend chart"
                >
                  {[1, 2, 3, 4, 5].map((lvl) => (
                    <g key={lvl}>
                      <line
                        x1={padX}
                        y1={yFor(lvl)}
                        x2={chartW - padX}
                        y2={yFor(lvl)}
                        stroke="currentColor"
                        strokeOpacity={0.12}
                        strokeDasharray={lvl === 3 ? '4 4' : undefined}
                      />
                      <text
                        x={6}
                        y={yFor(lvl) + 4}
                        fontSize={10}
                        fill="currentColor"
                        opacity={0.45}
                      >
                        {lvl}
                      </text>
                    </g>
                  ))}

                  {validPoints.length >= 2 && (
                    <polyline
                      fill="none"
                      stroke="var(--nova-primary)"
                      strokeWidth={2.75}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={polylinePoints}
                    />
                  )}

                  {validPoints.map(({ idx, x, y, pt }) => {
                    const isFocused = activePoint?.dateKey === pt.dateKey;
                    return (
                      <g
                        key={pt.dateKey}
                        onMouseEnter={() => setActiveDayIdx(idx)}
                        onClick={() => setActiveDayIdx(idx)}
                        className="cursor-pointer"
                      >
                        <circle
                          cx={x}
                          cy={y}
                          r={isFocused ? 7 : 5}
                          fill="var(--nova-primary)"
                          stroke="var(--nova-surface)"
                          strokeWidth={2}
                        />
                        <circle cx={x} cy={y} r={14} fill="transparent" />
                      </g>
                    );
                  })}
                </svg>

                <div className="flex justify-between text-[10px]" style={{ color: 'var(--nova-muted)' }}>
                  <span>{last14Days[0]?.label}</span>
                  <span>{last14Days[6]?.label}</span>
                  <span>{last14Days[13]?.label}</span>
                </div>

                {activePoint?.latestNote && (
                  <div
                    className="text-xs px-3 py-2 rounded-xl"
                    style={{
                      backgroundColor: 'var(--nova-surface-alt)',
                      color: 'var(--nova-text)',
                    }}
                  >
                    <span className="font-medium">{activePoint.label}:</span> &ldquo;
                    {activePoint.latestNote}&rdquo;
                  </div>
                )}
              </>
            )}
          </div>

          {/* Weekday Averages */}
          {moods.length > 0 && (
            <div
              className="p-4 sm:p-5 rounded-2xl border space-y-3"
              style={{
                backgroundColor: 'var(--nova-surface)',
                borderColor: 'var(--nova-border)',
              }}
            >
              <h2 className="text-sm font-semibold">Mood by day of week</h2>
              <div className="grid grid-cols-7 gap-2 items-end h-28 pt-2">
                {weekdayStats.map((w) => {
                  const pct = w.avg > 0 ? Math.max(12, (w.avg / 5) * 100) : 6;
                  return (
                    <div key={w.day} className="flex flex-col items-center gap-1 h-full justify-end">
                      <span className="text-[10px] font-medium" style={{ color: 'var(--nova-muted)' }}>
                        {w.avg > 0 ? w.avg.toFixed(1) : '–'}
                      </span>
                      <div className="w-full max-w-[30px] flex-1 flex items-end">
                        <div
                          className="w-full rounded-t-lg transition-all"
                          style={{
                            height: `${pct}%`,
                            backgroundColor:
                              w.avg > 0 ? 'var(--nova-primary)' : 'var(--nova-border)',
                            opacity: w.avg > 0 ? 0.85 : 0.4,
                          }}
                          title={w.count > 0 ? `${w.day}: ${w.avg.toFixed(1)}/5 (${w.count})` : `${w.day}: no entries`}
                        />
                      </div>
                      <span className="text-[11px]" style={{ color: 'var(--nova-muted)' }}>
                        {w.day}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Recent moods */}
          <div className="space-y-2">
            <h2 className="text-sm font-semibold">Recent check-ins</h2>
            {moods.length === 0 ? (
              <p className="text-sm py-6 text-center" style={{ color: 'var(--nova-muted)' }}>
                No moods logged yet. Log above or tell Nova how you feel in chat.
              </p>
            ) : (
              <div
                className="rounded-2xl border divide-y overflow-hidden"
                style={{
                  backgroundColor: 'var(--nova-surface)',
                  borderColor: 'var(--nova-border)',
                }}
              >
                {[...moods]
                  .reverse()
                  .slice(0, 30)
                  .map((entry) => {
                    const info = MOOD_LABELS[entry.mood] ?? MOOD_LABELS[3];
                    return (
                      <div key={entry.id} className="px-4 py-3 flex items-center gap-3">
                        <span className="text-xl">{info.emoji}</span>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium">
                            {info.label} ({entry.mood}/5)
                          </div>
                          {entry.note && (
                            <div className="text-xs truncate" style={{ color: 'var(--nova-muted)' }}>
                              {entry.note}
                            </div>
                          )}
                        </div>
                        <div className="text-xs shrink-0" style={{ color: 'var(--nova-muted)' }}>
                          {new Date(entry.at).toLocaleDateString()}
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
