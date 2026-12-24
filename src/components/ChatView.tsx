import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  BrainCircuit,
  Check,
  Copy,
  Cpu,
  FileText,
  GitBranch,
  Globe,
  Headphones,
  Image as ImageIcon,
  Loader2,
  Menu,
  Mic,
  MicOff,
  MoreVertical,
  Pencil,
  Send,
  Share2,
  Sparkles,
  Square,
  Star,
  Upload,
  Volume2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type { ChatMessage, Conversation, FocusModeDef, NovaSettings, ThinkingMode } from '../types';
import { compressImageDataUrl } from '../services/idb';
import { extractDocumentFile } from '../services/agent';
import { extractDocumentLocally } from '../services/localExtract';
import { triggerHaptic } from '../services/haptics';
import { transcribeAudioBlob } from '../services/voice';
import { CodeBlock } from './CodeBlock';

const TOOL_STATUS_LABELS: Record<string, string> = {
  get_weather: 'Checking weather…',
  generate_image: 'Generating image…',
  read_webpage: 'Reading webpage…',
  set_reminder: 'Setting reminder…',
  list_reminders: 'Checking reminders…',
  create_routine: 'Scheduling routine…',
  get_morning_briefing: 'Preparing morning briefing…',
  remember: 'Saving to memory…',
  forget: 'Updating memories…',
  log_mood: 'Logging mood…',
  get_current_time: 'Checking time…',
  calculate: 'Calculating…',
  open_url: 'Opening link…',
};

function formatToolStatus(toolName: string): string {
  return TOOL_STATUS_LABELS[toolName] ?? `Running ${toolName.replace(/_/g, ' ')}…`;
}

const BINARY_DOC_EXTENSIONS = ['.pdf', '.docx', '.epub'];

interface ChatViewProps {
  conversation: Conversation;
  settings: NovaSettings;
  focusMode: FocusModeDef;
  isSending: boolean;
  activeTool?: string | null;
  localModelStatus?: { label: string; progress: number | null } | null;
  onStopGenerating?: () => void;
  onOpenMobileMenu: () => void;
  onToggleSpeak: () => void;
  onToggleWebSearch: () => void;
  onSelectAiMode: (mode: 'local' | ThinkingMode) => void;
  onNewConversation: () => void;
  onRenameConversation: (id: string, title: string) => void;
  onSendMessage: (text: string, imageDataUrl?: string) => void;
  onEditMessage: (messageId: string, newText: string) => void;
  onToggleStar: (messageId: string) => void;
  onSpeakText: (text: string) => void;
  onVoiceUsed: () => void;
  onForkMessage: (messageId: string) => void;
  onRegenerate: () => void;
  onExportMarkdown: () => void;
  onExportPdf: () => void;
  onSetInstructions: (instructions: string) => void;
  onOpenVoiceMode: () => void;
}

