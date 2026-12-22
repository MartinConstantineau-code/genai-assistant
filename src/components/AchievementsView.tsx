import React from 'react';
import { ArrowLeft, Award, CheckCircle2, Lock, Menu, Star } from 'lucide-react';
import { ACHIEVEMENTS_CATALOG } from '../services/novaData';
import type { ChatMessage, Conversation } from '../types';

interface AchievementsViewProps {
  unlockedIds: string[];
  onBack: () => void;
  onOpenMobileMenu: () => void;
}

export const AchievementsView: React.FC<AchievementsViewProps> = ({
  unlockedIds,
  onBack,
  onOpenMobileMenu,
}) => {
  const unlockedSet = new Set(unlockedIds);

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
          className="p-2 rounded-full cursor-pointer"
          style={{ color: 'var(--nova-text)' }}
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-lg font-medium flex-1">Achievements</h1>
        <span className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
          {unlockedIds.length} / {ACHIEVEMENTS_CATALOG.length}
        </span>
      </header>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-2xl mx-auto grid grid-cols-1 sm:grid-cols-2 gap-3">
          {ACHIEVEMENTS_CATALOG.map((ach) => {
            const isUnlocked = unlockedSet.has(ach.id);
            return (
              <div
                key={ach.id}
                className="p-4 rounded-2xl border flex items-start gap-3 transition-opacity"
                style={{
                  backgroundColor: isUnlocked
                    ? 'var(--nova-primary-container)'
                    : 'var(--nova-surface)',
                  borderColor: isUnlocked ? 'var(--nova-primary)' : 'var(--nova-border)',
                  color: isUnlocked ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                  opacity: isUnlocked ? 1 : 0.72,
                }}
              >
                <div className="mt-0.5 shrink-0">
                  {isUnlocked ? (
                    <Award className="w-5 h-5" />
                  ) : (
                    <Lock className="w-5 h-5 opacity-60" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold flex items-center gap-1.5">
                    <span>{ach.title}</span>
                    {isUnlocked && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                  </div>
                  <p className="text-xs mt-0.5 opacity-85">{ach.description}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

interface StarredViewProps {
  conversations: Conversation[];
  onBack: () => void;
  onOpenMobileMenu: () => void;
  onOpenConversation: (conversationId: string) => void;
  onUnstar: (conversationId: string, messageId: string) => void;
}

export const StarredView: React.FC<StarredViewProps> = ({
  conversations,
  onBack,
  onOpenMobileMenu,
  onOpenConversation,
  onUnstar,
}) => {
  const starredItems: Array<{ conv: Conversation; msg: ChatMessage }> = [];
  for (const conv of conversations) {
    for (const msg of conv.messages) {
      if (msg.starred) starredItems.push({ conv, msg });
    }
  }
  starredItems.sort((a, b) => b.msg.createdAt - a.msg.createdAt);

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
          className="p-2 rounded-full cursor-pointer"
          style={{ color: 'var(--nova-text)' }}
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-lg font-medium">Starred messages</h1>
      </header>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-2xl mx-auto space-y-3">
          {starredItems.length === 0 ? (
            <div className="py-12 text-center text-sm" style={{ color: 'var(--nova-muted)' }}>
              No starred messages yet. Click the star icon under any message to save it here.
            </div>
          ) : (
            starredItems.map(({ conv, msg }) => (
              <div
                key={msg.id}
                className="p-4 rounded-2xl border space-y-2"
                style={{
                  backgroundColor: 'var(--nova-surface)',
                  borderColor: 'var(--nova-border)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenConversation(conv.id)}
                    className="text-xs font-semibold hover:underline cursor-pointer"
                    style={{ color: 'var(--nova-primary)' }}
                  >
                    {conv.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => onUnstar(conv.id, msg.id)}
                    title="Remove star"
                    className="p-1 rounded cursor-pointer text-amber-600"
                  >
                    <Star className="w-4 h-4" fill="currentColor" />
                  </button>
                </div>
                <p className="text-sm whitespace-pre-wrap">{msg.text}</p>
                <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>
                  {msg.role === 'user' ? 'You' : 'Nova'} ·{' '}
                  {new Date(msg.createdAt).toLocaleString()}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
