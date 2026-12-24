import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ActiveView,
  ChatMessage,
  Conversation,
  ConversationTemplate,
  DocumentAnnotation,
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
  indexDocumentTextAsync,
  retrieveRelevantChunksAsync,
} from './services/rag';
import {
  clearDeletedDocument,
  clearDeletedMemory,
  computeJournalStreak,
  exportAllBackup,
  getDayKey,
  importAllBackup,
  loadAchievements,
  loadConversations,
  loadConversationsFromIdb,
  loadCustomTemplates,
  loadDocuments,
  loadDocumentsFromIdb,
  loadJournalDays,
  loadMemories,
  loadMoods,
  loadSettings,
  loadTotalMessages,
  recordDeletedConversation,
  recordDeletedDocument,
  recordDeletedMemory,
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
import { fetchAgentOverview, loadCachedOverview } from './services/agent';
import { mergeServerIntoLocal, pullSyncState, pushSyncState, type SyncSnapshot } from './services/sync';
import { pollNotifications } from './services/notifications';
import { OnboardingScreen } from './components/OnboardingScreen';
import { LockScreen, getStoredPinHash } from './components/LockScreen';
import { decryptBackup, encryptBackup, isEncryptedBackup } from './services/crypto';
import { Sidebar } from './components/Sidebar';
import { ChatView } from './components/ChatView';
import { AutomationView } from './components/AutomationView';
import { MediaGalleryView } from './components/MediaGalleryView';
import { VoiceModeOverlay } from './components/VoiceModeOverlay';
import { DocumentsView } from './components/DocumentsView';
import { MemoriesView } from './components/MemoriesView';
import { WellbeingView } from './components/WellbeingView';
import { AchievementsView, StarredView } from './components/AchievementsView';
import { SettingsView } from './components/SettingsView';
import { OfflineIndicator } from './components/PWAInstallButton';
import { CommandPalette } from './components/CommandPalette';
import { speakWithFallback, stopAllSpeech } from './services/voice';
import { deletePdfBlob } from './services/idb';
import { exportConversationAsPdf } from './services/pdfExport';
import { streamLocalChat } from './services/localAi';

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
  const [voiceModeOpen, setVoiceModeOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [initialReaderDoc, setInitialReaderDoc] = useState<string | null>(null);
  const [pendingRemindersCount, setPendingRemindersCount] = useState(0);
  const [cloudAutomationActivated, setCloudAutomationActivated] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [localModelStatus, setLocalModelStatus] = useState<{
    label: string;
    progress: number | null;
  } | null>(null);
  const abortControllerRef = React.useRef<AbortController | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const mediaCount = useMemo(
    () =>
      conversations.reduce(
        (sum, c) => sum + c.messages.filter((m) => Boolean(m.imageDataUrl)).length,
        0
      ),
    [conversations]
  );

  // Load pending reminders only when the cloud-backed Automation surface is opened.
  useEffect(() => {
    if (activeView !== 'automation') return;
    void fetchAgentOverview()
      .then((ov) => setPendingRemindersCount(ov.reminders.filter((r) => !r.done).length))
      .catch(() => {
        /* offline */
      });
  }, [activeView]);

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

  // Hydrate full-fidelity IndexedDB data (images + semantic embeddings) first.
  // Cloud sync is opt-in: when enabled, pull server state and merge without
  // resurrecting tombstoned deletions.
  const syncReadyRef = React.useRef(false);
  const firstSyncDone = React.useRef(false);
  const [syncReadyVersion, setSyncReadyVersion] = useState(0);

  const applySyncSnapshot = useCallback((merged: SyncSnapshot) => {
    setConversations(merged.conversations.length > 0 ? merged.conversations : [createEmptyConversation()]);
    setMemories(merged.memories);
    setMoods(merged.moods);
    setDocuments(merged.documents);
    setJournalDays(merged.journalDays);
    setAchievements(merged.achievements);
    setCustomTemplates(merged.customTemplates);
    setTotalMessages(merged.totalMessages);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [idbConvs, idbDocs] = await Promise.all([
        loadConversationsFromIdb(),
        loadDocumentsFromIdb(),
      ]);
      if (cancelled) return;

      const baseConvs =
        idbConvs && idbConvs.length > 0 ? idbConvs : loadConversations();
      const baseDocs =
        idbDocs && idbDocs.length > 0 ? idbDocs : loadDocuments();

      if (idbConvs && idbConvs.length > 0) {
        setConversations(idbConvs);
      }
      if (idbDocs && idbDocs.length > 0) {
        setDocuments(idbDocs);
      }

      if (!settings.cloudSyncEnabled) {
        syncReadyRef.current = true;
        setSyncReadyVersion((version) => version + 1);
        return;
      }

      const server = await pullSyncState();
      if (cancelled || !server) {
        syncReadyRef.current = true;
        if (!cancelled) setSyncReadyVersion((version) => version + 1);
        return;
      }
      const local = {
        conversations: baseConvs,
        memories: loadMemories(),
        moods: loadMoods(),
        documents: baseDocs,
        journalDays: loadJournalDays(),
        achievements: loadAchievements(),
        customTemplates: loadCustomTemplates(),
        totalMessages: loadTotalMessages(),
      };
      const merged = mergeServerIntoLocal(local, server);
      applySyncSnapshot(merged);
      syncReadyRef.current = true;
      firstSyncDone.current = true;
      setSyncReadyVersion((version) => version + 1);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applySyncSnapshot]);

  // If sync is switched on after startup, pull and merge the paired namespace
  // before allowing the normal debounced push loop to continue.
  useEffect(() => {
    if (!settings.cloudSyncEnabled || firstSyncDone.current || !syncReadyRef.current) return;
    let cancelled = false;
    syncReadyRef.current = false;
    void (async () => {
      const server = await pullSyncState();
      if (cancelled) return;
      if (server) {
        const merged = mergeServerIntoLocal(
          {
            conversations,
            memories,
            moods,
            documents,
            journalDays,
            achievements,
            customTemplates,
            totalMessages,
          },
          server
        );
        applySyncSnapshot(merged);
        firstSyncDone.current = true;
      }
      syncReadyRef.current = true;
      setSyncReadyVersion((version) => version + 1);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.cloudSyncEnabled, applySyncSnapshot]);

  useEffect(() => {
    if (!settings.cloudSyncEnabled || !syncReadyRef.current) return;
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
  }, [settings.cloudSyncEnabled, syncReadyVersion, conversations, memories, moods, documents, journalDays, achievements, customTemplates, totalMessages]);

  // Apply theme, accent tint, chat bubble style, and accessibility text scaling
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('theme-dark', settings.darkMode);
    root.classList.toggle('theme-high-contrast', settings.highContrast);
    root.dataset.accent = settings.accentTint ?? 'teal';
    root.dataset.bubbleStyle = settings.bubbleTintStyle ?? 'soft';
    root.dataset.font = settings.fontFamily ?? 'system';
    const clampedRadius = Math.max(4, Math.min(28, Number(settings.chatBubbleRadius ?? 18)));
    root.style.setProperty('--nova-bubble-radius', `${clampedRadius}px`);
    root.style.fontSize = `${Math.round(settings.textScale * 100)}%`;
  }, [
    settings.darkMode,
    settings.highContrast,
    settings.textScale,
    settings.fontFamily,
    settings.accentTint,
    settings.bubbleTintStyle,
    settings.chatBubbleRadius,
  ]);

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

  // Poll cloud-backed reminders/routines only after the user uses automation
  // (or already has active server-side items cached). Fresh local-first installs
  // do not contact the server in the background.
  useEffect(() => {
    let stopped = false;
    let handle: number | undefined;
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
    void (async () => {
      const cached = await loadCachedOverview();
      const hasActiveCloudAutomation = Boolean(
        activeView === 'automation' ||
          cloudAutomationActivated ||
          cached?.reminders.some((r) => !r.done && !r.fired) ||
          cached?.routines.some((r) => r.enabled)
      );
      if (stopped || !hasActiveCloudAutomation) return;
      void check();
      handle = window.setInterval(() => void check(), 60_000);
    })();
    return () => {
      stopped = true;
      if (handle !== undefined) window.clearInterval(handle);
    };
  }, [activeView, cloudAutomationActivated, showToast]);

  // Global Ctrl+K / Cmd+K shortcut for instant local Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const speakText = useCallback(
    (text: string) => {
      void speakWithFallback(text, {
        voiceEngine: settings.voiceEngine ?? 'auto',
        voiceName: settings.voiceName ?? 'Zephyr',
      });
    },
    [settings.voiceEngine, settings.voiceName]
  );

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
      if (!next.speakReplies) {
        stopAllSpeech();
      }
      return next;
    });
  }, []);

  const handleNewConversation = useCallback(() => {
    const existingEmpty = conversations.find(
      (c) => c.messages.length === 0 && !c.instructions && c.title === 'New chat'
    );
    if (existingEmpty) {
      setActiveConvId(existingEmpty.id);
      setActiveView('chat');
      return;
    }
    const conv = createEmptyConversation();
    setConversations((prev) => [conv, ...prev]);
    setActiveConvId(conv.id);
    setActiveView('chat');
  }, [conversations]);

  const handleDeleteConversation = useCallback((id: string) => {
    recordDeletedConversation(id);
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
      clearDeletedMemory(trimmed);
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
    setMemories((prev) => {
      for (const m of prev) {
        if (m.toLowerCase().includes(q)) recordDeletedMemory(m);
      }
      return prev.filter((m) => !m.toLowerCase().includes(q));
    });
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
    async (
      name: string,
      content: string,
      sizeBytes?: number,
      options?: { hasPdfBlob?: boolean }
    ) => {
      clearDeletedDocument(name);
      const indexed = await indexDocumentTextAsync(name, content, sizeBytes, {
        preferLocalAi: settings.preferLocalAi,
        localAiProvider: settings.localAiProvider,
        localServerUrl: settings.localServerUrl,
        localEmbedModel: settings.localEmbedModel,
      });
      setDocuments((prev) => {
        const existing = prev.find((d) => d.name === name);
        const withoutDup = prev.filter((d) => d.name !== name);
        const merged: IndexedDocument = {
          ...indexed,
          hasPdfBlob: options?.hasPdfBlob ?? existing?.hasPdfBlob,
          annotations: existing?.annotations,
        };
        return [merged, ...withoutDup];
      });
      if (indexed.chunks.length > 0) {
        unlockAchievement('doc_first');
      }
    },
    [
      unlockAchievement,
      settings.preferLocalAi,
      settings.localAiProvider,
      settings.localServerUrl,
      settings.localEmbedModel,
    ]
  );

  const handleUpdateDocumentAnnotations = useCallback(
    (docName: string, annotations: DocumentAnnotation[]) => {
      setDocuments((prev) =>
        prev.map((d) =>
          d.name === docName
            ? { ...d, annotations: annotations.length > 0 ? annotations : undefined }
            : d
        )
      );
    },
    []
  );

  const handleDeleteDocument = useCallback((name: string) => {
    recordDeletedDocument(name);
    void deletePdfBlob(name);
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

      // Retrieve relevant document chunks (hybrid semantic + TF-IDF) for RAG citations
      const ragHits = text
        ? await retrieveRelevantChunksAsync(text, documents, 3, {
            preferLocalAi: settings.preferLocalAi,
            localAiProvider: settings.localAiProvider,
            localServerUrl: settings.localServerUrl,
            localEmbedModel: settings.localEmbedModel,
          })
        : [];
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
      setActiveTool(null);
      setLocalModelStatus(null);
      const controller = new AbortController();
      abortControllerRef.current = controller;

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

      const runLocalGeneration = async (reasonToast?: string): Promise<string | null> => {
        if (reasonToast) showToast(reasonToast);
        let localError: string | null = null;
        streamedText = '';
        streamFinished = false;
        streamErrored = false;
        patchAssistant({ text: '', error: false });
        await streamLocalChat(
          {
            provider: settings.localAiProvider ?? 'webgpu',
            webGpuModel: settings.webGpuModel || 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
            localServerUrl: settings.localServerUrl || 'http://localhost:11434',
            localServerModel: settings.localServerModel || 'llama3.2',
          },
          {
            message: imageDataUrl
              ? `${text || 'User attached an image.'}\n\n[Note: local text-only model active; image pixels are not visible in local mode.]`
              : text,
            history: activeConversation.messages.map((m) => ({
              role: m.role,
              text: m.text,
            })),
            systemInstruction,
            ragContext,
          },
          {
            onProgress: (p) => {
              setLocalModelStatus({
                label: p.text,
                progress: typeof p.progress === 'number' && p.progress > 0 ? p.progress : null,
              });
            },
            onToken: (token) => {
              setLocalModelStatus(null);
              const next = streamedText ? streamedText + token : token.replace(/^\s+/, '');
              if (!next) return;
              streamedText = next;
              patchAssistant({ text: streamedText, error: false });
            },
            onDone: () => {
              setLocalModelStatus(null);
              streamFinished = true;
              if (!streamedText.trim()) {
                patchAssistant({ text: 'Done.', error: false });
                streamedText = 'Done.';
              }
              if (settings.speakReplies) {
                speakText(streamedText);
              }
            },
            onError: (error) => {
              setLocalModelStatus(null);
              streamErrored = true;
              localError = error;
              patchAssistant({ text: error, error: true });
            },
          },
          controller.signal
        );
        return localError;
      };

      const runCloudGeneration = async (): Promise<string | null> => {
        let cloudFailedError: string | null = null;
        streamedText = '';
        streamFinished = false;
        streamErrored = false;
        patchAssistant({ text: '', error: false });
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
            thinkingMode: settings.thinkingMode ?? 'fast',
            disabledTools: activeFocusMode.disabledTools,
            clientTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          },
          {
            onTool: (toolName) => {
              setActiveTool(toolName);
            },
            onToken: (token) => {
              setActiveTool(null);
              streamedText += token;
              const snapshot = streamedText;
              patchAssistant({ text: snapshot });
            },
            onDone: ({ actions, toolsUsed, webSources }) => {
              streamFinished = true;
              setActiveTool(null);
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
              if (
                toolsUsed.some((tool) =>
                  ['set_reminder', 'create_routine', 'get_morning_briefing'].includes(tool)
                )
              ) {
                setCloudAutomationActivated(true);
                void fetchAgentOverview()
                  .then((ov) =>
                    setPendingRemindersCount(ov.reminders.filter((r) => !r.done).length)
                  )
                  .catch(() => {
                    /* cache refresh is best-effort */
                  });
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
              cloudFailedError = error;
              setActiveTool(null);
              patchAssistant({ text: error, error: true });
            },
          },
          controller.signal
        );
        return cloudFailedError;
      };

      const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      const requiresCloudCapability = Boolean(imageDataUrl) || settings.webSearch;
      const shouldStartLocal =
        !requiresCloudCapability &&
        (Boolean(settings.preferLocalAi) ||
          (isOffline && settings.autoFallbackToLocal !== false));

      if (shouldStartLocal) {
        const localError = await runLocalGeneration(
          !settings.preferLocalAi && isOffline
            ? 'Offline — switched to on-device / local AI'
            : undefined
        );
        if (localError && !controller.signal.aborted && !isOffline) {
          showToast('Local AI unavailable — falling back to cloud Gemini');
          await runCloudGeneration();
        }
      } else {
        const cloudFailedError = await runCloudGeneration();

        // Automatic fallback to local AI if cloud request failed before generating tokens
        if (
          cloudFailedError &&
          !streamedText.trim() &&
          !imageDataUrl &&
          !controller.signal.aborted &&
          settings.autoFallbackToLocal !== false
        ) {
          setLocalModelStatus({
            label: 'Cloud unavailable — starting on-device AI…',
            progress: null,
          });
          await runLocalGeneration('Cloud unavailable — switching to on-device AI');
        }
      }

      if (controller.signal.aborted) {
        if (!streamedText.trim()) {
          // Remove empty assistant placeholder if user cancelled before tokens arrived
          setConversations((prev) =>
            prev.map((c) =>
              c.id === convId
                ? { ...c, messages: c.messages.filter((m) => m.id !== assistantMsgId) }
                : c
            )
          );
        }
      } else if (!streamFinished && !streamErrored && !streamedText) {
        patchAssistant({ text: 'No response from Nova.', error: true });
      }
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setActiveTool(null);
      setLocalModelStatus(null);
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

  const handleStopGenerating = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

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

  const handleExportPdf = useCallback(() => {
    if (!activeConversation) return;
    showToast('Generating PDF…');
    void exportConversationAsPdf(activeConversation, settings.assistantName || 'Nova')
      .then(() => showToast('Exported chat as PDF'))
      .catch(() => showToast('Could not export PDF'));
  }, [activeConversation, settings.assistantName, showToast]);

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

  const handleEditMessage = useCallback(
    (messageId: string, newText: string) => {
      if (!activeConversation || isSending) return;
      const idx = activeConversation.messages.findIndex((m) => m.id === messageId);
      if (idx < 0) return;
      const original = activeConversation.messages[idx];
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversation.id
            ? {
                ...c,
                updatedAt: Date.now(),
                messages: c.messages.slice(0, idx),
              }
            : c
        )
      );
      window.setTimeout(() => {
        void handleSendMessageRef.current?.(newText, original.imageDataUrl);
      }, 50);
    },
    [activeConversation, isSending]
  );

  const handleLogLiveTurn = useCallback(
    (userText: string, assistantText: string) => {
      if (!activeConversation) return;
      const convId = activeConversation.id;
      const now = Date.now();
      const userMsg: ChatMessage = {
        id: makeId('msg'),
        role: 'user',
        text: userText,
        createdAt: now,
      };
      const assistantMsg: ChatMessage = {
        id: makeId('msg'),
        role: 'assistant',
        text: assistantText,
        createdAt: now + 1,
      };
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== convId) return c;
          const isFirst = c.messages.length === 0;
          return {
            ...c,
            title: isFirst && c.title === 'New chat' ? smartTitle(userText) : c.title,
            updatedAt: now + 1,
            messages: [...c.messages, userMsg, assistantMsg],
          };
        })
      );
    },
    [activeConversation]
  );

  const handleExportBackup = useCallback(async (passphrase?: string) => {
    const json = exportAllBackup({ conversations, documents });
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
  }, [conversations, documents]);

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
        automationCount={pendingRemindersCount}
        mediaCount={mediaCount}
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
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
      />

      <main className="flex-1 flex flex-col h-full min-h-0 min-w-0 relative overflow-hidden">
        {activeView === 'chat' && activeConversation && (
          <ChatView
            conversation={activeConversation}
            settings={settings}
            focusMode={activeFocusMode}
            isSending={isSending}
            activeTool={activeTool}
            localModelStatus={localModelStatus}
            onStopGenerating={handleStopGenerating}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onToggleSpeak={() => updateSettings({ speakReplies: !settings.speakReplies })}
            onToggleWebSearch={() => updateSettings({ webSearch: !settings.webSearch })}
            onSelectAiMode={(mode) => {
              if (mode === 'local') {
                updateSettings({ preferLocalAi: true, thinkingMode: 'fast' });
              } else {
                updateSettings({ preferLocalAi: false, thinkingMode: mode });
              }
            }}
            onNewConversation={handleNewConversation}
            onRenameConversation={handleRenameConversation}
            onSendMessage={handleSendMessage}
            onEditMessage={handleEditMessage}
            onToggleStar={(msgId) => handleToggleStar(activeConversation.id, msgId)}
            onForkMessage={handleForkConversation}
            onRegenerate={handleRegenerate}
            onExportMarkdown={handleExportMarkdown}
            onExportPdf={handleExportPdf}
            onSetInstructions={(instructions) =>
              handleSetInstructions(activeConversation.id, instructions)
            }
            onOpenVoiceMode={() => {
              unlockAchievement('voice_first');
              setVoiceModeOpen(true);
            }}
            onSpeakText={speakText}
            onVoiceUsed={() => unlockAchievement('voice_first')}
          />
        )}

        {activeView === 'automation' && (
          <AutomationView
            onBack={() => setActiveView('chat')}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onOpenInChat={(prompt) => {
              setActiveView('chat');
              window.setTimeout(() => handleSendMessageRef.current?.(prompt), 60);
            }}
            onCountsChanged={(pending) => setPendingRemindersCount(pending)}
          />
        )}

        {activeView === 'media' && (
          <MediaGalleryView
            conversations={conversations}
            onBack={() => setActiveView('chat')}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onOpenConversation={(id) => {
              setActiveConvId(id);
              setActiveView('chat');
            }}
          />
        )}

        {activeView === 'documents' && (
          <DocumentsView
            documents={documents}
            initialSelectedDocName={initialReaderDoc}
            onClearInitialSelectedDoc={() => setInitialReaderDoc(null)}
            onBack={() => setActiveView('chat')}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onImportDocument={handleImportDocument}
            onDeleteDocument={handleDeleteDocument}
            onUpdateAnnotations={handleUpdateDocumentAnnotations}
            onAskAboutDocument={(docName, promptOverride) => {
              setActiveView('chat');
              window.setTimeout(() => {
                handleSendMessageRef.current?.(
                  promptOverride ??
                    `Summarize the key points from my imported document "${docName}".`
                );
              }, 60);
            }}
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
              setMemories((prev) => {
                const target = prev[idx];
                if (target) recordDeletedMemory(target);
                return prev.filter((_, i) => i !== idx);
              })
            }
            onClearAll={() => {
              setMemories((prev) => {
                for (const m of prev) recordDeletedMemory(m);
                return [];
              });
            }}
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

        {voiceModeOpen && activeConversation && (() => {
          const lastAssistant = [...activeConversation.messages]
            .reverse()
            .find((m) => m.role === 'assistant' && !m.error);
          const voiceSystemInstruction = buildSystemInstruction({
            assistantName: settings.assistantName,
            tone: settings.tone,
            focusModeId: settings.focusModeId,
            memories,
            conversationInstructions: activeConversation.instructions,
          });
          return (
            <VoiceModeOverlay
              assistantName={settings.assistantName || 'Nova'}
              voiceName={settings.voiceName ?? 'Zephyr'}
              voiceEngine={settings.voiceEngine ?? 'auto'}
              preferLocalAi={Boolean(settings.preferLocalAi)}
              systemInstruction={voiceSystemInstruction}
              isSending={isSending}
              latestAssistantText={lastAssistant?.text ?? ''}
              latestAssistantId={lastAssistant?.id ?? ''}
              onSendVoiceMessage={(spoken) => {
                void handleSendMessage(spoken);
              }}
              onLogLiveTurn={handleLogLiveTurn}
              onChangeVoice={(voiceName) => updateSettings({ voiceName })}
              onClose={() => setVoiceModeOpen(false)}
            />
          );
        })()}

        <CommandPalette
          isOpen={commandPaletteOpen}
          assistantName={settings.assistantName || 'Nova'}
          thinkingMode={settings.thinkingMode ?? 'fast'}
          preferLocalAi={Boolean(settings.preferLocalAi)}
          conversations={conversations}
          documents={documents}
          memories={memories}
          templates={allTemplates}
          onClose={() => setCommandPaletteOpen(false)}
          onSelectConversation={(id) => {
            setActiveConvId(id);
            setActiveView('chat');
          }}
          onNewConversation={handleNewConversation}
          onOpenDocument={(docName) => {
            setInitialReaderDoc(docName);
            setActiveView('documents');
          }}
          onNavigate={(view) => setActiveView(view)}
          onOpenVoiceMode={() => {
            unlockAchievement('voice_first');
            setVoiceModeOpen(true);
          }}
          onChangeThinkingMode={(thinkingMode) =>
            updateSettings({ preferLocalAi: false, thinkingMode })
          }
          onToggleLocalAi={() => {
            const preferLocalAi = !settings.preferLocalAi;
            updateSettings({
              preferLocalAi,
              ...(preferLocalAi ? { thinkingMode: 'fast' as const } : {}),
            });
          }}
          onStartTemplate={handleStartTemplate}
        />

        {toast && (
          <div
            className="fixed bottom-20 right-5 z-50 px-4 py-2.5 rounded-xl shadow-lg text-sm font-medium text-white"
            style={{ backgroundColor: 'var(--nova-primary)' }}
          >
            {toast}
          </div>
        )}
        <OfflineIndicator />
      </main>
    </div>
  );
}

export default App;
