import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  Copy,
  FileText,
  GitBranch,
  Globe,
  Image as ImageIcon,
  Menu,
  Mic,
  MicOff,
  MoreVertical,
  Pencil,
  Send,
  Settings,
  Share2,
  Sparkles,
  Star,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ChatMessage, Conversation, FocusModeDef, NovaSettings } from '../types';
import { PWAInstallButton } from './PWAInstallButton';
import { triggerHaptic } from './MobileBottomNav';

interface ChatViewProps {
  conversation: Conversation;
  settings: NovaSettings;
  focusMode: FocusModeDef;
  isSending: boolean;
  onOpenMobileMenu: () => void;
  onToggleSpeak: () => void;
  onToggleWebSearch: () => void;
  onOpenSettings: () => void;
  onNewConversation: () => void;
  onRenameConversation: (id: string, title: string) => void;
  onSendMessage: (text: string, imageDataUrl?: string) => void;
  onToggleStar: (messageId: string) => void;
  onSpeakText: (text: string) => void;
  onVoiceUsed: () => void;
  onForkMessage: (messageId: string) => void;
  onRegenerate: () => void;
  onExportMarkdown: () => void;
  onSetInstructions: (instructions: string) => void;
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
  onOpenMobileMenu,
  onToggleSpeak,
  onToggleWebSearch,
  onOpenSettings,
  onNewConversation,
  onRenameConversation,
  onSendMessage,
  onToggleStar,
  onSpeakText,
  onVoiceUsed,
  onForkMessage,
  onRegenerate,
  onExportMarkdown,
  onSetInstructions,
}) => {
  const [input, setInput] = useState('');
  const [pendingImage, setPendingImage] = useState<string | undefined>();
  const [pendingFile, setPendingFile] = useState<{ name: string; content: string } | undefined>();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(conversation.title);
  const [isListening, setIsListening] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [instructionsDraft, setInstructionsDraft] = useState(conversation.instructions ?? '');

  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    setTitleDraft(conversation.title);
    setEditingTitle(false);
    setInstructionsDraft(conversation.instructions ?? '');
    setMenuOpen(false);
    setInstructionsOpen(false);
  }, [conversation.id, conversation.title, conversation.instructions]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversation.messages.length, isSending]);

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
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPendingFile({ name: file.name, content: reader.result });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPendingImage(reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const toggleVoiceInput = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const SpeechRecognitionCtor =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;

    if (typeof SpeechRecognitionCtor !== 'function') {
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

  const hasSpeechRecognition =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
        (window as unknown as Record<string, unknown>).webkitSpeechRecognition
    );

  return (
    <div className="flex-1 flex flex-col h-full min-w-0">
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

        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          <PWAInstallButton variant="compact" />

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
            onClick={onToggleSpeak}
            title={settings.speakReplies ? 'Speak replies on' : 'Speak replies off'}
            className="p-2 rounded-full transition-colors cursor-pointer"
            style={{
              color: settings.speakReplies ? 'var(--nova-primary)' : 'var(--nova-muted)',
            }}
          >
            {settings.speakReplies ? (
              <Volume2 className="w-5 h-5" />
            ) : (
              <VolumeX className="w-5 h-5" />
            )}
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
              <div
                className="absolute right-0 top-11 z-30 w-56 rounded-xl border shadow-lg py-1.5"
                style={{
                  backgroundColor: 'var(--nova-surface)',
                  borderColor: 'var(--nova-border)',
                }}
              >
                {[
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
                    label: 'Export as markdown',
                    action: () => {
                      setMenuOpen(false);
                      onExportMarkdown();
                    },
                  },
                  {
                    label: 'Print / save as PDF',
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
            )}
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            className="p-2 rounded-full transition-colors cursor-pointer"
            style={{ color: 'var(--nova-text)' }}
          >
            <Settings className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={onNewConversation}
            title="New chat"
            className="p-2 rounded-full transition-colors cursor-pointer"
            style={{ color: 'var(--nova-text)' }}
          >
            <Pencil className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Message List */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4">
        <div className="max-w-3xl mx-auto space-y-3">
          {conversation.instructions && (
            <div
              className="text-xs px-3.5 py-2 rounded-xl border"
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
            <div className="py-16 flex flex-col items-center text-center">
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
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className="group relative max-w-[85%] sm:max-w-[78%] rounded-[18px] px-4 py-2.5 text-[15px] leading-relaxed"
                    style={{
                      backgroundColor: isUser
                        ? 'var(--nova-primary-container)'
                        : 'var(--nova-assistant-bubble)',
                      color: isUser
                        ? 'var(--nova-on-primary-container)'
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
                      <p className="text-red-700 dark:text-red-300 font-medium">{msg.text}</p>
                    ) : isUser ? (
                      <div className="whitespace-pre-wrap break-words">{msg.text}</div>
                    ) : (
                      <div className="nova-markdown break-words">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.text}</ReactMarkdown>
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

                  {/* Subtle action bar under message */}
                  <div className="flex items-center gap-1 mt-1 px-1 opacity-70 hover:opacity-100 transition-opacity">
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
                </div>
              );
            })
          )}

          {isSending && (
            <div className="flex items-start">
              <div
                className="rounded-[18px] px-4 py-3 flex items-center gap-1.5"
                style={{
                  backgroundColor: 'var(--nova-assistant-bubble)',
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

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Composer Bar — matches Nova screenshot */}
      <div
        className="px-3 sm:px-6 py-3 border-t shrink-0"
        style={{
          backgroundColor: 'var(--nova-bg)',
          borderColor: 'var(--nova-border)',
        }}
      >
        <div className="max-w-3xl mx-auto">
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

          <form onSubmit={handleSubmit} className="flex items-center gap-2">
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
              accept=".txt,.md,.csv,.json,.log,.xml,.yaml,.yml,text/plain,text/markdown,text/csv,application/json"
              onChange={handleFilePick}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach photo"
              className="p-2.5 rounded-full hover:bg-black/5 transition-colors shrink-0 cursor-pointer"
              style={{ color: 'var(--nova-text)' }}
            >
              <ImageIcon className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => docInputRef.current?.click()}
              title="Attach text file"
              className="p-2.5 rounded-full hover:bg-black/5 transition-colors shrink-0 cursor-pointer"
              style={{ color: 'var(--nova-text)' }}
            >
              <FileText className="w-5 h-5" />
            </button>

            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={isListening ? 'Listening…' : 'Message'}
              disabled={isSending}
              className="flex-1 px-4 py-2.5 rounded-xl border text-base outline-none transition-colors"
              style={{
                backgroundColor: 'var(--nova-surface)',
                borderColor: 'var(--nova-border)',
                color: 'var(--nova-text)',
              }}
            />

            {hasSpeechRecognition && (
              <button
                type="button"
                onClick={toggleVoiceInput}
                title={isListening ? 'Stop listening' : 'Voice input'}
                className="p-2.5 rounded-full transition-colors shrink-0 cursor-pointer"
                style={{
                  backgroundColor: isListening ? '#fee2e2' : 'transparent',
                  color: isListening ? '#dc2626' : 'var(--nova-text)',
                }}
              >
                {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>
            )}

            <button
              type="submit"
              disabled={isSending || (!input.trim() && !pendingImage)}
              title="Send"
              className="w-11 h-11 rounded-full flex items-center justify-center text-white transition-opacity shrink-0 disabled:opacity-40 cursor-pointer"
              style={{ backgroundColor: 'var(--nova-primary)' }}
            >
              <Send className="w-5 h-5" />
            </button>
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
