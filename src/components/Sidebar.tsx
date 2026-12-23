import React, { useState } from 'react';
import {
  Award,
  Bell,
  Brain,
  ChevronDown,
  FileText,
  HeartPulse,
  Image as ImageIcon,
  LayoutTemplate,
  MessageSquare,
  Pin,
  Plus,
  Search,
  Settings,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { ActiveView, Conversation, ConversationTemplate } from '../types';

interface SidebarProps {
  assistantName: string;
  conversations: Conversation[];
  activeConversationId: string;
  activeView: ActiveView;
  templates: ConversationTemplate[];
  documentsCount: number;
  memoriesCount: number;
  starredCount: number;
  automationCount?: number;
  mediaCount?: number;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (id: string) => void;
  onTogglePin: (id: string) => void;
  onStartTemplate: (template: ConversationTemplate) => void;
  onNavigate: (view: ActiveView) => void;
  onOpenCommandPalette?: () => void;
}

function formatBadge(count?: number): string | null {
  if (!count || count <= 0) return null;
  return count > 99 ? '99+' : String(count);
}

export const Sidebar: React.FC<SidebarProps> = ({
  assistantName,
  conversations,
  activeConversationId,
  activeView,
  templates,
  documentsCount,
  memoriesCount,
  starredCount,
  automationCount = 0,
  mediaCount = 0,
  isOpenMobile,
  onCloseMobile,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onTogglePin,
  onStartTemplate,
  onNavigate,
  onOpenCommandPalette,
}) => {
  const [search, setSearch] = useState('');
  const [showTemplates, setShowTemplates] = useState(false);

  const filteredConversations = conversations
    .filter((c) => {
      const q = search.trim().toLowerCase();
      if (!q) return true;
      if (c.title.toLowerCase().includes(q)) return true;
      return c.messages.some((m) => m.text.toLowerCase().includes(q));
    })
    .sort((a, b) => {
      if (!!a.pinned === !!b.pinned) return b.updatedAt - a.updatedAt;
      return a.pinned ? -1 : 1;
    });

  const workspaceItems: Array<{
    id: ActiveView;
    label: string;
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    badge?: number;
    urgent?: boolean;
  }> = [
    {
      id: 'automation',
      label: 'Reminders & Inbox',
      icon: Bell,
      badge: automationCount > 0 ? automationCount : undefined,
      urgent: true,
    },
    {
      id: 'documents',
      label: 'Documents',
      icon: FileText,
      badge: documentsCount > 0 ? documentsCount : undefined,
    },
    {
      id: 'media',
      label: 'Media Gallery',
      icon: ImageIcon,
      badge: mediaCount > 0 ? mediaCount : undefined,
    },
    {
      id: 'memories',
      label: `${assistantName}'s memory`,
      icon: Brain,
      badge: memoriesCount > 0 ? memoriesCount : undefined,
    },
    {
      id: 'wellbeing',
      label: 'Wellbeing',
      icon: HeartPulse,
    },
    {
      id: 'achievements',
      label: 'Achievements',
      icon: Award,
    },
    {
      id: 'starred',
      label: 'Starred',
      icon: Star,
      badge: starredCount > 0 ? starredCount : undefined,
    },
  ];

  const settingsSelected = activeView === 'settings';

  const content = (
    <aside
      aria-label="Sidebar navigation"
      className="h-full w-72 flex flex-col border-r shrink-0 select-none"
      style={{
        backgroundColor: 'var(--nova-surface)',
        borderColor: 'var(--nova-border)',
        color: 'var(--nova-text)',
      }}
    >
      {/* Brand Header */}
      <div
        className="h-14 px-4 flex items-center justify-between border-b shrink-0"
        style={{
          backgroundColor: 'var(--nova-bar)',
          borderColor: 'var(--nova-border)',
        }}
      >
        <div className="flex items-center gap-2.5 font-semibold text-base tracking-tight">
          <span className="w-5 h-5 flex items-center justify-center shrink-0">
            <Sparkles className="w-[19px] h-[19px]" style={{ color: 'var(--nova-primary)' }} />
          </span>
          <span className="truncate">{assistantName}</span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          title="Close menu"
          aria-label="Close menu"
          className="nova-icon-btn w-8 h-8 rounded-full lg:hidden flex items-center justify-center cursor-pointer"
          style={{ color: 'var(--nova-muted)' }}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary Action + Search */}
      <div className="px-3 pt-3 pb-2 space-y-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              onNewConversation();
              onCloseMobile();
            }}
            className="flex-1 h-9 flex items-center justify-center gap-2 px-3 rounded-xl text-sm font-medium transition-opacity hover:opacity-90 active:opacity-85 cursor-pointer"
            style={{
              backgroundColor: 'var(--nova-primary)',
              color: '#ffffff',
            }}
          >
            <Plus className="w-4 h-4 shrink-0" strokeWidth={2.2} />
            <span>New chat</span>
          </button>

          <button
            type="button"
            onClick={() => setShowTemplates((v) => !v)}
            title="Start from template"
            aria-label="Start from template"
            aria-expanded={showTemplates}
            className="h-9 px-2.5 rounded-xl border flex items-center justify-center gap-1 transition-colors cursor-pointer"
            style={{
              backgroundColor: showTemplates ? 'var(--nova-primary-container)' : 'var(--nova-bg)',
              borderColor: showTemplates ? 'var(--nova-primary)' : 'var(--nova-border)',
              color: showTemplates ? 'var(--nova-on-primary-container)' : 'var(--nova-muted)',
            }}
          >
            <LayoutTemplate className="w-4 h-4 shrink-0" />
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${showTemplates ? 'rotate-180' : ''}`}
            />
          </button>
        </div>

        {showTemplates && (
          <div
            className="p-1.5 rounded-xl border space-y-0.5"
            style={{
              backgroundColor: 'var(--nova-bg)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <div
              className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.06em]"
              style={{ color: 'var(--nova-muted)' }}
            >
              Templates
            </div>
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  onStartTemplate(tpl);
                  setShowTemplates(false);
                  onCloseMobile();
                }}
                className="nova-nav-item w-full text-left px-2.5 py-1.5 rounded-lg text-sm flex items-center gap-2.5 cursor-pointer"
              >
                <span className="w-5 h-5 flex items-center justify-center text-sm shrink-0">
                  {tpl.emoji}
                </span>
                <span className="truncate">{tpl.name}</span>
              </button>
            ))}
          </div>
        )}

        <div
          className="h-9 flex items-center gap-2 px-3 rounded-xl border text-sm transition-colors focus-within:border-[var(--nova-primary)]"
          style={{
            backgroundColor: 'var(--nova-bg)',
            borderColor: 'var(--nova-border)',
          }}
        >
          <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--nova-muted)' }} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search chats…"
            aria-label="Search conversations"
            className="w-full bg-transparent outline-none text-sm placeholder:opacity-70"
            style={{ color: 'var(--nova-text)' }}
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="w-5 h-5 rounded-full flex items-center justify-center cursor-pointer"
              style={{ color: 'var(--nova-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : onOpenCommandPalette ? (
            <button
              type="button"
              onClick={() => {
                onCloseMobile();
                onOpenCommandPalette();
              }}
              title="Global search & commands (Ctrl+K)"
              className="px-1.5 py-0.5 rounded-md border text-[10px] font-mono leading-none shrink-0 cursor-pointer hover:opacity-80"
              style={{
                borderColor: 'var(--nova-border)',
                color: 'var(--nova-muted)',
              }}
            >
              Ctrl K
            </button>
          ) : null}
        </div>
      </div>

      {/* Unified Scrollable Middle: Conversations + Workspace */}
      <nav
        aria-label="Conversations and workspace"
        className="flex-1 min-h-0 overflow-y-auto px-2 pb-2 space-y-3"
      >
        {/* Conversations */}
        <div className="space-y-0.5">
          <div
            className="px-3 pt-1.5 pb-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.06em]"
            style={{ color: 'var(--nova-muted)' }}
          >
            <span>Conversations</span>
            {conversations.length > 1 && (
              <span className="font-medium tabular-nums opacity-75">{conversations.length}</span>
            )}
          </div>

          {filteredConversations.length === 0 ? (
            <div className="px-3 py-3 text-xs text-center" style={{ color: 'var(--nova-muted)' }}>
              No matching conversations
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const isSelected = activeView === 'chat' && conv.id === activeConversationId;
              return (
                <div
                  key={conv.id}
                  data-active={isSelected ? 'true' : undefined}
                  className="nova-nav-item group relative flex items-center gap-2.5 rounded-xl min-h-[38px] px-3 py-1.5 text-sm cursor-pointer"
                  style={{
                    backgroundColor: isSelected ? 'var(--nova-primary-container)' : undefined,
                    color: isSelected ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                  }}
                  onClick={() => {
                    onSelectConversation(conv.id);
                    onCloseMobile();
                  }}
                >
                  {isSelected && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full"
                      style={{ backgroundColor: 'var(--nova-primary)' }}
                    />
                  )}

                  <span
                    className="w-5 h-5 flex items-center justify-center shrink-0"
                    style={{
                      color: isSelected ? 'var(--nova-on-primary-container)' : 'var(--nova-muted)',
                    }}
                  >
                    <MessageSquare className="w-[17px] h-[17px]" strokeWidth={isSelected ? 2.1 : 1.8} />
                  </span>

                  <span
                    className={`flex-1 min-w-0 truncate leading-snug ${isSelected ? 'font-semibold' : 'font-medium'}`}
                  >
                    {conv.title}
                  </span>

                  {/* Pinned indicator when idle; full action buttons on hover/focus/active */}
                  <div
                    className={`items-center gap-0.5 shrink-0 ${
                      isSelected
                        ? 'flex'
                        : conv.pinned
                          ? 'flex'
                          : 'hidden group-hover:flex group-focus-within:flex'
                    }`}
                  >
                    <button
                      type="button"
                      title={conv.pinned ? 'Unpin conversation' : 'Pin conversation'}
                      aria-label={conv.pinned ? 'Unpin conversation' : 'Pin conversation'}
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePin(conv.id);
                      }}
                      className={`nova-icon-btn w-6 h-6 rounded-lg flex items-center justify-center cursor-pointer ${
                        conv.pinned
                          ? 'opacity-100'
                          : 'opacity-70 hover:opacity-100'
                      }`}
                      style={{
                        color: conv.pinned
                          ? isSelected
                            ? 'var(--nova-on-primary-container)'
                            : 'var(--nova-primary)'
                          : 'inherit',
                      }}
                    >
                      <Pin
                        className="w-3.5 h-3.5"
                        fill={conv.pinned ? 'currentColor' : 'none'}
                      />
                    </button>

                    {conversations.length > 1 && (
                      <button
                        type="button"
                        title="Delete conversation"
                        aria-label="Delete conversation"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteConversation(conv.id);
                        }}
                        className={`nova-icon-btn w-6 h-6 rounded-lg items-center justify-center cursor-pointer opacity-70 hover:opacity-100 ${
                          isSelected
                            ? 'flex'
                            : 'hidden group-hover:flex group-focus-within:flex'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Workspace */}
        <div
          className="pt-2.5 border-t space-y-0.5"
          style={{ borderColor: 'var(--nova-border)' }}
        >
          <div
            className="px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.06em]"
            style={{ color: 'var(--nova-muted)' }}
          >
            Workspace
          </div>

          {workspaceItems.map((item) => {
            const Icon = item.icon;
            const isSelected = activeView === item.id;
            const badgeText = formatBadge(item.badge);

            return (
              <button
                key={item.id}
                type="button"
                aria-current={isSelected ? 'page' : undefined}
                data-active={isSelected ? 'true' : undefined}
                onClick={() => {
                  onNavigate(item.id);
                  onCloseMobile();
                }}
                className="nova-nav-item relative w-full flex items-center gap-2.5 min-h-[38px] px-3 py-1.5 rounded-xl text-sm cursor-pointer"
                style={{
                  backgroundColor: isSelected ? 'var(--nova-primary-container)' : undefined,
                  color: isSelected ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                }}
              >
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full"
                    style={{ backgroundColor: 'var(--nova-primary)' }}
                  />
                )}

                <span
                  className="w-5 h-5 flex items-center justify-center shrink-0"
                  style={{
                    color: isSelected ? 'var(--nova-on-primary-container)' : 'var(--nova-muted)',
                  }}
                >
                  <Icon className="w-[17px] h-[17px]" strokeWidth={isSelected ? 2.1 : 1.8} />
                </span>

                <span
                  className={`flex-1 min-w-0 text-left truncate leading-snug ${isSelected ? 'font-semibold' : 'font-medium'}`}
                >
                  {item.label}
                </span>

                {badgeText && (
                  <span
                    className={`min-w-[20px] text-right text-xs tabular-nums leading-none shrink-0 ${
                      item.urgent ? 'font-semibold' : 'font-medium'
                    }`}
                    style={{
                      color: isSelected
                        ? 'var(--nova-on-primary-container)'
                        : item.urgent
                          ? 'var(--nova-primary)'
                          : 'var(--nova-muted)',
                      opacity: isSelected ? 0.9 : 1,
                    }}
                  >
                    {badgeText}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Pinned Minimal Settings Footer */}
      <div
        className="px-2 pt-2 border-t shrink-0"
        style={{
          borderColor: 'var(--nova-border)',
          paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))',
        }}
      >
        <button
          type="button"
          aria-current={settingsSelected ? 'page' : undefined}
          data-active={settingsSelected ? 'true' : undefined}
          onClick={() => {
            onNavigate('settings');
            onCloseMobile();
          }}
          className="nova-nav-item relative w-full flex items-center gap-2.5 min-h-[38px] px-3 py-1.5 rounded-xl text-sm cursor-pointer"
          style={{
            backgroundColor: settingsSelected ? 'var(--nova-primary-container)' : undefined,
            color: settingsSelected ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
          }}
        >
          {settingsSelected && (
            <span
              aria-hidden="true"
              className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full"
              style={{ backgroundColor: 'var(--nova-primary)' }}
            />
          )}
          <span
            className="w-5 h-5 flex items-center justify-center shrink-0"
            style={{
              color: settingsSelected ? 'var(--nova-on-primary-container)' : 'var(--nova-muted)',
            }}
          >
            <Settings className="w-[17px] h-[17px]" strokeWidth={settingsSelected ? 2.1 : 1.8} />
          </span>
          <span
            className={`flex-1 min-w-0 text-left truncate leading-snug ${settingsSelected ? 'font-semibold' : 'font-medium'}`}
          >
            Settings
          </span>
        </button>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <div className="hidden lg:block h-full">{content}</div>

      {/* Mobile drawer overlay */}
      {isOpenMobile && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="relative z-10 h-full shadow-2xl">{content}</div>
          <div
            className="flex-1 bg-black/40 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
        </div>
      )}
    </>
  );
};
