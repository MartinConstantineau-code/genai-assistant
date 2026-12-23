import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ActiveView,
  ChatMessage,
  Conversation,
  ConversationTemplate,
  IndexedDocument,
  MoodEntry,
  NovaSettings,
} from './types';
import {
  BUILTIN_TEMPLATES,
  FOCUS_MODES,
  buildSystemInstruction,
} from './services/novaData';
import {
  formatRagContext,
  indexDocumentText,
  retrieveRelevantChunks,
} from './services/rag';
import {
  computeJournalStreak,
  exportAllBackup,
  getDayKey,
  importAllBackup,
  loadAchievements,
  loadConversations,
  loadCustomTemplates,
  loadDocuments,
  loadJournalDays,
  loadMemories,
  loadMoods,
  loadSettings,
  loadTotalMessages,
  saveAchievements,
  saveConversations,
  saveCustomTemplates,
  saveDocuments,
  saveJournalDays,
  saveMemories,
  saveMoods,
  saveSettings,
  saveTotalMessages,
} from './services/storage';
import { streamChat } from './services/api';
import { getUserId, mergeServerIntoLocal, pullSyncState, pushSyncState } from './services/sync';
import { pollNotifications } from './services/notifications';
import { OnboardingScreen } from './components/OnboardingScreen';
import { LockScreen, getStoredPinHash } from './components/LockScreen';
import { decryptBackup, encryptBackup, isEncryptedBackup } from './services/crypto';
import { Sidebar } from './components/Sidebar';
import { ChatView } from './components/ChatView';
import { DocumentsView } from './components/DocumentsView';
import { MemoriesView } from './components/MemoriesView';
import { WellbeingView } from './components/WellbeingView';
import { AchievementsView, StarredView } from './components/AchievementsView';
import { SettingsView } from './components/SettingsView';
import { OfflineIndicator } from './components/PWAInstallButton';
import { MobileBottomNav } from './components/MobileBottomNav';

