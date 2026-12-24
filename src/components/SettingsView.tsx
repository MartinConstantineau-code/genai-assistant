import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Cpu, Download, Loader2, Menu, Palette, Plus, RefreshCw, Trash2, Upload, Volume2 } from 'lucide-react';
import { FOCUS_MODES, PERSONALITY_TONES } from '../services/novaData';
import type {
  AccentTint,
  AppFontFamily,
  BubbleTintStyle,
  Conversation,
  ConversationTemplate,
  LocalAiProvider,
  NovaSettings,
  PersonalityTone,
} from '../types';
import { PWAInstallButton } from './PWAInstallButton';
import { getUserId, setUserId } from '../services/sync';
import { clearPin, getStoredPinHash, setPin } from './LockScreen';
import { computeInsights } from '../services/insights';
import { idbClear } from '../services/idb';
import { NOVA_VOICES, speakWithFallback } from '../services/voice';
import {
  WEBGPU_MODEL_PRESETS,
  checkChromeAiAvailability,
  deleteWebGpuModelCache,
  discoverLocalServerModels,
  getLoadedWebGpuModelId,
  hasWebGpuSupport,
  isWebGpuModelCached,
  preloadWebGpuModel,
} from '../services/localAi';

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

  // On-device / Local AI status state
  const webGpuSupported = useMemo(() => hasWebGpuSupport(), []);
  const [chromeAiStatus, setChromeAiStatus] = useState<'checking' | 'available' | 'downloadable' | 'unavailable'>('checking');
  const [cachedModels, setCachedModels] = useState<Record<string, boolean>>({});
  const [loadedModelId, setLoadedModelId] = useState<string | null>(() => getLoadedWebGpuModelId());
  const [downloadingModelId, setDownloadingModelId] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadStatusText, setDownloadStatusText] = useState<string | null>(null);
  const [localServerBusy, setLocalServerBusy] = useState(false);
  const [localServerModels, setLocalServerModels] = useState<string[]>([]);
  const [localServerMsg, setLocalServerMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void checkChromeAiAvailability().then((status) => {
      if (!cancelled) setChromeAiStatus(status);
    });
    void Promise.all(
      WEBGPU_MODEL_PRESETS.map(async (m) => [m.id, await isWebGpuModelCached(m.id)] as const)
    ).then((entries) => {
      if (!cancelled) setCachedModels(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLoadWebGpuModel = async (modelId: string) => {
    setDownloadingModelId(modelId);
    setDownloadProgress(0);
    setDownloadStatusText('Initializing WebGPU model…');
    try {
      await preloadWebGpuModel(modelId, (p) => {
        setDownloadProgress(p.progress);
        setDownloadStatusText(p.text);
      });
      setLoadedModelId(modelId);
      setCachedModels((prev) => ({ ...prev, [modelId]: true }));
      onUpdateSettings({ webGpuModel: modelId, localAiProvider: 'webgpu' });
      setDownloadStatusText('On-device model loaded and cached offline.');
    } catch (err) {
      setDownloadStatusText(err instanceof Error ? err.message : 'Could not load model');
    } finally {
      setDownloadingModelId(null);
    }
  };

  const handleDeleteWebGpuModel = async (modelId: string) => {
    try {
      await deleteWebGpuModelCache(modelId);
      setCachedModels((prev) => ({ ...prev, [modelId]: false }));
      if (loadedModelId === modelId) setLoadedModelId(null);
      setDownloadStatusText('Removed cached on-device model.');
    } catch {
      setDownloadStatusText('Could not delete cached model.');
    }
  };

  const handleDiscoverLocalServer = async () => {
    setLocalServerBusy(true);
    setLocalServerMsg(null);
    try {
      const res = await discoverLocalServerModels(settings.localServerUrl || 'http://localhost:11434');
      if (res.ok) {
        setLocalServerModels(res.models);
        setLocalServerMsg(
          res.models.length > 0
            ? `Connected (${res.kind}) · ${res.models.length} model${res.models.length === 1 ? '' : 's'} found`
            : `Connected (${res.kind}), but no models are pulled yet.`
        );
        if (res.models.length > 0 && !res.models.includes(settings.localServerModel)) {
          onUpdateSettings({ localServerModel: res.models[0] });
        }
      } else {
        setLocalServerModels([]);
        setLocalServerMsg(res.error ?? 'Could not reach local server.');
      }
    } finally {
      setLocalServerBusy(false);
    }
  };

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
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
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
        <h1 className="text-lg font-medium">Settings</h1>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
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
            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <div className="text-sm font-medium">Enable cloud sync</div>
                <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>
                  Off by default: conversations, memories, documents and wellbeing data stay on this device
                </div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(settings.cloudSyncEnabled)}
                onChange={(e) => onUpdateSettings({ cloudSyncEnabled: e.target.checked })}
                className="w-4 h-4 accent-[var(--nova-primary)]"
              />
            </label>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--nova-muted)' }}>
              When sync is enabled, pair another device by copying this sync code into its Settings —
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
                onUpdateSettings({ cloudSyncEnabled: true });
                setPairInput('');
                setSyncMessage('Paired — syncing existing data.');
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

          {/* On-Device & Local AI */}
          <section
            className="p-4 sm:p-5 rounded-2xl border space-y-4"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4" style={{ color: 'var(--nova-primary)' }} />
              <h2
                className="text-sm font-semibold uppercase tracking-wider"
                style={{ color: 'var(--nova-primary)' }}
              >
                On-Device &amp; Local AI
              </h2>
            </div>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--nova-muted)' }}>
              Run Nova privately on your own hardware with zero cloud calls—and keep cloud Gemini
              ready as backup whenever you want web search, image generation, or deep thinking.
            </p>

            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <div className="text-sm font-medium">Use local AI by default</div>
                <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>
                  Send chat replies to your on-device engine instead of cloud Gemini
                </div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(settings.preferLocalAi)}
                onChange={(e) => onUpdateSettings({ preferLocalAi: e.target.checked })}
                className="w-4 h-4 accent-[var(--nova-primary)]"
              />
            </label>

            <label className="flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <div className="text-sm font-medium">Automatic offline fallback</div>
                <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>
                  Automatically switch to local AI when you go offline or cloud is unreachable
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.autoFallbackToLocal !== false}
                onChange={(e) => onUpdateSettings({ autoFallbackToLocal: e.target.checked })}
                className="w-4 h-4 accent-[var(--nova-primary)]"
              />
            </label>

            <div className="space-y-1.5">
              <div className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
                Local AI engine
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'webgpu' as LocalAiProvider,
                      label: 'Browser WebGPU',
                      desc: webGpuSupported ? 'Runs right in this browser' : 'WebGPU unavailable',
                    },
                    {
                      id: 'chrome-ai' as LocalAiProvider,
                      label: 'Chrome Built-in AI',
                      desc:
                        chromeAiStatus === 'available'
                          ? 'Ready on device'
                          : chromeAiStatus === 'downloadable'
                            ? 'Downloadable in Chrome'
                            : 'Not enabled in browser',
                    },
                    {
                      id: 'ollama' as LocalAiProvider,
                      label: 'Ollama / LM Studio',
                      desc: 'Connect to local server',
                    },
                  ] as const
                ).map((opt) => {
                  const active = (settings.localAiProvider ?? 'webgpu') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateSettings({ localAiProvider: opt.id })}
                      className="p-2.5 rounded-xl border text-left transition-colors cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--nova-primary-container)' : 'var(--nova-bg)',
                        borderColor: active ? 'var(--nova-primary)' : 'var(--nova-border)',
                        color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                      }}
                    >
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="text-[11px] opacity-80">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {(settings.localAiProvider ?? 'webgpu') === 'webgpu' && (
              <div className="space-y-2 pt-1">
                <div className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
                  On-device WebGPU models (cached in browser for offline use)
                </div>
                <div className="divide-y rounded-xl border overflow-hidden" style={{ borderColor: 'var(--nova-border)' }}>
                  {WEBGPU_MODEL_PRESETS.map((preset) => {
                    const selected = settings.webGpuModel === preset.id;
                    const cached = Boolean(cachedModels[preset.id]);
                    const loaded = loadedModelId === preset.id;
                    const isDownloading = downloadingModelId === preset.id;
                    return (
                      <div
                        key={preset.id}
                        className="p-3 flex items-center justify-between gap-3"
                        style={{
                          backgroundColor: selected ? 'var(--nova-bg)' : 'transparent',
                        }}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold flex items-center gap-2">
                            <span>{preset.label}</span>
                            <span className="font-normal tabular-nums" style={{ color: 'var(--nova-muted)' }}>
                              {preset.sizeLabel}
                            </span>
                            {loaded && (
                              <span className="text-[11px] font-medium" style={{ color: 'var(--nova-primary)' }}>
                                · Loaded
                              </span>
                            )}
                            {!loaded && cached && (
                              <span className="text-[11px]" style={{ color: 'var(--nova-muted)' }}>
                                · Cached offline
                              </span>
                            )}
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--nova-muted)' }}>
                            {preset.description}
                          </div>
                          {isDownloading && (
                            <div className="mt-2 space-y-1">
                              <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--nova-border)' }}>
                                <div
                                  className="h-full transition-all"
                                  style={{
                                    width: `${Math.round(downloadProgress * 100)}%`,
                                    backgroundColor: 'var(--nova-primary)',
                                  }}
                                />
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={!webGpuSupported || downloadingModelId !== null}
                            onClick={() => void handleLoadWebGpuModel(preset.id)}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium text-white disabled:opacity-40 whitespace-nowrap cursor-pointer inline-flex items-center gap-1"
                            style={{ backgroundColor: 'var(--nova-primary)' }}
                          >
                            {isDownloading ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : loaded ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                            <span>{loaded ? 'Active' : cached ? 'Load' : 'Download'}</span>
                          </button>
                          {cached && (
                            <button
                              type="button"
                              disabled={downloadingModelId !== null}
                              onClick={() => void handleDeleteWebGpuModel(preset.id)}
                              title="Remove cached model"
                              className="p-1.5 rounded-lg hover:bg-black/5 cursor-pointer"
                              style={{ color: 'var(--nova-muted)' }}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {downloadStatusText && (
                  <p className="text-xs" style={{ color: 'var(--nova-primary)' }}>
                    {downloadStatusText}
                  </p>
                )}
              </div>
            )}

            {settings.localAiProvider === 'chrome-ai' && (
              <p className="text-xs leading-relaxed" style={{ color: 'var(--nova-muted)' }}>
                Uses your browser&apos;s built-in on-device Gemini Nano model (Prompt API) with zero
                extra download inside Nova. Status:{' '}
                <strong style={{ color: 'var(--nova-text)' }}>{chromeAiStatus}</strong>.
              </p>
            )}

            {settings.localAiProvider === 'ollama' && (
              <div className="space-y-3 pt-1">
                <div className="space-y-1">
                  <label className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
                    Local server URL (Ollama or OpenAI-compatible LM Studio / llama.cpp)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="url"
                      value={settings.localServerUrl ?? 'http://localhost:11434'}
                      onChange={(e) => onUpdateSettings({ localServerUrl: e.target.value })}
                      placeholder="http://localhost:11434"
                      className="flex-1 px-3 py-2 rounded-xl border text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--nova-bg)',
                        borderColor: 'var(--nova-border)',
                        color: 'var(--nova-text)',
                      }}
                    />
                    <button
                      type="button"
                      disabled={localServerBusy}
                      onClick={() => void handleDiscoverLocalServer()}
                      className="px-3 py-2 rounded-xl text-xs font-medium border inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      style={{
                        borderColor: 'var(--nova-primary)',
                        color: 'var(--nova-primary)',
                      }}
                    >
                      {localServerBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>Test &amp; Discover</span>
                    </button>
                  </div>
                </div>

                {localServerMsg && (
                  <p className="text-xs" style={{ color: 'var(--nova-primary)' }}>
                    {localServerMsg}
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
                      Chat model name
                    </label>
                    {localServerModels.length > 0 ? (
                      <select
                        value={settings.localServerModel ?? ''}
                        onChange={(e) => onUpdateSettings({ localServerModel: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--nova-bg)',
                          borderColor: 'var(--nova-border)',
                          color: 'var(--nova-text)',
                        }}
                      >
                        {localServerModels.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={settings.localServerModel ?? 'llama3.2'}
                        onChange={(e) => onUpdateSettings({ localServerModel: e.target.value })}
                        placeholder="llama3.2"
                        className="w-full px-3 py-2 rounded-xl border text-xs outline-none"
                        style={{
                          backgroundColor: 'var(--nova-bg)',
                          borderColor: 'var(--nova-border)',
                          color: 'var(--nova-text)',
                        }}
                      />
                    )}
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
                      Local embedding model (optional)
                    </label>
                    <input
                      type="text"
                      value={settings.localEmbedModel ?? 'nomic-embed-text'}
                      onChange={(e) => onUpdateSettings({ localEmbedModel: e.target.value })}
                      placeholder="nomic-embed-text"
                      className="w-full px-3 py-2 rounded-xl border text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--nova-bg)',
                        borderColor: 'var(--nova-border)',
                        color: 'var(--nova-text)',
                      }}
                    />
                  </div>
                </div>
              </div>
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
                  Automatically read assistant messages on-device first, with cloud voices only as fallback
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.speakReplies}
                onChange={(e) => onUpdateSettings({ speakReplies: e.target.checked })}
                className="w-4 h-4 accent-[var(--nova-primary)]"
              />
            </label>

            {/* Local-First Voice Engine Selector */}
            <div className="space-y-1.5">
              <div className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
                Voice engine
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {[
                  {
                    id: 'auto' as const,
                    label: 'Device first + cloud fallback',
                    desc: 'Uses browser/device speech before cloud voices',
                  },
                  {
                    id: 'local' as const,
                    label: 'Device / Local only',
                    desc: '100% offline browser speech synthesis',
                  },
                ].map((opt) => {
                  const active = (settings.voiceEngine ?? 'auto') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateSettings({ voiceEngine: opt.id })}
                      className="p-2.5 rounded-xl border text-left transition-colors cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--nova-primary-container)' : 'var(--nova-bg)',
                        borderColor: active ? 'var(--nova-primary)' : 'var(--nova-border)',
                        color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                      }}
                    >
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="text-[11px] opacity-80">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Natural Gemini Neural Voice Picker */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
                  Nova&apos;s voice
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void speakWithFallback(
                      `Hi! I'm ${settings.assistantName || 'Nova'}, speaking with the ${settings.voiceName || 'Zephyr'} voice.`,
                      {
                        voiceEngine: settings.voiceEngine ?? 'auto',
                        voiceName: settings.voiceName ?? 'Zephyr',
                      }
                    )
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full border cursor-pointer hover:opacity-85"
                  style={{
                    borderColor: 'var(--nova-primary)',
                    color: 'var(--nova-primary)',
                  }}
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Preview</span>
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                {NOVA_VOICES.map((v) => {
                  const active = (settings.voiceName ?? 'Zephyr') === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => onUpdateSettings({ voiceName: v.id })}
                      className="p-2 rounded-xl border text-left transition-colors cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--nova-primary-container)' : 'var(--nova-bg)',
                        borderColor: active ? 'var(--nova-primary)' : 'var(--nova-border)',
                        color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                      }}
                    >
                      <div className="text-xs font-semibold truncate">{v.label}</div>
                      <div className="text-[10px] opacity-75 truncate">{v.description}</div>
                    </button>
                  );
                })}
              </div>
            </div>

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
                className="w-4 h-4 accent-[var(--nova-primary)]"
              />
            </label>
          </section>

          {/* Appearance & Chat Bubbles */}
          <section
            className="p-4 sm:p-5 rounded-2xl border space-y-4"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Palette className="w-4 h-4" style={{ color: 'var(--nova-primary)' }} />
                <h2
                  className="text-sm font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--nova-primary)' }}
                >
                  Appearance &amp; Chat Bubbles
                </h2>
              </div>
              {(settings.chatBubbleRadius !== 18 ||
                settings.accentTint !== 'teal' ||
                settings.bubbleTintStyle !== 'soft' ||
                (settings.fontFamily ?? 'system') !== 'system') && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      chatBubbleRadius: 18,
                      accentTint: 'teal',
                      bubbleTintStyle: 'soft',
                      fontFamily: 'system',
                    })
                  }
                  className="text-xs font-medium hover:underline cursor-pointer"
                  style={{ color: 'var(--nova-primary)' }}
                >
                  Reset style
                </button>
              )}
            </div>

            {/* Live mini chat preview */}
            <div
              className="p-3.5 rounded-xl border space-y-2.5"
              style={{
                backgroundColor: 'var(--nova-bg)',
                borderColor: 'var(--nova-border)',
              }}
            >
              <div className="flex justify-end">
                <div
                  className="px-3.5 py-2 text-xs leading-relaxed border max-w-[80%]"
                  style={{
                    borderRadius: 'var(--nova-bubble-radius, 18px)',
                    backgroundColor: 'var(--nova-user-bubble-bg)',
                    borderColor: 'var(--nova-user-bubble-border)',
                    color: 'var(--nova-user-bubble-text)',
                  }}
                >
                  How do my chat bubbles look now?
                </div>
              </div>
              <div className="flex justify-start">
                <div
                  className="px-3.5 py-2 text-xs leading-relaxed border max-w-[85%]"
                  style={{
                    borderRadius: 'var(--nova-bubble-radius, 18px)',
                    backgroundColor: 'var(--nova-assistant-bubble-bg)',
                    borderColor: 'var(--nova-assistant-bubble-border)',
                    color: 'var(--nova-assistant-text)',
                  }}
                >
                  Looking sharp! Corner radius is {settings.chatBubbleRadius ?? 18}px with{' '}
                  {settings.accentTint ?? 'teal'} accent.
                </div>
              </div>
            </div>

            {/* Accent tint palette */}
            <div className="space-y-1.5">
              <div className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
                Accent tint
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {(
                  [
                    { id: 'teal' as AccentTint, label: 'Teal', swatch: '#006a60' },
                    { id: 'ocean' as AccentTint, label: 'Ocean', swatch: '#0369a1' },
                    { id: 'indigo' as AccentTint, label: 'Indigo', swatch: '#4f46e5' },
                    { id: 'amber' as AccentTint, label: 'Amber', swatch: '#b45309' },
                    { id: 'rose' as AccentTint, label: 'Rose', swatch: '#be123c' },
                    { id: 'slate' as AccentTint, label: 'Slate', swatch: '#334155' },
                  ] as const
                ).map((item) => {
                  const active = (settings.accentTint ?? 'teal') === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onUpdateSettings({ accentTint: item.id })}
                      className="px-2.5 py-2 rounded-xl border flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--nova-primary-container)' : 'var(--nova-bg)',
                        borderColor: active ? 'var(--nova-primary)' : 'var(--nova-border)',
                        color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                      }}
                    >
                      <span
                        className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/15"
                        style={{ backgroundColor: item.swatch }}
                      />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bubble tint style */}
            <div className="space-y-1.5">
              <div className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
                Bubble tint style
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'soft' as BubbleTintStyle,
                      label: 'Soft tint',
                      desc: 'Gentle pastel accent container',
                    },
                    {
                      id: 'solid' as BubbleTintStyle,
                      label: 'Vibrant solid',
                      desc: 'Bold filled accent user bubble',
                    },
                    {
                      id: 'outlined' as BubbleTintStyle,
                      label: 'Outlined',
                      desc: 'Clean crisp accent border',
                    },
                  ] as const
                ).map((opt) => {
                  const active = (settings.bubbleTintStyle ?? 'soft') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateSettings({ bubbleTintStyle: opt.id })}
                      className="p-2.5 rounded-xl border text-left transition-colors cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--nova-primary-container)' : 'var(--nova-bg)',
                        borderColor: active ? 'var(--nova-primary)' : 'var(--nova-border)',
                        color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                      }}
                    >
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="text-[11px] opacity-80">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Chat bubble border radius */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium">Chat bubble border radius</span>
                <span className="text-xs tabular-nums" style={{ color: 'var(--nova-muted)' }}>
                  {settings.chatBubbleRadius ?? 18}px
                </span>
              </div>
              <div className="flex items-center gap-2">
                {[
                  { label: 'Sharp', px: 8 },
                  { label: 'Balanced', px: 18 },
                  { label: 'Pill', px: 26 },
                ].map((preset) => {
                  const active = (settings.chatBubbleRadius ?? 18) === preset.px;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => onUpdateSettings({ chatBubbleRadius: preset.px })}
                      className="px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--nova-primary-container)' : 'var(--nova-bg)',
                        borderColor: active ? 'var(--nova-primary)' : 'var(--nova-border)',
                        color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                      }}
                    >
                      {preset.label} ({preset.px}px)
                    </button>
                  );
                })}
              </div>
              <input
                type="range"
                min={4}
                max={28}
                step={1}
                value={settings.chatBubbleRadius ?? 18}
                onChange={(e) => onUpdateSettings({ chatBubbleRadius: Number(e.target.value) })}
                className="w-full accent-[var(--nova-primary)]"
              />
            </div>

            {/* Application font family */}
            <div className="space-y-1.5">
              <div className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
                Application font
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(
                  [
                    {
                      id: 'system' as AppFontFamily,
                      label: 'System',
                      desc: 'Native UI sans',
                      previewStack:
                        '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
                    },
                    {
                      id: 'inter' as AppFontFamily,
                      label: 'Inter',
                      desc: 'Clean geometric',
                      previewStack: '"Inter", -apple-system, BlinkMacSystemFont, sans-serif',
                    },
                    {
                      id: 'serif' as AppFontFamily,
                      label: 'Serif',
                      desc: 'Editorial reading',
                      previewStack: '"Source Serif 4", Georgia, Cambria, serif',
                    },
                    {
                      id: 'mono' as AppFontFamily,
                      label: 'Monospace',
                      desc: 'Technical precision',
                      previewStack: '"JetBrains Mono", ui-monospace, Menlo, monospace',
                    },
                  ] as const
                ).map((opt) => {
                  const active = (settings.fontFamily ?? 'system') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateSettings({ fontFamily: opt.id })}
                      className="p-2.5 rounded-xl border text-left transition-colors cursor-pointer"
                      style={{
                        fontFamily: opt.previewStack,
                        backgroundColor: active ? 'var(--nova-primary-container)' : 'var(--nova-bg)',
                        borderColor: active ? 'var(--nova-primary)' : 'var(--nova-border)',
                        color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-text)',
                      }}
                    >
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="text-xs font-semibold">{opt.label}</span>
                        <span className="text-sm font-medium opacity-75">Aa</span>
                      </div>
                      <div className="text-[11px] opacity-80 truncate">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 border-t space-y-4" style={{ borderColor: 'var(--nova-border)' }}>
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
                  className="w-4 h-4 accent-[var(--nova-primary)]"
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
                  className="w-4 h-4 accent-[var(--nova-primary)]"
                />
              </label>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">Text size</span>
                  <span className="text-xs tabular-nums" style={{ color: 'var(--nova-muted)' }}>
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
                  className="w-full accent-[var(--nova-primary)]"
                />
              </div>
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

          {/* Capabilities */}
          <section
            className="p-4 sm:p-5 rounded-2xl border space-y-3"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
            }}
          >
            <h2 className="text-sm font-semibold tracking-wide uppercase" style={{ color: 'var(--nova-text-secondary)' }}>
              What Nova can do
            </h2>
            <div className="space-y-2 text-sm" style={{ color: 'var(--nova-text)' }}>
              <p><span className="font-medium">Agent tools</span> — weather, reminders, recurring routines, morning briefing, full-page web reading, calculator, memory capture, mood logging</p>
              <p><span className="font-medium">Creation</span> — image generation (Imagen), SMS and call drafting with one-tap deep links</p>
              <p><span className="font-medium">Knowledge</span> — web search grounding with citations, document Q&amp;A over your imported files</p>
              <p><span className="font-medium">Automation</span> — routines run server-side even when no device is open; notifications arrive in the app</p>
              <p className="text-xs" style={{ color: 'var(--nova-text-secondary)' }}>
                Just ask in chat — Nova picks the right tool. On Android in offline mode, a smaller on-device toolset (time, calculator, memory) runs locally instead.
              </p>
            </div>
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
                  onClick={async () => {
                    localStorage.clear();
                    await idbClear();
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

            {insights && insights.dailyActivity.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium" style={{ color: 'var(--nova-muted)' }}>
                    14-day message activity
                  </span>
                  <span style={{ color: 'var(--nova-primary)' }}>
                    {insights.dailyActivity.reduce((s, d) => s + d.count, 0)} messages
                  </span>
                </div>
                <div
                  className="p-3 rounded-xl flex items-end gap-1.5 h-24"
                  style={{ backgroundColor: 'var(--nova-bg)' }}
                >
                  {(() => {
                    const maxCount = Math.max(1, ...insights.dailyActivity.map((d) => d.count));
                    return insights.dailyActivity.map((day) => {
                      const pct = day.count > 0 ? Math.max(12, (day.count / maxCount) * 100) : 4;
                      return (
                        <div
                          key={day.date}
                          className="flex-1 h-full flex flex-col justify-end items-center group relative"
                          title={`${day.label}: ${day.count} message${day.count === 1 ? '' : 's'}`}
                        >
                          <div
                            className="w-full rounded-t-md transition-all group-hover:opacity-100"
                            style={{
                              height: `${pct}%`,
                              backgroundColor:
                                day.count > 0 ? 'var(--nova-primary)' : 'var(--nova-border)',
                              opacity: day.count > 0 ? 0.85 : 0.4,
                            }}
                          />
                        </div>
                      );
                    });
                  })()}
                </div>
                <div className="flex justify-between text-[10px]" style={{ color: 'var(--nova-muted)' }}>
                  <span>{insights.dailyActivity[0]?.label}</span>
                  <span>{insights.dailyActivity[6]?.label}</span>
                  <span>{insights.dailyActivity[13]?.label}</span>
                </div>
              </div>
            )}

            {insights && insights.topTools.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-medium" style={{ color: 'var(--nova-muted)' }}>
                  Most-used tools
                </div>
                <div className="space-y-1.5">
                  {(() => {
                    const maxTool = Math.max(1, ...insights.topTools.map((t) => t.count));
                    return insights.topTools.map((t) => (
                      <div key={t.name} className="space-y-0.5">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium">{t.name.replace(/_/g, ' ')}</span>
                          <span style={{ color: 'var(--nova-muted)' }}>{t.count}×</span>
                        </div>
                        <div
                          className="h-2 rounded-full overflow-hidden"
                          style={{ backgroundColor: 'var(--nova-bg)' }}
                        >
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(10, (t.count / maxTool) * 100)}%`,
                              backgroundColor: 'var(--nova-primary)',
                            }}
                          />
                        </div>
                      </div>
                    ));
                  })()}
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
