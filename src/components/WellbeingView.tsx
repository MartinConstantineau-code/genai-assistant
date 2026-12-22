import React, { useMemo, useState } from 'react';
import { ArrowLeft, Flame, Menu, Smile } from 'lucide-react';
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

export const WellbeingView: React.FC<WellbeingViewProps> = ({
  moods,
  journalDays,
  onBack,
  onOpenMobileMenu,
  onLogMood,
  onStartJournal,
}) => {
  const [selectedMood, setSelectedMood] = useState<number>(4);
  const [note, setNote] = useState('');

  const streak = useMemo(() => computeJournalStreak(journalDays), [journalDays]);

  const weeklyAvg = useMemo(() => {
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const recent = moods.filter((m) => m.at >= cutoff);
    if (recent.length === 0) return null;
    const sum = recent.reduce((acc, m) => acc + m.mood, 0);
    return (sum / recent.length).toFixed(1);
  }, [moods]);

  const handleLog = (e: React.FormEvent) => {
    e.preventDefault();
    onLogMood(selectedMood, note.trim());
    setNote('');
  };

  return (
    <div className="flex-1 flex flex-col h-full min-w-0">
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
          className="p-2 rounded-full lg:hidden cursor-pointer"
          style={{ color: 'var(--nova-text)' }}
        >
          <Menu className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={onBack}
          title="Back to chat"
          className="p-2 rounded-full cursor-pointer"
          style={{ color: 'var(--nova-text)' }}
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-lg font-medium">Wellbeing</h1>
      </header>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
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
              <div className="text-2xl font-semibold">
                {weeklyAvg ? `${weeklyAvg} / 5` : 'No data'}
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