interface SpeechRecognitionEventLike {
  results: {
    [index: number]: {
      [index: number]: { transcript: string };
      isFinal: boolean;
    };
    length: number;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export const ChatView: React.FC<ChatViewProps> = ({
  conversation,
  settings,
  focusMode,
  isSending,
  activeTool,
  localModelStatus,
  onStopGenerating,
  onOpenMobileMenu,
  onToggleSpeak,
  onToggleWebSearch,
  onSelectAiMode,
  onNewConversation,
  onRenameConversation,
  onSendMessage,
  onEditMessage,
  onToggleStar,
  onSpeakText,
  onVoiceUsed,
  onForkMessage,
  onRegenerate,
  onExportMarkdown,
  onExportPdf,
  onSetInstructions,
  onOpenVoiceMode,
}) => {
  const [input, setInput] = useState('');
  const [pendingImage, setPendingImage] = useState<string | undefined>();
  const [pendingFile, setPendingFile] = useState<{ name: string; content: string } | undefined>();
  const [attachingFile, setAttachingFile] = useState<string | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(conversation.title);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isRecordingNote, setIsRecordingNote] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [instructionsDraft, setInstructionsDraft] = useState(conversation.instructions ?? '');

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const autoSendVoiceRef = useRef(false);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const contentHeight = el.scrollHeight + 2; // account for 1px top/bottom border
    el.style.height = `${Math.min(contentHeight, 140)}px`;
    el.style.overflowY = contentHeight > 140 ? 'auto' : 'hidden';
  }, [input]);

  useEffect(() => {
    setTitleDraft(conversation.title);
    setEditingTitle(false);
    setInstructionsDraft(conversation.instructions ?? '');
    setMenuOpen(false);
    setInstructionsOpen(false);
  }, [conversation.id, conversation.title, conversation.instructions]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    if (conversation.messages.length === 0 && !isSending) return;
    container.scrollTo({
      top: container.scrollHeight,
      behavior: 'smooth',
    });
  }, [conversation.messages.length, isSending, activeTool]);

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if ((!trimmed && !pendingImage && !pendingFile) || isSending) return;
    triggerHaptic(10);
    const composed = pendingFile
      ? `${trimmed ? trimmed + '\n\n' : ''}[Attached file: ${pendingFile.name}]\n\n\`\`\`\n${pendingFile.content.slice(0, 12000)}\n\`\`\``
      : trimmed;
    onSendMessage(composed, pendingImage);
    setInput('');
    setPendingImage(undefined);
    setPendingFile(undefined);
    setAttachError(null);
  };

  const processDocFile = async (file: File) => {
    setAttachError(null);
    const lower = file.name.toLowerCase();
    const isBinary = BINARY_DOC_EXTENSIONS.some((ext) => lower.endsWith(ext));

    setAttachingFile(file.name);
    try {
      try {
        const local = await extractDocumentLocally(file);
        if (local.text.trim()) {
          setPendingFile({ name: file.name, content: local.text });
          return;
        }
      } catch {
        // Fall through to cloud extractor if online
      }

      if (isBinary && navigator.onLine) {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
        }
        const base64 = btoa(binary);
        const extracted = await extractDocumentFile(file.name, base64);
        setPendingFile({ name: file.name, content: extracted.text });
      } else {
        const text = await file.text();
        setPendingFile({ name: file.name, content: text });
      }
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : `Could not read ${file.name}`);
    } finally {
      setAttachingFile(null);
    }
  };

  const processImageFile = (file: File) => {
    setAttachError(null);
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const compressed = await compressImageDataUrl(reader.result, 1280, 0.82);
        setPendingImage(compressed);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processDocFile(file);
  };

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    processImageFile(file);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          processImageFile(file);
          return;
        }
      }
    }
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length === 0) return;
    const imageFile = files.find((f) => f.type.startsWith('image/'));
    if (imageFile) {
      processImageFile(imageFile);
    }
    const docFile = files.find((f) => !f.type.startsWith('image/'));
    if (docFile) {
      void processDocFile(docFile);
    }
  };

  const cleanupRecorder = () => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recordStreamRef.current) {
      recordStreamRef.current.getTracks().forEach((t) => t.stop());
      recordStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setIsRecordingNote(false);
    setRecordingSeconds(0);
  };

  useEffect(() => {
    return () => {
      cleanupRecorder();
      recognitionRef.current?.stop();
    };
  }, []);

  const hasLocalSpeechRecognition = () => {
    const SpeechRecognitionCtor =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    return typeof SpeechRecognitionCtor === 'function';
  };

  const startLocalSpeechRecognition = () => {
    const SpeechRecognitionCtor =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    if (typeof SpeechRecognitionCtor !== 'function') {
      setAttachError('Voice input requires microphone permission or a supported browser.');
      return;
    }
    const recognition = new (SpeechRecognitionCtor as new () => SpeechRecognitionLike)();
    recognition.lang = navigator.language || 'en-US';
    recognition.interimResults = true;
    recognition.continuous = false;

    recognition.onresult = (event) => {
      let transcript = '';
      for (let i = 0; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      setInput(transcript);
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);

    recognitionRef.current = recognition;
    setIsListening(true);
    onVoiceUsed();
    recognition.start();
  };

  const stopVoiceNote = (autoSend: boolean, discard = false) => {
    autoSendVoiceRef.current = autoSend;
    const rec = mediaRecorderRef.current;
    if (!rec) {
      cleanupRecorder();
      return;
    }
    if (discard) {
      recordedChunksRef.current = [];
      rec.onstop = () => cleanupRecorder();
    }
    try {
      if (rec.state !== 'inactive') rec.stop();
    } catch {
      cleanupRecorder();
    }
  };

  const toggleVoiceInput = async () => {
    setAttachError(null);

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    if (isRecordingNote) {
      stopVoiceNote(false, false);
      return;
    }

    const canRecordCloud =
      typeof navigator !== 'undefined' &&
      navigator.onLine &&
      typeof MediaRecorder !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia);

    if ((settings.preferLocalAi && hasLocalSpeechRecognition()) || !canRecordCloud) {
      startLocalSpeechRecognition();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      recordedChunksRef.current = [];
      autoSendVoiceRef.current = false;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const shouldSend = autoSendVoiceRef.current;
        const mime = recorder.mimeType || 'audio/webm';
        const chunks = [...recordedChunksRef.current];
        cleanupRecorder();
        if (chunks.length === 0) return;

        const blob = new Blob(chunks, { type: mime });
        if (blob.size < 256) return;

        setIsTranscribing(true);
        try {
          const transcript = await transcribeAudioBlob(blob);
          if (!transcript) {
            setAttachError('No speech detected in voice note.');
            return;
          }
          if (shouldSend && !isSending) {
            onSendMessage(transcript, pendingImage);
            setPendingImage(undefined);
            setPendingFile(undefined);
          } else {
            setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
            textareaRef.current?.focus();
          }
        } catch (err) {
          setAttachError(
            err instanceof Error
              ? err.message
              : 'Could not transcribe voice note. Try again or speak while online.'
          );
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecordingNote(true);
      setRecordingSeconds(0);
      onVoiceUsed();
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      // Fallback gracefully to browser SpeechRecognition if MediaRecorder fails
      startLocalSpeechRecognition();
    }
  };

  const copyText = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.text);
      triggerHaptic(6);
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  const shareText = async (msg: ChatMessage) => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return;
    try {
      triggerHaptic(8);
      await navigator.share({
        title: settings.assistantName || 'Nova',
        text: msg.text,
      });
    } catch {
      // User cancelled share sheet
    }
  };

  const canWebShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const saveTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== conversation.title) {
      onRenameConversation(conversation.id, trimmed);
    }
    setEditingTitle(false);
  };

  const canUseVoiceInput =
    typeof window !== 'undefined' &&
    Boolean(
      typeof MediaRecorder !== 'undefined' ||
        (window as unknown as Record<string, unknown>).SpeechRecognition ||
        (window as unknown as Record<string, unknown>).webkitSpeechRecognition
    );

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div
      className="flex-1 flex flex-col min-h-0 min-w-0 relative"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div
          className="absolute inset-0 z-40 flex items-center justify-center p-6 backdrop-blur-[2px] pointer-events-none"
          style={{ backgroundColor: 'rgba(0, 106, 96, 0.14)' }}
        >
          <div
            className="px-8 py-6 rounded-2xl border-2 border-dashed flex flex-col items-center gap-2 shadow-lg"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-primary)',
              color: 'var(--nova-text)',
            }}
          >
            <Upload className="w-8 h-8" style={{ color: 'var(--nova-primary)' }} />
            <div className="text-sm font-semibold">Drop image or document to attach</div>
            <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>
              Images, PDF, DOCX, EPUB, Markdown, or text files
            </div>
          </div>
        </div>
      )}
      {/* Top App Bar — matches Nova Material 3 bar */}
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

        <div className="flex-1 min-w-0 flex items-center gap-2">
          {editingTitle ? (
            <input
              type="text"
              value={titleDraft}
              autoFocus
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={saveTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveTitle();
                if (e.key === 'Escape') {
                  setTitleDraft(conversation.title);
                  setEditingTitle(false);
                }
              }}
              className="px-2 py-0.5 rounded border text-base font-medium bg-transparent outline-none max-w-xs"
              style={{ borderColor: 'var(--nova-primary)', color: 'var(--nova-text)' }}
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingTitle(true)}
              title="Click to rename conversation"
              className="text-lg font-medium truncate text-left hover:opacity-80 cursor-pointer"
              style={{ color: 'var(--nova-text)' }}
            >
              {conversation.title}
            </button>
          )}

          {focusMode.id !== 'none' && (
            <span
              className="hidden sm:inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium shrink-0"
              style={{
                backgroundColor: 'var(--nova-primary-container)',
                color: 'var(--nova-on-primary-container)',
              }}
            >
              <span>{focusMode.emoji}</span>
              <span>{focusMode.name}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Local / On-Device vs Cloud Fast vs Deep Thinking model toggle */}
          <div
            role="group"
            aria-label="AI execution mode"
            className="inline-flex items-center p-0.5 rounded-xl border text-xs font-medium mr-0.5"
            style={{
              backgroundColor: 'var(--nova-bg)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <button
              type="button"
              onClick={() => onSelectAiMode('local')}
              title="On-device / Local AI (WebGPU, Chrome AI, or Ollama — works offline)"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              style={{
                backgroundColor:
                  settings.preferLocalAi ? 'var(--nova-primary-container)' : 'transparent',
                color:
                  settings.preferLocalAi
                    ? 'var(--nova-on-primary-container)'
                    : 'var(--nova-muted)',
              }}
            >
              <Cpu className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Local</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectAiMode('fast')}
              title="Cloud Fast (low latency, auto-falls back to Local AI offline)"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              style={{
                backgroundColor:
                  !settings.preferLocalAi && settings.thinkingMode !== 'deep'
                    ? 'var(--nova-primary-container)'
                    : 'transparent',
                color:
                  !settings.preferLocalAi && settings.thinkingMode !== 'deep'
                    ? 'var(--nova-on-primary-container)'
                    : 'var(--nova-muted)',
              }}
            >
              <Zap className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Fast</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectAiMode('deep')}
              title="Cloud Deep Thinking (deeper multi-step reasoning)"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              style={{
                backgroundColor:
                  !settings.preferLocalAi && settings.thinkingMode === 'deep'
                    ? 'var(--nova-primary-container)'
                    : 'transparent',
                color:
                  !settings.preferLocalAi && settings.thinkingMode === 'deep'
                    ? 'var(--nova-on-primary-container)'
                    : 'var(--nova-muted)',
              }}
            >
              <BrainCircuit className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Deep</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleWebSearch}
            title={settings.webSearch ? 'Web search on' : 'Web search off'}
            className="p-2 rounded-full transition-colors cursor-pointer"
            style={{
              backgroundColor: settings.webSearch ? 'var(--nova-primary-container)' : 'transparent',
              color: settings.webSearch ? 'var(--nova-on-primary-container)' : 'var(--nova-muted)',
            }}
          >
            <Globe className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={onOpenVoiceMode}
            title="Hands-free voice mode"
            className="p-2 rounded-full transition-colors cursor-pointer"
            style={{ color: 'var(--nova-primary)' }}
          >
            <Headphones className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={onNewConversation}
            title="New chat"
            className="p-2 rounded-full lg:hidden transition-colors cursor-pointer"
            style={{ color: 'var(--nova-text)' }}
          >
            <Pencil className="w-5 h-5" />
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              title="Chat options"
              className="p-2 rounded-full transition-colors cursor-pointer"
              style={{ color: 'var(--nova-text)' }}
            >
              <MoreVertical className="w-5 h-5" />
            </button>
            {menuOpen && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setMenuOpen(false)}
                  aria-hidden="true"
                />
                <div
                  className="absolute right-0 top-11 z-30 w-56 rounded-xl border shadow-lg py-1.5"
                  style={{
                    backgroundColor: 'var(--nova-surface)',
                    borderColor: 'var(--nova-border)',
                  }}
                >
                  {[
                    {
                      label: settings.speakReplies ? 'Speak replies: On' : 'Speak replies: Off',
                      action: () => {
                        setMenuOpen(false);
                        onToggleSpeak();
                      },
                    },
                    {
                      label: 'Chat instructions',
                      action: () => {
                        setMenuOpen(false);
                        setInstructionsOpen(true);
                      },
                    },
                    {
                      label: 'Regenerate last reply',
                      action: () => {
                        setMenuOpen(false);
                        onRegenerate();
                      },
                    },
                    {
                      label: 'Export as PDF',
                      action: () => {
                        setMenuOpen(false);
                        onExportPdf();
                      },
                    },
                    {
                      label: 'Export as markdown',
                      action: () => {
                        setMenuOpen(false);
                        onExportMarkdown();
                      },
                    },
                    {
                      label: 'Print conversation',
                      action: () => {
                        setMenuOpen(false);
                        window.print();
                      },
                    },
                  ].map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={item.action}
                      className="w-full text-left px-4 py-2.5 text-sm hover:bg-black/5 cursor-pointer"
                      style={{ color: 'var(--nova-text)' }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Local model loading progress banner */}
      {localModelStatus && (
        <div
          className="px-4 py-2 border-b text-xs shrink-0 space-y-1.5"
          style={{
            backgroundColor: 'var(--nova-surface-alt)',
            borderColor: 'var(--nova-border)',
            color: 'var(--nova-text)',
          }}
        >
          <div className="flex items-center justify-between gap-2 max-w-3xl mx-auto">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2
                className="w-3.5 h-3.5 animate-spin shrink-0"
                style={{ color: 'var(--nova-primary)' }}
              />
              <span className="truncate font-medium">{localModelStatus.label}</span>
            </div>
            {localModelStatus.progress !== null && (
              <span
                className="tabular-nums shrink-0 font-medium"
                style={{ color: 'var(--nova-primary)' }}
              >
                {Math.round(localModelStatus.progress * 100)}%
              </span>
            )}
          </div>
          {localModelStatus.progress !== null && (
            <div
              className="h-1 rounded-full overflow-hidden max-w-3xl mx-auto"
              style={{ backgroundColor: 'var(--nova-border)' }}
            >
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.round(localModelStatus.progress * 100)}%`,
                  backgroundColor: 'var(--nova-primary)',
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* Message List */}
      <div
        ref={messagesContainerRef}
        className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-4"
      >
        <div
          className={`max-w-3xl mx-auto ${
            conversation.messages.length === 0 && !isSending
              ? 'min-h-full flex flex-col justify-center'
              : 'space-y-3'
          }`}
        >
          {conversation.instructions && (
            <div
              className="text-xs px-3.5 py-2 rounded-xl border mb-3"
              style={{
                backgroundColor: 'var(--nova-surface-alt)',
                borderColor: 'var(--nova-border)',
                color: 'var(--nova-muted)',
              }}
            >
              Template instructions active for this chat
            </div>
          )}

          {conversation.messages.length === 0 ? (
            <div className="py-4 flex flex-col items-center text-center">
              <div
                className="w-14 h-14 rounded-2xl flex items-center justify-center mb-4"
                style={{
                  backgroundColor: 'var(--nova-primary-container)',
                  color: 'var(--nova-primary)',
                }}
              >
                <Sparkles className="w-7 h-7" />
              </div>
              <h2 className="text-xl font-semibold mb-1.5">
                Hi, I&apos;m {settings.assistantName}
              </h2>
              <p className="text-sm max-w-md mb-6" style={{ color: 'var(--nova-muted)' }}>
                Ask anything, share a photo, query your imported documents, or tell me something to
                remember.
              </p>

              <div className="flex flex-wrap justify-center gap-2 max-w-lg">
                {settings.quickReplies.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => onSendMessage(prompt)}
                    className="px-3.5 py-2 rounded-full text-sm border transition-colors cursor-pointer hover:opacity-85"
                    style={{
                      backgroundColor: 'var(--nova-surface)',
                      borderColor: 'var(--nova-border)',
                      color: 'var(--nova-text)',
                    }}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            conversation.messages.map((msg) => {
              const isUser = msg.role === 'user';
              // Skip empty assistant shell while waiting for first token (typing dots represent it)
              if (!isUser && !msg.text && !msg.imageDataUrl && !msg.error && isSending) {
                return null;
              }
              return (
                <div
                  key={msg.id}
                  className={`group/msg flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className="group relative max-w-[85%] sm:max-w-[78%] px-[18px] py-2 text-[15px] leading-[1.48] border"
                    style={{
                      borderRadius: 'var(--nova-bubble-radius, 18px)',
                      backgroundColor: msg.error
                        ? 'var(--nova-surface)'
                        : isUser
                          ? 'var(--nova-user-bubble-bg)'
                          : 'var(--nova-assistant-bubble-bg)',
                      borderColor: msg.error
                        ? 'rgba(220, 38, 38, 0.35)'
                        : isUser
                          ? 'var(--nova-user-bubble-border)'
                          : 'var(--nova-assistant-bubble-border)',
                      color: isUser
                        ? 'var(--nova-user-bubble-text)'
                        : 'var(--nova-assistant-text)',
                    }}
                  >
                    {msg.imageDataUrl && (
                      <img
                        src={msg.imageDataUrl}
                        alt="Attached"
                        className="max-h-64 rounded-xl mb-2 object-contain"
                      />
                    )}

                    {msg.error ? (
                      <p className="text-red-700 dark:text-red-300 text-sm font-medium">{msg.text}</p>
                    ) : isUser && editingMessageId === msg.id ? (
                      <div className="space-y-2 min-w-[240px] sm:min-w-[360px]">
                        <textarea
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          rows={3}
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              setEditingMessageId(null);
                              setEditDraft('');
                            } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                              e.preventDefault();
                              const trimmed = editDraft.trim();
                              if (trimmed && !isSending) {
                                setEditingMessageId(null);
                                onEditMessage(msg.id, trimmed);
                              }
                            }
                          }}
                          className="w-full px-3 py-2 rounded-xl border text-sm outline-none resize-y"
                          style={{
                            backgroundColor: 'var(--nova-surface)',
                            borderColor: 'var(--nova-primary)',
                            color: 'var(--nova-text)',
                          }}
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMessageId(null);
                              setEditDraft('');
                            }}
                            className="px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer"
                            style={{ color: 'var(--nova-on-primary-container)' }}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={!editDraft.trim() || isSending}
                            onClick={() => {
                              const trimmed = editDraft.trim();
                              if (!trimmed || isSending) return;
                              setEditingMessageId(null);
                              onEditMessage(msg.id, trimmed);
                            }}
                            className="px-3 py-1 rounded-lg text-xs font-medium text-white cursor-pointer disabled:opacity-40"
                            style={{ backgroundColor: 'var(--nova-primary)' }}
                          >
                            Save &amp; send
                          </button>
                        </div>
                      </div>
                    ) : isUser ? (
                      <div className="whitespace-pre-wrap break-words">{msg.text}</div>
                    ) : (
                      <div className="nova-markdown break-words">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            pre({ children }) {
                              const child = React.Children.toArray(children)[0];
                              if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)) {
                                const match = /language-([\w+#.-]+)/.exec(child.props.className || '');
                                const rawCode = String(child.props.children ?? '').replace(/\n$/, '');
                                return <CodeBlock code={rawCode} language={match?.[1]} />;
                              }
                              return <pre>{children}</pre>;
                            },
                          }}
                        >
                          {msg.text.trimStart()}
                        </ReactMarkdown>
                      </div>
                    )}

                    {/* RAG Document Citations — matching Nova screenshot style */}
                    {msg.sources && msg.sources.length > 0 && (
                      <div
                        className="mt-2 pt-1.5 text-xs italic border-t border-black/10"
                        style={{ color: 'var(--nova-muted)' }}
                      >
                        Sources: {msg.sources.join(', ')}
                      </div>
                    )}

                    {/* Web Search Citations */}
                    {msg.webSources && msg.webSources.length > 0 && (
                      <div className="mt-2 pt-1.5 text-xs border-t border-black/10 flex flex-wrap gap-x-3 gap-y-1">
                        {msg.webSources.map((src) => (
                          <a
                            key={src.url}
                            href={src.url}
                            target="_blank"
                            rel="noreferrer"
                            className="underline truncate max-w-[220px]"
                            style={{ color: 'var(--nova-primary)' }}
                          >
                            {src.title || src.url}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Subtle action bar under message (revealed on hover/focus on desktop, hidden on errors) */}
                  {!msg.error && (
                  <div
                    className={`flex items-center gap-0.5 mt-0.5 px-1 transition-opacity duration-150 focus-within:opacity-100 ${
                      msg.starred || copiedId === msg.id
                        ? 'opacity-80 hover:opacity-100'
                        : 'opacity-65 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/msg:opacity-100'
                    }`}
                  >
                    {isUser && !isSending && editingMessageId !== msg.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMessageId(msg.id);
                          setEditDraft(msg.text);
                        }}
                        title="Edit and resend message"
                        className="p-1 rounded hover:bg-black/5 cursor-pointer"
                        style={{ color: 'var(--nova-muted)' }}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onToggleStar(msg.id)}
                      title={msg.starred ? 'Unstar' : 'Star message'}
                      className="p-1 rounded hover:bg-black/5 cursor-pointer"
                      style={{
                        color: msg.starred ? '#d97706' : 'var(--nova-muted)',
                      }}
                    >
                      <Star
                        className="w-3.5 h-3.5"
                        fill={msg.starred ? 'currentColor' : 'none'}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => onForkMessage(msg.id)}
                      title="Fork conversation from here"
                      className="p-1 rounded hover:bg-black/5 cursor-pointer"
                      style={{ color: 'var(--nova-muted)' }}
                    >
                      <GitBranch className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText(msg)}
                      title="Copy"
                      className="p-1 rounded hover:bg-black/5 cursor-pointer"
                      style={{ color: 'var(--nova-muted)' }}
                    >
                      {copiedId === msg.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    {!isUser && !msg.error && (
                      <button
                        type="button"
                        onClick={() => onSpeakText(msg.text)}
                        title="Read aloud"
                        className="p-1 rounded hover:bg-black/5 cursor-pointer"
                        style={{ color: 'var(--nova-muted)' }}
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canWebShare && !msg.error && (
                      <button
                        type="button"
                        onClick={() => shareText(msg)}
                        title="Share"
                        className="p-1 rounded hover:bg-black/5 cursor-pointer"
                        style={{ color: 'var(--nova-muted)' }}
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  )}
                </div>
              );
            })
          )}

          {isSending &&
            !(
              conversation.messages.length > 0 &&
              conversation.messages[conversation.messages.length - 1].role === 'assistant' &&
              Boolean(conversation.messages[conversation.messages.length - 1].text)
            ) && (
            <div className="flex flex-col items-start gap-1.5">
              {activeTool && (
                <div
                  className="inline-flex items-center gap-1.5 text-xs px-3 py-1 rounded-full font-medium"
                  style={{
                    backgroundColor: 'var(--nova-primary-container)',
                    color: 'var(--nova-on-primary-container)',
                  }}
                >
                  <Wrench className="w-3.5 h-3.5 animate-pulse" />
                  <span>{formatToolStatus(activeTool)}</span>
                </div>
              )}
              <div
                className="px-4 py-3 flex items-center gap-1.5 border"
                style={{
                  borderRadius: 'var(--nova-bubble-radius, 18px)',
                  backgroundColor: 'var(--nova-assistant-bubble-bg)',
                  borderColor: 'var(--nova-assistant-bubble-border)',
                  color: 'var(--nova-muted)',
                }}
              >
                <span className="w-2 h-2 rounded-full bg-current animate-bounce" />
                <span
                  className="w-2 h-2 rounded-full bg-current animate-bounce"
                  style={{ animationDelay: '150ms' }}
                />
                <span
                  className="w-2 h-2 rounded-full bg-current animate-bounce"
                  style={{ animationDelay: '300ms' }}
                />
              </div>
            </div>
          )}

        </div>
      </div>

      {/* Composer Bar — matches Nova screenshot */}
      <div
        className="px-3 sm:px-6 pt-3 border-t shrink-0"
        style={{
          backgroundColor: 'var(--nova-bg)',
          borderColor: 'var(--nova-border)',
          paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
        }}
      >
        <div className="max-w-3xl mx-auto">
          {attachingFile && (
            <div
              className="mb-2 inline-flex items-center gap-2 text-xs px-3 py-1.5 rounded-full border"
              style={{ borderColor: 'var(--nova-primary)', color: 'var(--nova-primary)' }}
            >
              <FileText className="w-3.5 h-3.5 animate-pulse" />
              <span>Extracting {attachingFile}…</span>
            </div>
          )}
          {attachError && (
            <div className="mb-2 text-xs text-red-600 dark:text-red-400">{attachError}</div>
          )}
          {pendingFile && (
            <div
              className="mb-2 inline-flex items-center gap-2 text-xs px-3 py-1.5 rounded-full border"
              style={{ borderColor: 'var(--nova-border)', color: 'var(--nova-text)' }}
            >
              <FileText className="w-3.5 h-3.5" />
              <span className="max-w-[200px] truncate">{pendingFile.name}</span>
              <button
                type="button"
                onClick={() => setPendingFile(undefined)}
                className="cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {pendingImage && (
            <div className="mb-2 relative inline-block">
              <img
                src={pendingImage}
                alt="Pending upload"
                className="h-20 rounded-xl border object-cover"
                style={{ borderColor: 'var(--nova-border)' }}
              />
              <button
                type="button"
                onClick={() => setPendingImage(undefined)}
                className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-black/75 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {isRecordingNote && (
            <div
              className="mb-2 px-3 py-2 rounded-2xl border flex items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--nova-surface)',
                borderColor: '#dc2626',
              }}
            >
              <div className="flex items-center gap-2 text-sm font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse" />
                <span>Recording voice note…</span>
                <span className="tabular-nums text-xs" style={{ color: 'var(--nova-muted)' }}>
                  {formatDuration(recordingSeconds)}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => stopVoiceNote(false, true)}
                  className="px-2.5 py-1 rounded-lg text-xs cursor-pointer"
                  style={{ color: 'var(--nova-muted)' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => stopVoiceNote(false, false)}
                  className="px-2.5 py-1 rounded-lg text-xs border font-medium cursor-pointer"
                  style={{ borderColor: 'var(--nova-border)', color: 'var(--nova-text)' }}
                >
                  Transcribe
                </button>
                <button
                  type="button"
                  onClick={() => stopVoiceNote(true, false)}
                  className="px-3 py-1 rounded-lg text-xs font-medium text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--nova-primary)' }}
                >
                  Send note
                </button>
              </div>
            </div>
          )}

          {isTranscribing && (
            <div
              className="mb-2 inline-flex items-center gap-2 text-xs px-3 py-1.5 rounded-full border"
              style={{ borderColor: 'var(--nova-primary)', color: 'var(--nova-primary)' }}
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Transcribing voice note…</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex items-end gap-1.5 sm:gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleImagePick}
              className="hidden"
            />
            <input
              ref={docInputRef}
              type="file"
              accept=".txt,.md,.csv,.json,.log,.xml,.yaml,.yml,.pdf,.docx,.epub,text/plain,text/markdown,text/csv,application/json,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/epub+zip"
              onChange={(e) => void handleFilePick(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach photo (or paste / drop image)"
              className="w-10 h-11 rounded-full flex items-center justify-center hover:bg-black/5 transition-colors shrink-0 cursor-pointer"
              style={{ color: 'var(--nova-text)' }}
            >
              <ImageIcon className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => docInputRef.current?.click()}
              title="Attach document (TXT, MD, PDF, DOCX, EPUB)"
              className="w-10 h-11 rounded-full flex items-center justify-center hover:bg-black/5 transition-colors shrink-0 cursor-pointer"
              style={{ color: 'var(--nova-text)' }}
            >
              <FileText className="w-5 h-5" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={
                isRecordingNote
                  ? 'Recording voice note…'
                  : isTranscribing
                    ? 'Transcribing…'
                    : isListening
                      ? 'Listening…'
                      : `Message ${settings.assistantName || 'Nova'}…`
              }
              disabled={isSending || isTranscribing}
              className="flex-1 min-h-[44px] px-4 py-2.5 rounded-2xl border text-[15px] outline-none transition-colors resize-none leading-snug max-h-[140px] overflow-hidden"
              style={{
                backgroundColor: 'var(--nova-surface)',
                borderColor: 'var(--nova-border)',
                color: 'var(--nova-text)',
              }}
            />

            {canUseVoiceInput && (
              <button
                type="button"
                disabled={isSending || isTranscribing}
                onClick={() => void toggleVoiceInput()}
                title={
                  isRecordingNote
                    ? 'Stop recording and transcribe'
                    : isListening
                      ? 'Stop listening'
                      : 'Record voice note (auto-transcribes)'
                }
                className="w-10 h-11 rounded-full flex items-center justify-center transition-colors shrink-0 cursor-pointer disabled:opacity-40"
                style={{
                  backgroundColor: isListening || isRecordingNote ? '#fee2e2' : 'transparent',
                  color: isListening || isRecordingNote ? '#dc2626' : 'var(--nova-text)',
                }}
              >
                {isListening || isRecordingNote ? (
                  <MicOff className="w-5 h-5" />
                ) : (
                  <Mic className="w-5 h-5" />
                )}
              </button>
            )}

            {isSending ? (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  onStopGenerating?.();
                }}
                title="Stop generating"
                className="w-11 h-11 rounded-full flex items-center justify-center text-white transition-opacity shrink-0 cursor-pointer"
                style={{ backgroundColor: '#dc2626' }}
              >
                <Square className="w-4 h-4 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={
                  Boolean(attachingFile) ||
                  isTranscribing ||
                  (!input.trim() && !pendingImage && !pendingFile)
                }
                title="Send"
                className="w-11 h-11 rounded-full flex items-center justify-center text-white transition-opacity shrink-0 disabled:opacity-40 cursor-pointer"
                style={{ backgroundColor: 'var(--nova-primary)' }}
              >
                <Send className="w-5 h-5" />
              </button>
            )}
          </form>
        </div>
      </div>
      {/* Per-conversation instructions dialog */}
      {instructionsOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/40"
          onClick={() => setInstructionsOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border p-5 space-y-3"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold" style={{ color: 'var(--nova-text)' }}>
              Instructions for this chat
            </h3>
            <p className="text-xs" style={{ color: 'var(--nova-muted)' }}>
              These are injected into every turn of this conversation only — e.g. "always answer
              in French" or "treat this as a workout log".
            </p>
            <textarea
              value={instructionsDraft}
              onChange={(e) => setInstructionsDraft(e.target.value)}
              rows={4}
              className="w-full text-sm px-3 py-2 rounded-lg border bg-transparent"
              style={{ borderColor: 'var(--nova-border)', color: 'var(--nova-text)' }}
              placeholder="Custom instructions…"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setInstructionsOpen(false)}
                className="px-4 py-2 text-sm rounded-lg cursor-pointer"
                style={{ color: 'var(--nova-muted)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onSetInstructions(instructionsDraft);
                  setInstructionsOpen(false);
                }}
                className="px-4 py-2 text-sm rounded-lg font-medium cursor-pointer"
                style={{ backgroundColor: 'var(--nova-primary)', color: '#fff' }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
