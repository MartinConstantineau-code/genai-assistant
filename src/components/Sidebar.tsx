import React, { useState } from 'react';
import {
  Award,
  Brain,
  FileText,
  HeartPulse,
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
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  assistantName: string;
  conversations: Conversation[];
  activeConversationId: string;
  activeView: ActiveView;
  templates: ConversationTemplate[];
  documentsCount: number;
  memoriesCount: number;
  starredCount: number;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (id: string) => void;
  onTogglePin: (id: string) => void;
  onStartTemplate: (template: ConversationTemplate) => void;
  onNavigate: (view: ActiveView) => void;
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
  isOpenMobile,
  onCloseMobile,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onTogglePin,
  onStartTemplate,
  onNavigate,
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

  const navItems: Array<{
    id: ActiveView;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    {
      id: 'documents',
      label: 'Documents',
      icon: <FileText className="w-4 h-4" />,
      badge: documentsCount > 0 ? documentsCount : undefined,
    },
    {
      id: 'memories',
      label: `${assistantName}'s memory`,
      icon: <Brain className="w-4 h-4" />,
      badge: memoriesCount > 0 ? memoriesCount : undefined,
    },
    {
      id: 'wellbeing',
      label: 'Wellbeing',
      icon: <HeartPulse className="w-4 h-4" />,
    },
    {
      id: 'achievements',
      label: 'Achievements',
      icon: <Award className="w-4 h-4" />,
    },
    {
      id: 'starred',
      label: 'Starred',
      icon: <Star className="w-4 h-4" />,
      badge: starredCount > 0 ? starredCount : undefined,
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: <Settings className="w-4 h-4" />,
    },
  ];

  const content = (
    <aside
      className="h-full w-72 flex flex-col border-r shrink-0 select-none"
      style={{
        backgroundColor: 'var(--nova-surface)',
        borderColor: 'var(--nova-border)',
        color: 'var(--nova-text)',
      }}
    >
      {/* Header */}
      <div
        className="h-14 px-4 flex items-center justify-between border-b shrink-0"
        style={{
          backgroundColor: 'var(--nova-bar)',
          borderColor: 'var(--nova-border)',
        }}
      >
        <div className="flex items-center gap-2 font-semibold text-base">
          <Sparkles className="w-5 h-5" style={{ color: 'var(--nova-primary)' }} />
          <span>{assistantName}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              onNewConversation();
              onCloseMobile();
            }}
            title="New conversation"
            className="p-2 rounded-full hover:opacity-80 transition-opacity cursor-pointer"
            style={{ color: 'var(--nova-primary)' }}
          >
            <Plus className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            title="Close menu"
            className="p-2 rounded-full lg:hidden cursor-pointer"
            style={{ color: 'var(--nova-muted)' }}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Search + Templates */}
      <div className="p-3 space-y-2 border-b" style={{ borderColor: 'var(--nova-border)' }}>
        <div
          className="flex items-center gap-2 px-3 py-1.5 rounded-full border text-sm"
          style={{
            backgroundColor: 'var(--nova-bg)',
            borderColor: 'var(--nova-border)',
          }}
        >
          <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--nova-muted)' }} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search chats..."
            className="w-full bg-transparent outline-none text-sm"
            style={{ color: 'var(--nova-text)' }}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="cursor-pointer"
              style={{ color: 'var(--nova-muted)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowTemplates((v) => !v)}
          className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer"
          style={{
            backgroundColor: 'var(--nova-surface-alt)',
            color: 'var(--nova-primary)',
          }}
        >
          <span>Start from template</span>
          <span>{showTemplates ? '▲' : '▼'}</span>
        </button>

        {showTemplates && (
          <div className="space-y-1 pt-1">
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  onStartTemplate(tpl);
                  setShowTemplates(false);
                  onCloseMobile();
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg text-sm flex items-center gap-2 hover:opacity-85 transition-opacity cursor-pointer"
                style={{ backgroundColor: 'var(--nova-bg)' }}
              >
                <span>{tpl.emoji}</span>
                <span className="truncate">{tpl.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Conversations */}
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5">
        <div
          className="px-2 py-1 text-xs font-medium uppercase tracking-wider"
          style={{ color: 'var(--nova-muted)' }}
        >
          Conversations
        </div>
        {filteredConversations.length === 0 ? (
          <div className="px-3 py-4 text-xs text-center" style={{ color: 'var(--nova-muted)' }}>
            No matching conversations
          </div>
        ) : (
          filteredConversations.map((conv) => {
            const isSelected = activeView === 'chat' && conv.id === activeConversationId;
            return (
              <div
                key={conv.id}
                className="group flex items-center gap-1 rounded-xl px-2.5 py-2 text-sm transition-colors cursor-pointer"
                style={{
                  backgroundColor: isSelected ? 'var(--nova-primary-container)' : 'transparent',
                  color: isSelected ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                }}
                onClick={() => {
                  onSelectConversation(conv.id);
                  onCloseMobile();
                }}
              >
                <MessageSquare className="w-4 h-4 shrink-0 opacity-70" />
                <span className="flex-1 truncate font-medium">{conv.title}</span>
                <button
                  type="button"
                  title={conv.pinned ? 'Unpin' : 'Pin conversation'}
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePin(conv.id);
                  }}
                  className={`${conv.pinned ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'} p-1 rounded hover:bg-black/10 transition-opacity cursor-pointer`}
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
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteConversation(conv.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-black/10 transition-opacity cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Navigation Sections */}
      <div
        className="p-2 border-t space-y-0.5 shrink-0"
        style={{ borderColor: 'var(--nova-border)' }}
      >
        {navItems.map((item) => {
          const isSelected = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onNavigate(item.id);
                onCloseMobile();
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium transition-colors cursor-pointer"
              style={{
                backgroundColor: isSelected ? 'var(--nova-primary-container)' : 'transparent',
                color: isSelected ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
              }}
            >
              {item.icon}
              <span className="flex-1 text-left truncate">{item.label}</span>
              {item.badge !== undefined && (
                <span
                  className="text-xs px-1.5 py-0.5 rounded-full font-semibold"
                  style={{
                    backgroundColor: 'var(--nova-surface-alt)',
                    color: 'var(--nova-primary)',
                  }}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
        <div className="pt-1.5">
          <PWAInstallButton variant="sidebar" />
        </div>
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
          <div className="relative z-10 h-full">{content}</div>
          <div
            className="flex-1 bg-black/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
        </div>
      )}
    </>
  );
};