function makeId(prefix = 'id'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function createEmptyConversation(overrides?: Partial<Conversation>): Conversation {
  const now = Date.now();
  return {
    id: makeId('conv'),
    title: 'New chat',
    createdAt: now,
    updatedAt: now,
    messages: [],
    ...overrides,
  };
}

/** Strips conversational filler so auto-titles reflect the actual topic. */
export function smartTitle(text: string): string {
  let t = text.trim().replace(/\s+/g, ' ');
  t = t.replace(
    /^(hey|hi|hello|ok|okay|yo)?\s*nova[,!?\s]*/i,
    ''
  );
  t = t.replace(
    /^(please\s+)?(can|could|would|will)\s+you\s+(please\s+)?/i,
    ''
  );
  t = t.replace(/^(tell me|explain|describe|show me)\s+(about\s+)?/i, '');
  t = t.replace(/^(what|what's|whats)\s+(is|are)\s+(the\s+)?/i, '');
  t = t.trim();
  if (!t) t = text.trim();
  if (t.length > 40) t = t.slice(0, 40).trimEnd() + '…';
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' code block ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function App() {
  const handleSendMessageRef = React.useRef<((text: string, image?: string) => void) | null>(null);
  const [settings, setSettings] = useState<NovaSettings>(() => loadSettings());
  const [conversations, setConversations] = useState<Conversation[]>(() => {
    const loaded = loadConversations();
    return loaded.length > 0 ? loaded : [createEmptyConversation()];
  });
  const [activeConvId, setActiveConvId] = useState<string>(() => {
    const loaded = loadConversations();
    return loaded[0]?.id ?? '';
  });
  const [documents, setDocuments] = useState<IndexedDocument[]>(() => loadDocuments());
  const [memories, setMemories] = useState<string[]>(() => loadMemories());
  const [moods, setMoods] = useState<MoodEntry[]>(() => loadMoods());
  const [journalDays, setJournalDays] = useState<string[]>(() => loadJournalDays());
  const [achievements, setAchievements] = useState<string[]>(() => loadAchievements());
  const [customTemplates, setCustomTemplates] = useState<ConversationTemplate[]>(() =>
    loadCustomTemplates()
  );
  const [totalMessages, setTotalMessages] = useState<number>(() => loadTotalMessages());

  const [activeView, setActiveView] = useState<ActiveView>('chat');
  const [locked, setLocked] = useState(() => getStoredPinHash() !== null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Ensure activeConvId always points to an existing conversation
  useEffect(() => {
    if (!conversations.some((c) => c.id === activeConvId)) {
      setActiveConvId(conversations[0]?.id ?? '');
    }
  }, [conversations, activeConvId]);

  // Persist state changes
  useEffect(() => saveSettings(settings), [settings]);
  useEffect(() => saveConversations(conversations), [conversations]);
  useEffect(() => saveDocuments(documents), [documents]);
  useEffect(() => saveMemories(memories), [memories]);
  useEffect(() => saveMoods(moods), [moods]);
  useEffect(() => saveJournalDays(journalDays), [journalDays]);
  useEffect(() => saveAchievements(achievements), [achievements]);
  useEffect(() => saveCustomTemplates(customTemplates), [customTemplates]);
  useEffect(() => saveTotalMessages(totalMessages), [totalMessages]);

  // Cloud sync: pull once on startup, then debounce-push local changes.
  const syncReadyRef = React.useRef(false);
  const firstSyncDone = React.useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const server = await pullSyncState();
      if (cancelled || !server) {
        syncReadyRef.current = true;
        return;
      }
      const local = {
        conversations: loadConversations(),
        memories: loadMemories(),
        moods: loadMoods(),
        documents: loadDocuments(),
        journalDays: loadJournalDays(),
        achievements: loadAchievements(),
        customTemplates: loadCustomTemplates(),
        totalMessages: loadTotalMessages(),
      };
      const merged = mergeServerIntoLocal(local, server);
      setConversations(merged.conversations.length > 0 ? merged.conversations : [createEmptyConversation()]);
      setMemories(merged.memories);
      setMoods(merged.moods);
      setDocuments(merged.documents);
      setJournalDays(merged.journalDays);
      setAchievements(merged.achievements);
      setCustomTemplates(merged.customTemplates);
      setTotalMessages(merged.totalMessages);
      syncReadyRef.current = true;
      firstSyncDone.current = true;
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!syncReadyRef.current) return;
    const handle = window.setTimeout(() => {
      void pushSyncState({
        conversations,
        memories,
        moods,
        documents,
        journalDays,
        achievements,
        customTemplates,
        totalMessages,
      });
    }, 2500);
    return () => window.clearTimeout(handle);
  }, [conversations, memories, moods, documents, journalDays, achievements, customTemplates, totalMessages]);

  // Apply theme and accessibility text scaling
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('theme-dark', settings.darkMode);
    root.classList.toggle('theme-high-contrast', settings.highContrast);
    root.style.fontSize = `${Math.round(settings.textScale * 100)}%`;
  }, [settings.darkMode, settings.highContrast, settings.textScale]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  const unlockAchievement = useCallback(
    (id: string) => {
      setAchievements((prev) => {
        if (prev.includes(id)) return prev;
        return [...prev, id];
      });
    },
    []
  );

  // Poll for due reminders/routine results; surface as browser notifications
  // when permitted, and always as in-app toasts.
  useEffect(() => {
    let stopped = false;
    const check = async () => {
      const items = await pollNotifications();
      if (stopped || items.length === 0) return;
      for (const n of items) {
        showToast(`${n.title}: ${n.body.slice(0, 120)}`);
        if (typeof window !== 'undefined' && 'Notification' in window) {
          if (Notification.permission === 'granted') {
            try {
              new Notification(n.title, { body: n.body, tag: n.id });
            } catch {
              /* some browsers require a service worker — toast already covers it */
            }
          } else if (Notification.permission === 'default') {
            void Notification.requestPermission();
          }
        }
      }
    };
    void check();
    const handle = window.setInterval(() => void check(), 60_000);
    return () => {
      stopped = true;
      window.clearInterval(handle);
    };
  }, [showToast]);

  const speakText = useCallback((text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const cleaned = stripMarkdownForSpeech(text);
    if (!cleaned) return;
    const utterance = new SpeechSynthesisUtterance(cleaned);
    window.speechSynthesis.speak(utterance);
  }, []);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConvId) ?? conversations[0],
    [conversations, activeConvId]
  );

  const activeFocusMode = useMemo(
    () => FOCUS_MODES.find((m) => m.id === settings.focusModeId) ?? FOCUS_MODES[0],
    [settings.focusModeId]
  );

  const allTemplates = useMemo(
    () => [...BUILTIN_TEMPLATES, ...customTemplates],
    [customTemplates]
  );

  const starredCount = useMemo(
    () =>
      conversations.reduce(
        (sum, c) => sum + c.messages.filter((m) => m.starred).length,
        0
      ),
    [conversations]
  );

  const updateSettings = useCallback((patch: Partial<NovaSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (!next.speakReplies && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      return next;
    });
  }, []);

  const handleNewConversation = useCallback(() => {
    const conv = createEmptyConversation();
    setConversations((prev) => [conv, ...prev]);
    setActiveConvId(conv.id);
    setActiveView('chat');
  }, []);

  const handleDeleteConversation = useCallback((id: string) => {
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== id);
      return next.length > 0 ? next : [createEmptyConversation()];
    });
  }, []);

  const handleRenameConversation = useCallback((id: string, title: string) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? { ...c, title, updatedAt: Date.now() } : c))
    );
  }, []);

  const handleStartTemplate = useCallback((template: ConversationTemplate) => {
    const conv = createEmptyConversation({
      title: `${template.emoji} ${template.name}`,
      instructions: template.instructions,
      templateId: template.id,
    });
    setConversations((prev) => [conv, ...prev]);
    setActiveConvId(conv.id);
    setActiveView('chat');
  }, []);

  const handleAddMemory = useCallback(
    (fact: string) => {
      const trimmed = fact.trim();
      if (!trimmed) return;
      setMemories((prev) => {
        if (prev.some((m) => m.toLowerCase() === trimmed.toLowerCase())) return prev;
        if (prev.length >= 50) return prev;
        const next = [...prev, trimmed];
        if (next.length >= 10) unlockAchievement('memory_10');
        return next;
      });
    },
    [unlockAchievement]
  );

  const handleForgetMemoryQuery = useCallback((query: string) => {
    const q = query.trim().toLowerCase();
    if (!q) return;
    setMemories((prev) => prev.filter((m) => !m.toLowerCase().includes(q)));
  }, []);

  const handleLogMood = useCallback(
    (mood: number, note: string) => {
      const entry: MoodEntry = {
        id: makeId('mood'),
        at: Date.now(),
        mood: Math.max(1, Math.min(5, Math.round(mood))),
        note: note.slice(0, 140),
      };
      setMoods((prev) => [...prev, entry]);
      unlockAchievement('mood_first');
      showToast(`Mood logged (${entry.mood}/5)`);
    },
    [unlockAchievement, showToast]
  );

  const handleImportDocument = useCallback(
    (name: string, content: string, sizeBytes?: number) => {
      const indexed = indexDocumentText(name, content, sizeBytes);
      setDocuments((prev) => {
        const withoutDup = prev.filter((d) => d.name !== name);
        return [indexed, ...withoutDup];
      });
      if (indexed.chunks.length > 0) {
        unlockAchievement('doc_first');
      }
    },
    [unlockAchievement]
  );

  const handleDeleteDocument = useCallback((name: string) => {
    setDocuments((prev) => prev.filter((d) => d.name !== name));
  }, []);

  const handleToggleStar = useCallback((conversationId: string, messageId: string) => {
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== conversationId) return c;
        return {
          ...c,
          messages: c.messages.map((m) =>
            m.id === messageId ? { ...m, starred: !m.starred } : m
          ),
        };
      })
    );
  }, []);

  const handleSendMessage = useCallback(
    async (text: string, imageDataUrl?: string) => {
      if (!activeConversation || isSending) return;
      const convId = activeConversation.id;

      const userMsg: ChatMessage = {
        id: makeId('msg'),
        role: 'user',
        text: text || 'Shared a photo',
        createdAt: Date.now(),
        imageDataUrl,
      };

      const isFirstMessage = activeConversation.messages.length === 0;
      const autoTitle =
        isFirstMessage && activeConversation.title === 'New chat'
          ? smartTitle(text || 'Photo chat')
          : activeConversation.title;

      // Update UI immediately with user's message
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                title: autoTitle,
                updatedAt: Date.now(),
                messages: [...c.messages, userMsg],
              }
            : c
        )
      );

      // Achievements & journaling streak checks
      setTotalMessages((prev) => {
        const next = prev + 1;
        if (next >= 1) unlockAchievement('first_chat');
        if (next >= 100) unlockAchievement('chat_100');
        if (next >= 1000) unlockAchievement('chat_1000');
        return next;
      });

      if (imageDataUrl) {
        unlockAchievement('vision_first');
      }

      if (activeConversation.templateId === 'daily_journal') {
        const today = getDayKey();
        setJournalDays((prev) => {
          if (prev.includes(today)) return prev;
          const next = [...prev, today];
          const streak = computeJournalStreak(next);
          if (streak >= 3) unlockAchievement('streak_3');
          if (streak >= 7) unlockAchievement('streak_7');
          if (streak >= 30) unlockAchievement('streak_30');
          return next;
        });
      }

      // Retrieve relevant document chunks locally for RAG citations
      const ragHits = text ? retrieveRelevantChunks(text, documents, 3) : [];
      const ragContext = formatRagContext(ragHits);
      const docSources = Array.from(new Set(ragHits.map((h) => h.document)));

      const systemInstruction = buildSystemInstruction({
        assistantName: settings.assistantName,
        tone: settings.tone,
        focusModeId: settings.focusModeId,
        memories,
        conversationInstructions: activeConversation.instructions,
      });

      setIsSending(true);

      // Shell assistant message that streaming tokens append into.
      const assistantMsgId = makeId('msg');
      let streamedText = '';
      let streamFinished = false;
      let streamErrored = false;

      const appendAssistantShell = () => {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  updatedAt: Date.now(),
                  messages: [
                    ...c.messages,
                    {
                      id: assistantMsgId,
                      role: 'assistant' as const,
                      text: '',
                      createdAt: Date.now(),
                      sources: docSources.length > 0 ? docSources : undefined,
                    },
                  ],
                }
              : c
          )
        );
      };

      const patchAssistant = (patch: Partial<ChatMessage>) => {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === assistantMsgId ? { ...m, ...patch } : m
                  ),
                }
              : c
          )
        );
      };

      appendAssistantShell();

      await streamChat(
        {
          message: text,
          imageDataUrl,
          history: activeConversation.messages.map((m) => ({
            role: m.role,
            text: m.text,
            imageDataUrl: m.imageDataUrl,
          })),
          systemInstruction,
          ragContext,
          webSearch: settings.webSearch,
          disabledTools: activeFocusMode.disabledTools,
          clientTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        {
          onToken: (token) => {
            streamedText += token;
            const snapshot = streamedText;
            patchAssistant({ text: snapshot });
          },
          onDone: ({ actions, toolsUsed, webSources }) => {
            streamFinished = true;
            let generatedImage: string | undefined;
            for (const action of actions ?? []) {
              if (action.type === 'open_url' && action.url) {
                window.open(action.url, '_self');
                showToast(action.label ?? 'Opening…');
              } else if (action.type === 'generated_image' && action.dataUrl) {
                generatedImage = action.dataUrl;
                unlockAchievement('image_first');
              } else if (action.type === 'remember' && action.fact) {
                handleAddMemory(action.fact);
                showToast(`Remembered: "${action.fact}"`);
              } else if (action.type === 'forget' && action.query) {
                handleForgetMemoryQuery(action.query);
                showToast(`Forgot memories matching "${action.query}"`);
              } else if (action.type === 'log_mood' && typeof action.mood === 'number') {
                handleLogMood(action.mood, action.note ?? '');
              }
            }
            patchAssistant({
              webSources: webSources.length > 0 ? webSources : undefined,
              toolsUsed: toolsUsed.length > 0 ? toolsUsed : undefined,
              ...(generatedImage ? { imageDataUrl: generatedImage } : {}),
            });
            if (!streamedText.trim()) {
              patchAssistant({ text: 'Done.' });
              streamedText = 'Done.';
            }
            if (settings.speakReplies) {
              speakText(streamedText);
            }
          },
          onError: (error) => {
            streamErrored = true;
            patchAssistant({ text: error, error: true });
          },
        }
      );

      if (!streamFinished && !streamErrored && !streamedText) {
        patchAssistant({ text: 'No response from Nova.', error: true });
      }
      setIsSending(false);
    },
    [
      activeConversation,
      isSending,
      documents,
      settings,
      memories,
      activeFocusMode.disabledTools,
      unlockAchievement,
      handleAddMemory,
      handleForgetMemoryQuery,
      handleLogMood,
      showToast,
      speakText,
    ]
  );

  handleSendMessageRef.current = (text: string, image?: string) => {
    void handleSendMessage(text, image);
  };


  const handleForkConversation = useCallback(
    (messageId: string) => {
      if (!activeConversation) return;
      const idx = activeConversation.messages.findIndex((m) => m.id === messageId);
      if (idx < 0) return;
      const fork = createEmptyConversation({
        title: `Fork: ${activeConversation.title}`.slice(0, 48),
        instructions: activeConversation.instructions,
        messages: activeConversation.messages.slice(0, idx + 1),
      });
      setConversations((prev) => [fork, ...prev]);
      setActiveConvId(fork.id);
      showToast('Conversation forked');
    },
    [activeConversation, showToast]
  );

  const handleTogglePin = useCallback((id: string) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? { ...c, pinned: !c.pinned } : c))
    );
  }, []);

  const handleSetInstructions = useCallback((id: string, instructions: string) => {
    setConversations((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, instructions: instructions.trim() || undefined } : c
      )
    );
  }, []);

  const handleExportMarkdown = useCallback(() => {
    if (!activeConversation) return;
    const lines: string[] = [
      `# ${activeConversation.title}`,
      '',
      `_Exported from Nova on ${new Date().toLocaleString()}_`,
      '',
    ];
    for (const m of activeConversation.messages) {
      const who = m.role === 'user' ? 'You' : settings.assistantName || 'Nova';
      lines.push(`**${who}** — ${new Date(m.createdAt).toLocaleString()}`);
      lines.push('');
      lines.push(m.text || (m.imageDataUrl ? '[image]' : ''));
      lines.push('');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeConversation.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }, [activeConversation, settings.assistantName]);

  const handleRegenerate = useCallback(() => {
    if (!activeConversation || isSending) return;
    const msgs = activeConversation.messages;
    const lastAssistantIdx = [...msgs].reverse().findIndex((m) => m.role === 'assistant' && !m.error);
    if (lastAssistantIdx < 0) return;
    const assistantPos = msgs.length - 1 - lastAssistantIdx;
    // find the user message that prompted it
    let userPos = assistantPos - 1;
    while (userPos >= 0 && msgs[userPos].role !== 'user') userPos--;
    if (userPos < 0) return;
    const prompt = msgs[userPos].text;
    const image = msgs[userPos].imageDataUrl;
    // drop the assistant reply AND the user prompt (resend re-adds it)
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversation.id
          ? { ...c, messages: c.messages.filter((_, i) => i !== assistantPos && i !== userPos) }
          : c
      )
    );
    // defer so state settles — handleSendMessage reads activeConversation
    window.setTimeout(() => {
      void handleSendMessageRef.current?.(prompt, image);
    }, 50);
  }, [activeConversation, isSending]);

  const handleExportBackup = useCallback(async (passphrase?: string) => {
    const json = exportAllBackup();
    const payload = passphrase && passphrase.trim()
      ? await encryptBackup(json, passphrase.trim())
      : json;
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nova-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const handleImportBackup = useCallback(async (jsonText: string) => {
    let text = jsonText;
    if (isEncryptedBackup(jsonText)) {
      const passphrase = window.prompt('This backup is encrypted — enter its passphrase:');
      if (!passphrase) return false;
      const plain = await decryptBackup(jsonText, passphrase);
      if (!plain) return false;
      text = plain;
    }
    const ok = importAllBackup(text);
    if (ok) {
      setSettings(loadSettings());
      const convs = loadConversations();
      setConversations(convs.length > 0 ? convs : [createEmptyConversation()]);
      setDocuments(loadDocuments());
      setMemories(loadMemories());
      setMoods(loadMoods());
      setJournalDays(loadJournalDays());
      setAchievements(loadAchievements());
      setCustomTemplates(loadCustomTemplates());
      setTotalMessages(loadTotalMessages());
    }
    return ok;
  }, []);

  if (locked) {
    return <LockScreen onUnlock={() => setLocked(false)} />;
  }

  if (!settings.onboardingDone) {
    return (
      <OnboardingScreen
        onDone={() => updateSettings({ onboardingDone: true })}
      />
    );
  }

  return (
    <div
      className="h-[100dvh] w-screen overflow-hidden flex"
      style={{ backgroundColor: 'var(--nova-bg)', color: 'var(--nova-text)' }}
    >
      <Sidebar
        assistantName={settings.assistantName || 'Nova'}
        conversations={conversations}
        activeConversationId={activeConversation?.id ?? ''}
        activeView={activeView}
        templates={allTemplates}
        documentsCount={documents.length}
        memoriesCount={memories.length}
        starredCount={starredCount}
        isOpenMobile={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSelectConversation={(id) => {
          setActiveConvId(id);
          setActiveView('chat');
        }}
        onNewConversation={handleNewConversation}
        onDeleteConversation={handleDeleteConversation}
        onTogglePin={handleTogglePin}
        onStartTemplate={handleStartTemplate}
        onNavigate={(view) => setActiveView(view)}
      />

      <main className="flex-1 flex flex-col h-full min-w-0 relative">
        {activeView === 'chat' && activeConversation && (
          <ChatView
            conversation={activeConversation}
            settings={settings}
            focusMode={activeFocusMode}
            isSending={isSending}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onToggleSpeak={() => updateSettings({ speakReplies: !settings.speakReplies })}
            onToggleWebSearch={() => updateSettings({ webSearch: !settings.webSearch })}
            onOpenSettings={() => setActiveView('settings')}
            onNewConversation={handleNewConversation}
            onRenameConversation={handleRenameConversation}
            onSendMessage={handleSendMessage}
            onToggleStar={(msgId) => handleToggleStar(activeConversation.id, msgId)}
            onForkMessage={handleForkConversation}
            onRegenerate={handleRegenerate}
            onExportMarkdown={handleExportMarkdown}
            onSetInstructions={(instructions) =>
              handleSetInstructions(activeConversation.id, instructions)
            }
            onSpeakText={speakText}
            onVoiceUsed={() => unlockAchievement('voice_first')}
          />
        )}

        {activeView === 'documents' && (
          <DocumentsView
            documents={documents}
            onBack={() => setActiveView('chat')}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onImportDocument={handleImportDocument}
            onDeleteDocument={handleDeleteDocument}
          />
        )}

        {activeView === 'memories' && (
          <MemoriesView
            assistantName={settings.assistantName || 'Nova'}
            memories={memories}
            onBack={() => setActiveView('chat')}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onAddMemory={handleAddMemory}
            onRemoveMemory={(idx) =>
              setMemories((prev) => prev.filter((_, i) => i !== idx))
            }
            onClearAll={() => setMemories([])}
          />
        )}

        {activeView === 'wellbeing' && (
          <WellbeingView
            moods={moods}
            journalDays={journalDays}
            onBack={() => setActiveView('chat')}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onLogMood={handleLogMood}
            onStartJournal={() => handleStartTemplate(BUILTIN_TEMPLATES[0])}
          />
        )}

        {activeView === 'achievements' && (
          <AchievementsView
            unlockedIds={achievements}
            onBack={() => setActiveView('chat')}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
          />
        )}

        {activeView === 'starred' && (
          <StarredView
            conversations={conversations}
            onBack={() => setActiveView('chat')}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onOpenConversation={(id) => {
              setActiveConvId(id);
              setActiveView('chat');
            }}
            onUnstar={handleToggleStar}
          />
        )}

        {activeView === 'settings' && (
          <SettingsView
            conversations={conversations}
            settings={settings}
            customTemplates={customTemplates}
            stats={{
              conversations: conversations.length,
              messages: totalMessages,
              documents: documents.length,
              memories: memories.length,
            }}
            onBack={() => setActiveView('chat')}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onUpdateSettings={updateSettings}
            onAddCustomTemplate={(tpl) =>
              setCustomTemplates((prev) => [...prev, tpl])
            }
            onDeleteCustomTemplate={(id) =>
              setCustomTemplates((prev) => prev.filter((t) => t.id !== id))
            }
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
          />
        )}

        {toast && (
          <div
            className="fixed bottom-20 right-5 z-50 px-4 py-2.5 rounded-xl shadow-lg text-sm font-medium text-white"
            style={{ backgroundColor: 'var(--nova-primary)' }}
          >
            {toast}
          </div>
        )}
        <OfflineIndicator />
        <MobileBottomNav activeView={activeView} onNavigate={setActiveView} />
      </main>
    </div>
  );
}

export default App;
