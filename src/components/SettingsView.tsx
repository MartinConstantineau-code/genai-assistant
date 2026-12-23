import React, { useMemo, useRef, useState } from 'react';
import { ArrowLeft, Download, Menu, Plus, Trash2, Upload } from 'lucide-react';
import { FOCUS_MODES, PERSONALITY_TONES } from '../services/novaData';
import type { ConversationTemplate, NovaSettings, PersonalityTone } from '../types';
import { PWAInstallButton } from './PWAInstallButton';
import { getUserId, setUserId } from '../services/sync';
import { clearPin, getStoredPinHash, setPin } from './LockScreen';
import { computeInsights } from '../services/insights';
import type { Conversation } from '../types';

interface SettingsViewProps {
  conversations?: Conversation[];
  settings: NovaSettings;
  customTemplates: ConversationTemplate[];
  stats: {
    conversations: number;
    messages: number;
    documents: number;
    memories: number;
  };
  onBack: () => void;
  onOpenMobileMenu: () => void;
  onUpdateSettings: (patch: Partial<NovaSettings>) => void;
  onAddCustomTemplate: (template: ConversationTemplate) => void;
  onDeleteCustomTemplate: (id: string) => void;
  onExportBackup: (passphrase?: string) => void;
  onImportBackup: (jsonText: string) => boolean | Promise<boolean>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  conversations,
  settings,
  customTemplates,
  stats,
  onBack,
  onOpenMobileMenu,
  onUpdateSettings,
  onAddCustomTemplate,
  onDeleteCustomTemplate,
  onExportBackup,
  onImportBackup,
}) => {
  const [newQuickReply, setNewQuickReply] = useState('');
  const [tplName, setTplName] = useState('');
  const [tplEmoji, setTplEmoji] = useState('📝');
  const [tplInstructions, setTplInstructions] = useState('');
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [syncCode, setSyncCode] = useState(() => getUserId());
  const [pairInput, setPairInput] = useState('');
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [pinDraft, setPinDraft] = useState('');
  const [pinSet, setPinSet] = useState(() => getStoredPinHash() !== null);
  const [pinMessage, setPinMessage] = useState<string | null>(null);
  const [wipeArmed, setWipeArmed] = useState(false);
  const insights = useMemo(
    () => (conversations ? computeInsights(conversations, stats.messages) : null),
    [conversations, stats.messages]
  );
  const importRef = useRef<HTMLInputElement>(null);

  const handleAddQuickReply = (e: React.FormEvent) => {
    e.preventDefault();
    const text = newQuickReply.trim();
    if (!text) return;
    onUpdateSettings({ quickReplies: [...settings.quickReplies, text] });
    setNewQuickReply('');
  };

  const handleRemoveQuickReply = (index: number) => {
    onUpdateSettings({
      quickReplies: settings.quickReplies.filter((_, i) => i !== index),
    });
  };

  const handleCreateTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim() || !tplInstructions.trim()) return;
    onAddCustomTemplate({
      id: `custom_${Date.now()}`,
      name: tplName.trim(),
      emoji: tplEmoji.trim() || '📝',
      instructions: tplInstructions.trim(),
      custom: true,
    });
    setTplName('');
    setTplEmoji('📝');
    setTplInstructions('');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const ok = await onImportBackup(text);
    setBackupMessage(ok ? 'Backup restored successfully.' : 'Invalid backup JSON file.');
    e.target.value = '';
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
        <h1 className="text-lg font-medium">Settings</h1>
      </header>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-2xl mx-auto space-y-6 pb-8">
          {/* Install App (Android / Desktop / iOS PWA) */}
          <section
            className="p-4 sm:p-5 rounded-2xl border space-y-3"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <h2
              className="text-sm font-semibold uppercase tracking-wider"
              style={{ color: 'var(--nova-primary)' }}
            >
              Install App
            </h2>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--nova-muted)' }}>
              Install Nova directly on your Android phone, iPhone, or desktop for a standalone
              full-screen app experience with offline access to saved chats, documents, and
              memories.
            </p>
            <PWAInstallButton variant="settings" />
          </section>


          {/* Cloud sync / device pairing */}
          <section
            className="p-4 sm:p-5 rounded-2xl border space-y-3"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <h2 className="text-sm font-semibold uppercase tracking-wider" style={{ color: 'var(--nova-primary)' }}>
              Cloud sync
            </h2>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--nova-muted)' }}>
              Your conversations, memories, documents and wellbeing data sync to the Nova server
              automatically. To pair another device, copy this sync code into its Settings —
              both devices then share one namespace.
            </p>
            <div className="flex items-center gap-2">
              <code
                className="flex-1 text-xs px-3 py-2 rounded-lg border overflow-hidden text-ellipsis whitespace-nowrap"
                style={{ borderColor: 'var(--nova-border)', color: 'var(--nova-text)' }}
              >
                {syncCode}
              </code>
              <button
                onClick={() => {
                  void navigator.clipboard?.writeText(syncCode);
                  setSyncMessage('Copied.');
                }}
                className="text-xs px-3 py-2 rounded-lg font-medium"
                style={{ backgroundColor: 'var(--nova-primary)', color: '#fff' }}
              >
                Copy
              </button>
            </div>
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = pairInput.trim();
                if (!trimmed) return;
                setUserId(trimmed);
                setSyncCode(trimmed);
                setPairInput('');
                setSyncMessage('Paired — reload to pull existing data.');
              }}
            >
              <input
                value={pairInput}
                onChange={(e) => setPairInput(e.target.value)}
                placeholder="Paste a sync code from another device"
                className="flex-1 text-xs px-3 py-2 rounded-lg border bg-transparent"
                style={{ borderColor: 'var(--nova-border)', color: 'var(--nova-text)' }}
              />
              <button
                type="submit"
                className="text-xs px-3 py-2 rounded-lg border font-medium"
                style={{ borderColor: 'var(--nova-primary)', color: 'var(--nova-primary)' }}
              >
                Pair
              </button>
            </form>
            {syncMessage && (
              <p className="text-xs" style={{ color: 'var(--nova-primary)' }}>{syncMessage}</p>
            )}
          </section>

          {/* Personality */}
          <section
            className="p-4 sm:p-5 rounded-2xl border space-y-4"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <h2 className="text-sm font-semibold uppercase tracking-wider" style={{ color: 'var(--nova-primary)' }}>
              Personality
            </h2>

            <div className="space-y-1.5">
              <label className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
                Assistant name
              </label>
              <input
                type="text"
                value={settings.assistantName}
                onChange={(e) => onUpdateSettings({ assistantName: e.target.value })}
                placeholder="Nova"
                className="w-full px-3.5 py-2 rounded-xl border text-sm outline-none"
                style={{
                  backgroundColor: 'var(--nova-bg)',
                  borderColor: 'var(--nova-border)',
                  color: 'var(--nova-text)',
                }}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
                Reply tone
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(Object.keys(PERSONALITY_TONES) as PersonalityTone[]).map((toneKey) => {
                  const info = PERSONALITY_TONES[toneKey];
                  const active = settings.tone === toneKey;
                  return (
                    <button
                      key={toneKey}
                      type="button"
                      onClick={() => onUpdateSettings({ tone: toneKey })}
                      className="p-3 rounded-xl border text-left transition-colors cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--nova-primary-container)' : 'var(--nova-bg)',
                        borderColor: active ? 'var(--nova-primary)' : 'var(--nova-border)',
                        color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                      }}
                    >
                      <div className="text-sm font-medium">{info.label}</div>
                      <div className="text-xs opacity-80">{info.description}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Focus Mode */}
          <section
            className="p-4 sm:p-5 rounded-2xl border space-y-3"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <h2 className="text-sm font-semibold uppercase tracking-wider" style={{ color: 'var(--nova-primary)' }}>
              Focus mode
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {FOCUS_MODES.map((mode) => {
                const active = settings.focusModeId === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => onUpdateSettings({ focusModeId: mode.id })}
                    className="px-3 py-2.5 rounded-xl border text-left flex items-center gap-2 text-sm transition-colors cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--nova-primary-container)' : 'var(--nova-bg)',
                      borderColor: active ? 'var(--nova-primary)' : 'var(--nova-border)',
                      color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                    }}
                  >
                    <span>{mode.emoji}</span>
                    <span className="font-medium truncate">{mode.name}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Voice, Search & Accessibility */}
          <section
            className="p-4 sm:p-5 rounded-2xl border space-y-4"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <h2 className="text-sm font-semibold uppercase tracking-wider" style={{ color: 'var(--nova-primary)' }}>
              Voice &amp; Accessibility
            </h2>

            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <div className="text-sm font-medium">Speak replies aloud</div>
                <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>
                  Automatically read assistant messages using browser speech synthesis
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.speakReplies}
                onChange={(e) => onUpdateSettings({ speakReplies: e.target.checked })}
                className="w-4 h-4 accent-[#006a60]"
              />
            </label>

            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <div className="text-sm font-medium">Web search grounding</div>
                <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>
                  Allow Nova to search live web results when answering questions
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.webSearch}
                onChange={(e) => onUpdateSettings({ webSearch: e.target.checked })}
                className="w-4 h-4 accent-[#006a60]"
              />
            </label>

            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <div className="text-sm font-medium">Dark theme</div>
                <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>
                  Switch to Nova dark surface palette
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.darkMode}
                onChange={(e) => onUpdateSettings({ darkMode: e.target.checked })}
                className="w-4 h-4 accent-[#006a60]"
              />
            </label>

            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <div className="text-sm font-medium">High contrast</div>
                <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>
                  Stronger borders and maximum text contrast
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.highContrast}
                onChange={(e) => onUpdateSettings({ highContrast: e.target.checked })}
                className="w-4 h-4 accent-[#006a60]"
              />
            </label>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium">Text size</span>
                <span className="text-xs" style={{ color: 'var(--nova-muted)' }}>
                  {Math.round(settings.textScale * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.85}
                max={1.4}
                step={0.05}
                value={settings.textScale}
                onChange={(e) => onUpdateSettings({ textScale: Number(e.target.value) })}
                className="w-full accent-[#006a60]"
              />
            </div>
          </section>

          {/* Quick replies */}
          <section
            className="p-4 sm:p-5 rounded-2xl border space-y-3"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <h2 className="text-sm font-semibold uppercase tracking-wider" style={{ color: 'var(--nova-primary)' }}>
              Quick replies
            </h2>
            <div className="flex flex-wrap gap-2">
              {settings.quickReplies.map((qr, idx) => (
                <span
                  key={`${qr}-${idx}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs border"
                  style={{
                    backgroundColor: 'var(--nova-bg)',
                    borderColor: 'var(--nova-border)',
                  }}
                >
                  <span>{qr}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveQuickReply(idx)}
                    className="hover:text-red-600 cursor-pointer"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <form onSubmit={handleAddQuickReply} className="flex gap-2">
              <input
                type="text"
                value={newQuickReply}
                onChange={(e) => setNewQuickReply(e.target.value)}
                placeholder="Add a starter prompt..."
                className="flex-1 px-3 py-2 rounded-xl border text-sm outline-none"
                style={{
                  backgroundColor: 'var(--nova-bg)',
                  borderColor: 'var(--nova-border)',
                  color: 'var(--nova-text)',
                }}
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-full text-sm font-medium text-white cursor-pointer"
                style={{ backgroundColor: 'var(--nova-primary)' }}
              >
                Add
              </button>
            </form>
          </section>

          {/* Custom templates */}
          <section
            className="p-4 sm:p-5 rounded-2xl border space-y-3"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <h2 className="text-sm font-semibold uppercase tracking-wider" style={{ color: 'var(--nova-primary)' }}>
              Custom templates
            </h2>
            {customTemplates.length > 0 && (
              <div className="space-y-1.5">
                {customTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="px-3 py-2 rounded-xl border flex items-center gap-2 text-sm"
                    style={{
                      backgroundColor: 'var(--nova-bg)',
                      borderColor: 'var(--nova-border)',
                    }}
                  >
                    <span>{tpl.emoji}</span>
                    <span className="font-medium flex-1 truncate">{tpl.name}</span>
                    <button
                      type="button"
                      onClick={() => onDeleteCustomTemplate(tpl.id)}
                      className="p-1 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <form onSubmit={handleCreateTemplate} className="space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={tplEmoji}
                  onChange={(e) => setTplEmoji(e.target.value)}
                  className="w-14 px-2 py-2 rounded-xl border text-center text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--nova-bg)',
                    borderColor: 'var(--nova-border)',
                    color: 'var(--nova-text)',
                  }}
                />
                <input
                  type="text"
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="Template name (e.g. Code review)"
                  className="flex-1 px-3 py-2 rounded-xl border text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--nova-bg)',
                    borderColor: 'var(--nova-border)',
                    color: 'var(--nova-text)',
                  }}
                />
              </div>
              <textarea
                rows={2}
                value={tplInstructions}
                onChange={(e) => setTplInstructions(e.target.value)}
                placeholder="Instructions pinned to conversations started from this template..."
                className="w-full px-3 py-2 rounded-xl border text-sm outline-none"
                style={{
                  backgroundColor: 'var(--nova-bg)',
                  borderColor: 'var(--nova-border)',
                  color: 'var(--nova-text)',
                }}
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-full text-sm font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                style={{ backgroundColor: 'var(--nova-primary)' }}
              >
                <Plus className="w-4 h-4" />
                <span>Create template</span>
              </button>
            </form>
          </section>

          {/* Security */}
          <section
            className="p-4 sm:p-5 rounded-2xl border space-y-3"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <h2 className="text-sm font-semibold uppercase tracking-wider" style={{ color: 'var(--nova-primary)' }}>
              Security
            </h2>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--nova-muted)' }}>
              {pinSet
                ? 'PIN lock is on — Nova asks for it every time the app opens in this browser.'
                : 'Set a PIN to lock Nova when it opens in this browser.'}
            </p>
            <form
              className="flex items-center gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const pin = pinDraft.trim();
                if (!pin) return;
                if (pin.length < 4) {
                  setPinMessage('PIN needs at least 4 digits.');
                  return;
                }
                await setPin(pin);
                setPinSet(true);
                setPinDraft('');
                setPinMessage('PIN set — takes effect on next launch.');
              }}
            >
              <input
                type="password"
                inputMode="numeric"
                value={pinDraft}
                onChange={(e) => setPinDraft(e.target.value)}
                placeholder={pinSet ? 'New PIN' : 'Choose a PIN'}
                className="flex-1 text-xs px-3 py-2 rounded-lg border bg-transparent"
                style={{ borderColor: 'var(--nova-border)', color: 'var(--nova-text)' }}
              />
              <button
                type="submit"
                className="text-xs px-3 py-2 rounded-lg font-medium cursor-pointer"
                style={{ backgroundColor: 'var(--nova-primary)', color: '#fff' }}
              >
                {pinSet ? 'Change' : 'Set PIN'}
              </button>
              {pinSet && (
                <button
                  type="button"
                  onClick={() => {
                    clearPin();
                    setPinSet(false);
                    setPinMessage('PIN lock removed.');
                  }}
                  className="text-xs px-3 py-2 rounded-lg border cursor-pointer"
                  style={{ borderColor: '#dc2626', color: '#dc2626' }}
                >
                  Remove
                </button>
              )}
            </form>
            {pinMessage && (
              <p className="text-xs" style={{ color: 'var(--nova-primary)' }}>{pinMessage}</p>
            )}
          </section>

          {/* Danger zone */}
          <section
            className="p-4 sm:p-5 rounded-2xl border space-y-3"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: '#dc2626',
            }}
          >
            <h2 className="text-sm font-semibold uppercase tracking-wider text-red-600">
              Danger zone
            </h2>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--nova-muted)' }}>
              Erases every conversation, memory, document, mood log and setting stored in this
              browser. Server-side synced data is not deleted. There is no undo.
            </p>
            {!wipeArmed ? (
              <button
                type="button"
                onClick={() => setWipeArmed(true)}
                className="text-xs px-4 py-2 rounded-full border font-medium cursor-pointer"
                style={{ borderColor: '#dc2626', color: '#dc2626' }}
              >
                Erase all local data…
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    localStorage.clear();
                    window.location.reload();
                  }}
                  className="text-xs px-4 py-2 rounded-full font-medium text-white cursor-pointer"
                  style={{ backgroundColor: '#dc2626' }}
                >
                  Yes — erase everything
                </button>
                <button
                  type="button"
                  onClick={() => setWipeArmed(false)}
                  className="text-xs px-4 py-2 rounded-full cursor-pointer"
                  style={{ color: 'var(--nova-muted)' }}
                >
                  Cancel
                </button>
              </div>
            )}
          </section>

          {/* Usage & Backup */}
          <section
            className="p-4 sm:p-5 rounded-2xl border space-y-4"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <h2 className="text-sm font-semibold uppercase tracking-wider" style={{ color: 'var(--nova-primary)' }}>
              Usage &amp; Backup
            </h2>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
              <div className="p-2.5 rounded-xl" style={{ backgroundColor: 'var(--nova-bg)' }}>
                <div className="text-lg font-semibold">{stats.conversations}</div>
                <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>Chats</div>
              </div>
              <div className="p-2.5 rounded-xl" style={{ backgroundColor: 'var(--nova-bg)' }}>
                <div className="text-lg font-semibold">{stats.messages}</div>
                <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>Messages</div>
              </div>
              <div className="p-2.5 rounded-xl" style={{ backgroundColor: 'var(--nova-bg)' }}>
                <div className="text-lg font-semibold">{stats.documents}</div>
                <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>Docs</div>
              </div>
              <div className="p-2.5 rounded-xl" style={{ backgroundColor: 'var(--nova-bg)' }}>
                <div className="text-lg font-semibold">{stats.memories}</div>
                <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>Memories</div>
              </div>
            </div>

            {insights && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="p-2.5 rounded-xl" style={{ backgroundColor: 'var(--nova-bg)' }}>
                  <div className="text-lg font-semibold">{insights.estimatedTokens.toLocaleString()}</div>
                  <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>Est. tokens</div>
                </div>
                <div className="p-2.5 rounded-xl" style={{ backgroundColor: 'var(--nova-bg)' }}>
                  <div className="text-lg font-semibold">{insights.activeDays}</div>
                  <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>Active days</div>
                </div>
                <div className="p-2.5 rounded-xl" style={{ backgroundColor: 'var(--nova-bg)' }}>
                  <div className="text-lg font-semibold">{insights.starred}</div>
                  <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>Starred</div>
                </div>
                <div className="p-2.5 rounded-xl" style={{ backgroundColor: 'var(--nova-bg)' }}>
                  <div className="text-lg font-semibold">{insights.replies}</div>
                  <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>Replies</div>
                </div>
              </div>
            )}

            {insights && insights.topTools.length > 0 && (
              <div>
                <div className="text-xs font-medium mb-1.5" style={{ color: 'var(--nova-muted)' }}>
                  Most-used tools
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {insights.topTools.map((t) => (
                    <span
                      key={t.name}
                      className="text-xs px-2.5 py-1 rounded-full"
                      style={{
                        backgroundColor: 'var(--nova-primary-container)',
                        color: 'var(--nova-on-primary-container)',
                      }}
                    >
                      {t.name} ×{t.count}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2">
              <input
                type="password"
                value={exportPassphrase}
                onChange={(e) => setExportPassphrase(e.target.value)}
                placeholder="Passphrase (optional — encrypts backup)"
                className="flex-1 text-xs px-3 py-2 rounded-lg border bg-transparent"
                style={{ borderColor: 'var(--nova-border)', color: 'var(--nova-text)' }}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onExportBackup(exportPassphrase.trim() || undefined)}
                className="px-4 py-2 rounded-full text-sm font-medium border inline-flex items-center gap-2 cursor-pointer"
                style={{
                  backgroundColor: 'var(--nova-bg)',
                  borderColor: 'var(--nova-border)',
                  color: 'var(--nova-text)',
                }}
              >
                <Download className="w-4 h-4" />
                <span>Export JSON backup</span>
              </button>

              <input
                ref={importRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => importRef.current?.click()}
                className="px-4 py-2 rounded-full text-sm font-medium border inline-flex items-center gap-2 cursor-pointer"
                style={{
                  backgroundColor: 'var(--nova-bg)',
                  borderColor: 'var(--nova-border)',
                  color: 'var(--nova-text)',
                }}
              >
                <Upload className="w-4 h-4" />
                <span>Restore backup</span>
              </button>
            </div>

            {backupMessage && (
              <p className="text-xs font-medium" style={{ color: 'var(--nova-primary)' }}>
                {backupMessage}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
