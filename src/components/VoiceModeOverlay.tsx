import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, PhoneOff, Radio, Volume2, WifiOff } from 'lucide-react';
import type { NovaVoiceName, VoiceEngine } from '../types';
import { NOVA_VOICES, speakWithFallback, stopAllSpeech } from '../services/voice';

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
  onerror: ((e?: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface VoiceModeOverlayProps {
  assistantName: string;
  voiceName: NovaVoiceName;
  voiceEngine: VoiceEngine;
  preferLocalAi: boolean;
  systemInstruction: string;
  isSending: boolean;
  latestAssistantText: string;
  latestAssistantId: string;
  onSendVoiceMessage: (text: string) => void;
  onLogLiveTurn?: (userText: string, assistantText: string) => void;
  onChangeVoice: (voice: NovaVoiceName) => void;
  onClose: () => void;
}

type VoicePhase = 'connecting' | 'listening' | 'thinking' | 'speaking' | 'paused';
type VoiceModeKind = 'live' | 'classic';

function int16ToBase64(pcm16: Int16Array): string {
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToFloat32Pcm(base64: string): Float32Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }
  return float32;
}

export const VoiceModeOverlay: React.FC<VoiceModeOverlayProps> = ({
  assistantName,
  voiceName,
  voiceEngine,
  preferLocalAi,
  systemInstruction,
  isSending,
  latestAssistantText,
  latestAssistantId,
  onSendVoiceMessage,
  onLogLiveTurn,
  onChangeVoice,
  onClose,
}) => {
  const initialOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
  const useCloudLiveByDefault = initialOnline && voiceEngine !== 'local' && !preferLocalAi;
  const [mode, setMode] = useState<VoiceModeKind>(useCloudLiveByDefault ? 'live' : 'classic');
  const [phase, setPhase] = useState<VoicePhase>(useCloudLiveByDefault ? 'connecting' : 'listening');
  const [muted, setMuted] = useState(false);
  const [userCaption, setUserCaption] = useState('');
  const [assistantCaption, setAssistantCaption] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const mutedRef = useRef(false);
  mutedRef.current = muted;

  // Classic turn-based refs
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const lastSpokenIdRef = useRef<string>(latestAssistantId);
  const awaitingReplyRef = useRef(false);
  const closedRef = useRef(false);

  // Live streaming refs
  const wsRef = useRef<WebSocket | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const liveTurnUserRef = useRef('');
  const liveTurnAssistantRef = useRef('');

  const clearScheduledPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current.clear();
    nextPlayTimeRef.current = 0;
  }, []);

  const teardownLive = useCallback(() => {
    clearScheduledPlayback();
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'stop' }));
        }
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
  }, [clearScheduledPlayback]);

  const stopClassic = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    stopAllSpeech();
  }, []);

  const schedulePcm24k = useCallback((base64Pcm: string) => {
    let ctx = outputCtxRef.current;
    if (!ctx) {
      ctx = new AudioContext({ sampleRate: 24000 });
      outputCtxRef.current = ctx;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const samples = base64ToFloat32Pcm(base64Pcm);
    if (samples.length === 0) return;

    const buffer = ctx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now, nextPlayTimeRef.current);
    source.start(startAt);
    nextPlayTimeRef.current = startAt + buffer.duration;

    activeSourcesRef.current.add(source);
    setPhase('speaking');
    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0 && !closedRef.current) {
        setPhase(mutedRef.current ? 'paused' : 'listening');
      }
    };
  }, []);

  // ---- Gemini Live 2-way streaming lifecycle ----
  useEffect(() => {
    if (mode !== 'live') {
      teardownLive();
      return;
    }
    closedRef.current = false;
    stopClassic();
    setPhase('connecting');
    setNotice(null);
    liveTurnUserRef.current = '';
    liveTurnAssistantRef.current = '';

    let cancelled = false;

    const startLive = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        micStreamRef.current = stream;

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live`);
        wsRef.current = ws;

        ws.onopen = () => {
          if (cancelled) return;
          ws.send(
            JSON.stringify({
              type: 'setup',
              voice: voiceName,
              systemInstruction,
            })
          );
        };

        ws.onmessage = (event) => {
          if (cancelled) return;
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          } catch {
            return;
          }

          if (msg.type === 'ready') {
            setPhase(mutedRef.current ? 'paused' : 'listening');
            // Start streaming 16kHz PCM mic frames
            const inputCtx = new AudioContext({ sampleRate: 16000 });
            inputCtxRef.current = inputCtx;
            const source = inputCtx.createMediaStreamSource(stream);
            const processor = inputCtx.createScriptProcessor(4096, 1, 1);
            processorRef.current = processor;

            processor.onaudioprocess = (ev) => {
              if (cancelled || mutedRef.current || ws.readyState !== WebSocket.OPEN) return;
              const float32 = ev.inputBuffer.getChannelData(0);
              const pcm16 = new Int16Array(float32.length);
              for (let i = 0; i < float32.length; i++) {
                const s = Math.max(-1, Math.min(1, float32[i]));
                pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
              }
              ws.send(JSON.stringify({ type: 'audio', data: int16ToBase64(pcm16) }));
            };

            source.connect(processor);
            processor.connect(inputCtx.destination);
          } else if (msg.type === 'audio' && typeof msg.data === 'string') {
            schedulePcm24k(msg.data);
          } else if (msg.type === 'inputTranscript' && typeof msg.text === 'string') {
            liveTurnUserRef.current = (liveTurnUserRef.current + msg.text).trim();
            setUserCaption(liveTurnUserRef.current);
          } else if (msg.type === 'outputTranscript' && typeof msg.text === 'string') {
            liveTurnAssistantRef.current = (liveTurnAssistantRef.current + msg.text).trim();
            setAssistantCaption(liveTurnAssistantRef.current);
          } else if (msg.type === 'interrupted') {
            clearScheduledPlayback();
            setPhase(mutedRef.current ? 'paused' : 'listening');
          } else if (msg.type === 'turnComplete') {
            const u = liveTurnUserRef.current.trim();
            const a = liveTurnAssistantRef.current.trim();
            if ((u || a) && onLogLiveTurn) {
              onLogLiveTurn(u || '(Voice)', a || '(Spoken reply)');
            }
            liveTurnUserRef.current = '';
            liveTurnAssistantRef.current = '';
          } else if (msg.type === 'error') {
            setNotice(
              `${String(msg.error || 'Live voice unavailable')} — switched to Local/Turn-based voice mode.`
            );
            setMode('classic');
          }
        };

        ws.onerror = () => {
          if (!cancelled) {
            setNotice('Live voice offline — switched to Local/Turn-based voice mode.');
            setMode('classic');
          }
        };

        ws.onclose = () => {
          if (!cancelled && mode === 'live') {
            setPhase('paused');
          }
        };
      } catch (err) {
        if (!cancelled) {
          setNotice(
            err instanceof Error
              ? `${err.message} — switched to Local/Turn-based voice mode.`
              : 'Microphone or Live connection unavailable — switched to Local mode.'
          );
          setMode('classic');
        }
      }
    };

    void startLive();

    return () => {
      cancelled = true;
      teardownLive();
    };
  }, [mode, voiceName, systemInstruction, teardownLive, stopClassic, schedulePcm24k, clearScheduledPlayback, onLogLiveTurn]);

  // ---- Classic Turn-based (Local-first) lifecycle ----
  const startClassicListening = useCallback(() => {
    if (closedRef.current || mutedRef.current || mode !== 'classic') return;

    const Ctor =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;

    if (typeof Ctor !== 'function') {
      setNotice('Browser speech recognition is unavailable here. Use Live mode when online.');
      setPhase('paused');
      return;
    }

    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }

    const rec = new (Ctor as new () => SpeechRecognitionLike)();
    rec.lang = navigator.language || 'en-US';
    rec.interimResults = true;
    rec.continuous = false;

    let finalSpoken = '';
    rec.onresult = (event) => {
      let combined = '';
      for (let i = 0; i < event.results.length; i++) {
        combined += event.results[i][0].transcript;
      }
      finalSpoken = combined.trim();
      setUserCaption(finalSpoken);
    };

    rec.onerror = (ev) => {
      if (ev?.error === 'not-allowed') {
        setNotice('Microphone permission was denied.');
        setPhase('paused');
        setMuted(true);
      }
    };

    rec.onend = () => {
      if (closedRef.current || mutedRef.current || mode !== 'classic') return;
      if (finalSpoken) {
        awaitingReplyRef.current = true;
        setPhase('thinking');
        onSendVoiceMessage(finalSpoken);
      } else {
        window.setTimeout(() => {
          if (!closedRef.current && !mutedRef.current && !awaitingReplyRef.current && mode === 'classic') {
            startClassicListening();
          }
        }, 350);
      }
    };

    recognitionRef.current = rec;
    setPhase('listening');
    try {
      rec.start();
    } catch {
      setPhase('paused');
    }
  }, [mode, onSendVoiceMessage]);

  useEffect(() => {
    if (mode !== 'classic') {
      stopClassic();
      return;
    }
    if (!muted) {
      startClassicListening();
    }
    return () => stopClassic();
  }, [mode, muted, startClassicListening, stopClassic]);

  useEffect(() => {
    if (mode !== 'classic') return;
    if (isSending) {
      if (awaitingReplyRef.current) setPhase('thinking');
      return;
    }
    if (!awaitingReplyRef.current) return;
    if (!latestAssistantId || latestAssistantId === lastSpokenIdRef.current) return;

    lastSpokenIdRef.current = latestAssistantId;
    awaitingReplyRef.current = false;
    setAssistantCaption(latestAssistantText);

    if (!latestAssistantText.trim()) {
      startClassicListening();
      return;
    }

    setPhase('speaking');
    void speakWithFallback(latestAssistantText, {
      voiceEngine,
      voiceName,
      onStart: () => setPhase('speaking'),
      onEnd: () => {
        if (!closedRef.current && !mutedRef.current && mode === 'classic') {
          startClassicListening();
        }
      },
    });
  }, [mode, isSending, latestAssistantId, latestAssistantText, voiceEngine, voiceName, startClassicListening]);

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (next) {
      setPhase('paused');
      if (mode === 'classic') {
        stopClassic();
      } else {
        clearScheduledPlayback();
      }
    } else {
      setPhase('listening');
      if (mode === 'classic') {
        startClassicListening();
      }
    }
  };

  const handleHangUp = () => {
    closedRef.current = true;
    teardownLive();
    stopClassic();
    onClose();
  };

  const statusLabel =
    phase === 'connecting'
      ? 'Connecting Live audio…'
      : phase === 'listening'
        ? mode === 'live'
          ? 'Live — speak naturally, interrupt anytime'
          : 'Listening…'
        : phase === 'thinking'
          ? `${assistantName} is thinking…`
          : phase === 'speaking'
            ? `${assistantName} is speaking…`
            : 'Microphone muted';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-between p-6 text-white select-none"
      style={{
        background:
          'radial-gradient(circle at 50% 35%, #006a60 0%, #0d2623 60%, #091311 100%)',
      }}
      role="dialog"
      aria-label="Voice mode"
    >
      {/* Top Bar: Mode switcher + Voice Picker */}
      <div className="w-full max-w-lg flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold tracking-wide opacity-95">
              {assistantName} Voice
            </span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/15 font-medium">
              {voiceName}
            </span>
          </div>

          <div className="inline-flex p-0.5 rounded-full bg-white/10 text-xs">
            <button
              type="button"
              onClick={() => setMode('live')}
              className={`px-3 py-1 rounded-full inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                mode === 'live' ? 'bg-white text-teal-950 font-semibold' : 'text-white/80'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              <span>Gemini Live</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('classic')}
              className={`px-3 py-1 rounded-full inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                mode === 'classic' ? 'bg-white text-teal-950 font-semibold' : 'text-white/80'
              }`}
            >
              <WifiOff className="w-3.5 h-3.5" />
              <span>Local / Turn</span>
            </button>
          </div>
        </div>

        {/* Quick Voice Picker */}
        <div className="flex items-center justify-center gap-1.5 flex-wrap">
          {NOVA_VOICES.map((v) => {
            const active = v.id === voiceName;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => onChangeVoice(v.id)}
                className={`px-2.5 py-1 rounded-full text-xs transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-300 text-teal-950 font-semibold'
                    : 'bg-white/10 text-white/80 hover:bg-white/20'
                }`}
                title={v.description}
              >
                {v.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Pulsing Orb + Live Transcripts */}
      <div className="flex flex-col items-center gap-6 text-center max-w-md w-full">
        <div className="relative flex items-center justify-center">
          <div
            className={`w-44 h-44 rounded-full transition-all duration-500 ${
              phase === 'listening'
                ? 'scale-105 bg-teal-300/20 animate-pulse'
                : phase === 'speaking'
                  ? 'scale-110 bg-emerald-300/30 animate-ping'
                  : phase === 'thinking' || phase === 'connecting'
                    ? 'scale-95 bg-teal-400/20 animate-pulse'
                    : 'scale-90 bg-white/10'
            }`}
          />
          <div
            className="absolute w-28 h-28 rounded-full flex items-center justify-center shadow-2xl"
            style={{
              background:
                phase === 'speaking'
                  ? 'linear-gradient(135deg, #5eead4, #0d9488)'
                  : phase === 'paused'
                    ? 'rgba(255,255,255,0.16)'
                    : 'linear-gradient(135deg, #2dd4bf, #006a60)',
            }}
          >
            {phase === 'speaking' ? (
              <Volume2 className="w-11 h-11 text-white" />
            ) : muted ? (
              <MicOff className="w-11 h-11 text-white/80" />
            ) : (
              <Mic className="w-11 h-11 text-white" />
            )}
          </div>
        </div>

        <div className="space-y-2.5 min-h-[104px] px-2">
          <div className="text-lg font-semibold">{statusLabel}</div>
          {userCaption && (
            <p className="text-sm text-teal-100/95 leading-snug line-clamp-2">
              &ldquo;{userCaption}&rdquo;
            </p>
          )}
          {assistantCaption && (
            <p className="text-xs text-white/80 leading-relaxed line-clamp-3">
              {assistantCaption}
            </p>
          )}
          {notice && (
            <p className="text-xs text-amber-200 bg-black/25 px-3 py-1.5 rounded-xl">
              {notice}
            </p>
          )}
        </div>
      </div>

      {/* Bottom Controls */}
      <div className="flex items-center gap-6 pb-4">
        <button
          type="button"
          onClick={handleToggleMute}
          className="w-14 h-14 rounded-full flex items-center justify-center bg-white/15 hover:bg-white/25 transition-colors cursor-pointer"
          title={muted ? 'Unmute microphone' : 'Mute microphone'}
        >
          {muted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
        </button>

        <button
          type="button"
          onClick={handleHangUp}
          className="w-16 h-16 rounded-full flex items-center justify-center bg-red-600 hover:bg-red-500 shadow-lg transition-colors cursor-pointer"
          title="End voice session"
        >
          <PhoneOff className="w-7 h-7" />
        </button>
      </div>
    </div>
  );
};
