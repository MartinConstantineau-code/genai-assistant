import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Brain,
  BrainCircuit,
  Cpu,
  FileText,
  Headphones,
  HeartPulse,
  Image as ImageIcon,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Sparkles,
  Star,
  X,
  Zap,
} from 'lucide-react';
import type {
  ActiveView,
  Conversation,
  ConversationTemplate,
  IndexedDocument,
  ThinkingMode,
} from '../types';

interface CommandPaletteProps {
  isOpen: boolean;
  assistantName: string;
  thinkingMode: ThinkingMode;
  preferLocalAi: boolean;
  conversations: Conversation[];
  documents: IndexedDocument[];
  memories: string[];
  templates: ConversationTemplate[];
  onClose: () => void;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onOpenDocument: (docName: string) => void;
  onNavigate: (view: ActiveView) => void;
  onOpenVoiceMode: () => void;
  onChangeThinkingMode: (mode: ThinkingMode) => void;
  onToggleLocalAi: () => void;
  onStartTemplate: (tpl: ConversationTemplate) => void;
}

interface PaletteItem {
  id: string;
  section: 'Actions' | 'Conversations' | 'Documents' | 'Memories' | 'Templates';
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  run: () => void;
}

function makeSnippet(text: string, query: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!query) return clean.slice(0, 90);
  const idx = clean.toLowerCase().indexOf(query.toLowerCase());
  if (idx < 0) return clean.slice(0, 90);
  const start = Math.max(0, idx - 28);
  const end = Math.min(clean.length, idx + query.length + 62);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  assistantName,
  thinkingMode,
  preferLocalAi,
  conversations,
  documents,
  memories,
  templates,
  onClose,
  onSelectConversation,
  onNewConversation,
  onOpenDocument,
  onNavigate,
  onOpenVoiceMode,
  onChangeThinkingMode,
  onToggleLocalAi,
  onStartTemplate,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [isOpen]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const results: PaletteItem[] = [];

    const actions: Array<{
      id: string;
      title: string;
      subtitle: string;
      keywords: string;
      icon: React.ReactNode;
      run: () => void;
    }> = [
      {
        id: 'act-new',
        title: 'New chat',
        subtitle: 'Start a fresh conversation',
        keywords: 'new chat conversation create',
        icon: <Plus className="w-4 h-4" />,
        run: onNewConversation,
      },
      {
        id: 'act-voice',
        title: 'Open Live Voice mode',
        subtitle: 'Two-way streaming voice conversation',
        keywords: 'voice live call speak talk audio headphones',
        icon: <Headphones className="w-4 h-4" />,
        run: onOpenVoiceMode,
      },
      {
        id: 'act-local-ai',
        title: preferLocalAi ? 'Switch to Cloud Gemini AI' : 'Switch to On-device / Local AI',
        subtitle: preferLocalAi
          ? 'Use cloud Gemini Fast or Deep Thinking'
          : 'Run privately on your device via WebGPU, Chrome AI, or Ollama',
        keywords: 'local offline on-device webgpu ollama llama gemma private ai',
        icon: <Cpu className="w-4 h-4" />,
        run: onToggleLocalAi,
      },
      {
        id: 'act-thinking',
        title:
          thinkingMode === 'deep'
            ? 'Switch to Fast mode'
            : 'Switch to Deep Thinking mode',
        subtitle:
          thinkingMode === 'deep'
            ? 'Lower latency responses'
            : 'Deeper multi-step reasoning',
        keywords: 'model fast deep thinking mode reasoning toggle',
        icon:
          thinkingMode === 'deep' ? (
            <Zap className="w-4 h-4" />
          ) : (
            <BrainCircuit className="w-4 h-4" />
          ),
        run: () => onChangeThinkingMode(thinkingMode === 'deep' ? 'fast' : 'deep'),
      },
      {
        id: 'nav-docs',
        title: 'Documents',
        subtitle: `${documents.length} imported document${documents.length === 1 ? '' : 's'}`,
        keywords: 'documents files pdf docx epub reader knowledge rag',
        icon: <FileText className="w-4 h-4" />,
        run: () => onNavigate('documents'),
      },
      {
        id: 'nav-reminders',
        title: 'Reminders & Inbox',
        subtitle: 'Reminders, routines, and morning briefing',
        keywords: 'reminders tasks routines inbox briefing schedule',
        icon: <Bell className="w-4 h-4" />,
        run: () => onNavigate('automation'),
      },
      {
        id: 'nav-memory',
        title: `${assistantName}'s memory`,
        subtitle: `${memories.length} remembered fact${memories.length === 1 ? '' : 's'}`,
        keywords: 'memory memories facts remember forget',
        icon: <Brain className="w-4 h-4" />,
        run: () => onNavigate('memories'),
      },
      {
        id: 'nav-media',
        title: 'Media Gallery',
        subtitle: 'Photos and generated images',
        keywords: 'media gallery photos images',
        icon: <ImageIcon className="w-4 h-4" />,
        run: () => onNavigate('media'),
      },
      {
        id: 'nav-wellbeing',
        title: 'Wellbeing',
        subtitle: 'Mood log and journaling streak',
        keywords: 'wellbeing mood journal health',
        icon: <HeartPulse className="w-4 h-4" />,
        run: () => onNavigate('wellbeing'),
      },
      {
        id: 'nav-starred',
        title: 'Starred messages',
        subtitle: 'Bookmarked answers',
        keywords: 'starred bookmarks favorites',
        icon: <Star className="w-4 h-4" />,
        run: () => onNavigate('starred'),
      },
      {
        id: 'nav-settings',
        title: 'Settings',
        subtitle: 'Voice picker, theme, sync, and backups',
        keywords: 'settings preferences voice theme sync backup pin',
        icon: <Settings className="w-4 h-4" />,
        run: () => onNavigate('settings'),
      },
    ];

    for (const act of actions) {
      if (
        !q ||
        act.title.toLowerCase().includes(q) ||
        act.subtitle.toLowerCase().includes(q) ||
        act.keywords.includes(q)
      ) {
        results.push({
          id: act.id,
          section: 'Actions',
          title: act.title,
          subtitle: act.subtitle,
          icon: act.icon,
          run: act.run,
        });
      }
    }

    // Conversations & messages (local-first full-text search)
    const convMatches: PaletteItem[] = [];
    for (const conv of conversations) {
      const titleHit = !q || conv.title.toLowerCase().includes(q);
      const msgHit = q
        ? conv.messages.find((m) => m.text.toLowerCase().includes(q))
        : conv.messages[conv.messages.length - 1];
      if (titleHit || msgHit) {
        convMatches.push({
          id: `conv-${conv.id}`,
          section: 'Conversations',
          title: conv.title,
          subtitle: msgHit
            ? makeSnippet(msgHit.text, q)
            : `${conv.messages.length} message${conv.messages.length === 1 ? '' : 's'}`,
          icon: <MessageSquare className="w-4 h-4" />,
          run: () => onSelectConversation(conv.id),
        });
      }
    }
    results.push(...convMatches.slice(0, q ? 8 : 4));

    // Documents & chunks (local-first search)
    const docMatches: PaletteItem[] = [];
    for (const doc of documents) {
      const nameHit = !q || doc.name.toLowerCase().includes(q);
      const chunkHit = q
        ? doc.chunks.find((c) => c.content.toLowerCase().includes(q))
        : doc.chunks[0];
      if (nameHit || chunkHit) {
        docMatches.push({
          id: `doc-${doc.name}`,
          section: 'Documents',
          title: doc.name,
          subtitle: chunkHit
            ? makeSnippet(chunkHit.content, q)
            : `${doc.chunks.length} chunks`,
          icon: <FileText className="w-4 h-4" />,
          run: () => onOpenDocument(doc.name),
        });
      }
    }
    results.push(...docMatches.slice(0, q ? 6 : 3));

    // Memories
    if (q) {
      const memMatches = memories
        .filter((m) => m.toLowerCase().includes(q))
        .slice(0, 5)
        .map((fact, idx) => ({
          id: `mem-${idx}`,
          section: 'Memories' as const,
          title: fact,
          subtitle: `Saved in ${assistantName}'s memory`,
          icon: <Brain className="w-4 h-4" />,
          run: () => onNavigate('memories'),
        }));
      results.push(...memMatches);
    }

    // Templates
    const tplMatches = templates
      .filter((t) => !q || t.name.toLowerCase().includes(q) || t.instructions.toLowerCase().includes(q))
      .slice(0, q ? 5 : 2)
      .map((tpl) => ({
        id: `tpl-${tpl.id}`,
        section: 'Templates' as const,
        title: `${tpl.emoji} ${tpl.name}`,
        subtitle: tpl.instructions.slice(0, 80),
        icon: <Sparkles className="w-4 h-4" />,
        run: () => onStartTemplate(tpl),
      }));
    results.push(...tplMatches);

    return results;
  }, [
    query,
    assistantName,
    thinkingMode,
    conversations,
    documents,
    memories,
    templates,
    onNewConversation,
    onOpenVoiceMode,
    onChangeThinkingMode,
    onNavigate,
    onSelectConversation,
    onOpenDocument,
    onStartTemplate,
  ]);

  useEffect(() => {
    setSelectedIndex((prev) => (prev >= items.length ? 0 : prev));
  }, [items.length]);

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => (items.length === 0 ? 0 : (i + 1) % items.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) =>
        items.length === 0 ? 0 : (i - 1 + items.length) % items.length
      );
    } else if (e.key === 'Enter' && items[selectedIndex]) {
      e.preventDefault();
      const target = items[selectedIndex];
      onClose();
      target.run();
    }
  };

  let lastSection: string | null = null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4 bg-black/45 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        className="w-full max-w-xl rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[72vh]"
        style={{
          backgroundColor: 'var(--nova-surface)',
          borderColor: 'var(--nova-border)',
          color: 'var(--nova-text)',
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div
          className="flex items-center gap-2.5 px-4 py-3 border-b"
          style={{ borderColor: 'var(--nova-border)' }}
        >
          <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--nova-primary)' }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Search chats, documents, memories, or jump to an action…"
            className="flex-1 bg-transparent outline-none text-sm"
            style={{ color: 'var(--nova-text)' }}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="p-1 rounded-full cursor-pointer"
              style={{ color: 'var(--nova-muted)' }}
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <kbd
            className="hidden sm:inline-block text-[11px] px-1.5 py-0.5 rounded border font-mono"
            style={{ borderColor: 'var(--nova-border)', color: 'var(--nova-muted)' }}
          >
            Esc
          </kbd>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {items.length === 0 ? (
            <div className="py-10 text-center text-sm" style={{ color: 'var(--nova-muted)' }}>
              No local matches for &ldquo;{query}&rdquo;
            </div>
          ) : (
            items.map((item, idx) => {
              const showHeader = item.section !== lastSection;
              lastSection = item.section;
              const active = idx === selectedIndex;

              return (
                <React.Fragment key={item.id}>
                  {showHeader && (
                    <div
                      className="px-3 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.07em]"
                      style={{ color: 'var(--nova-muted)' }}
                    >
                      {item.section}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => {
                      onClose();
                      item.run();
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl flex items-center gap-3 transition-colors cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--nova-primary-container)' : 'transparent',
                      color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                    }}
                  >
                    <span
                      className="shrink-0"
                      style={{
                        color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-muted)',
                      }}
                    >
                      {item.icon}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{item.title}</div>
                      {item.subtitle && (
                        <div
                          className="text-xs truncate opacity-75"
                          style={{
                            color: active
                              ? 'var(--nova-on-primary-container)'
                              : 'var(--nova-muted)',
                          }}
                        >
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <div
          className="px-4 py-2 border-t flex items-center justify-between text-[11px]"
          style={{
            borderColor: 'var(--nova-border)',
            color: 'var(--nova-muted)',
            backgroundColor: 'var(--nova-bg)',
          }}
        >
          <span>Instant local search — works offline</span>
          <span className="hidden sm:inline">↑↓ navigate · Enter select · Esc close</span>
        </div>
      </div>
    </div>
  );
};
