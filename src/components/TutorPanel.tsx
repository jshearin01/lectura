import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Camera,
  CameraOff,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  History,
  MessageSquare,
  Mic,
  MicOff,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AgUiWidget,
  GroundingSource,
  InteractionMode,
  LectureRecord,
  LocalLlmConfig,
  QaMessage,
  QaThreadRecord,
  SpoilerMode,
  TutorStyle,
} from '../types';
import type { CapturedVideoFrame } from '../lib/mediaUtils';
import { formatTime } from '../lib/transcriptParser';
import {
  AG_UI_TOOL_LABELS,
  AgUiTutorError,
  runCloudAgUiTutor,
  runOfflineAgUiTutor,
} from '../lib/agUiClient';
import {
  GeminiLiveVoiceEngine,
  type LiveSessionContext,
  type LiveStatus,
} from '../lib/liveAudioEngine';
import { RichMarkdown } from './RichMarkdown';
import { AgUiWidgetRenderer } from './AgUiWidgetRenderer';

export interface TutorPanelHandle {
  focusComposer: () => void;
  setDraft: (text: string) => void;
  askQuestion: (text: string) => Promise<void>;
  setPanelTab: (tab: 'active' | 'history') => void;
  toggleHistoryTab: () => 'active' | 'history';
  startLiveVoice: () => Promise<void>;
  stopLiveVoice: () => Promise<void>;
  toggleLiveMute: () => boolean;
  stopAudio: () => Promise<void>;
  speakMessage: (idOrIndex?: string | number) => Promise<boolean>;
  refreshVideoFrame: () => void;
  doneAndResume: () => Promise<void>;
  dismissLightbox: () => boolean;
  getState: () => {
    panelTab: 'active' | 'history';
    isSendingChat: boolean;
    speakingMsgId: string | null;
    liveStatus: LiveStatus;
    liveMuted: boolean;
    isFrameLightboxOpen: boolean;
  };
}

interface TutorPanelProps {
  lecture: LectureRecord;
  isVideo: boolean;
  isFullscreen?: boolean;
  isTutorResized?: boolean;
  isResizingTutor?: boolean;
  onStartTutorResize?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onTutorResizeKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  onResetTutorWidth?: () => void;
  includeVideoFrame: boolean;
  capturedFrame: CapturedVideoFrame | null;
  currentTimeSec: number;
  currentSentenceIndex: number;
  isLecturePlaying: boolean;
  isSignedIn: boolean;
  isOfflineMode: boolean;
  isLocalLibraryMode: boolean;
  localLlmConfig: LocalLlmConfig;
  localLlmProxyAvailable: boolean;
  serverAiConfigured: boolean;
  clientApiKey: string;
  onOpenApiKey: () => void;
  spoilerMode: SpoilerMode;
  tutorStyle: TutorStyle;
  interactionMode: InteractionMode;
  webSearchEnabled: boolean;
  tutorVoiceEnabled: boolean;
  activeMessages: QaMessage[];
  activeThreadId: string | null;
  activeThreadSaved: boolean;
  threads: QaThreadRecord[];
  isInterruptOpen: boolean;
  liveAutoStartNonce: number;
  onSpoilerModeChange: (mode: SpoilerMode) => void;
  onTutorStyleChange: (style: TutorStyle) => void;
  onInteractionModeChange: (mode: InteractionMode) => void;
  onWebSearchEnabledChange: (enabled: boolean) => void;
  onTutorVoiceEnabledChange: (enabled: boolean) => void;
  onIncludeVideoFrameChange: (enabled: boolean) => void;
  onCaptureVideoFrame: () => CapturedVideoFrame | null;
  onCloseFullscreenTutor?: () => void;
  onLiveActiveChange: (active: boolean) => void;
  onPauseLecture: () => void;
  onResumeLecture: () => void;
  onJumpToSentence?: (sentenceIndex: number) => void;
  onAppendMessages: (msgs: QaMessage[], mode: InteractionMode) => Promise<void>;
  onSaveCurrentThread: () => Promise<void>;
  onStartFreshThread: () => void;
  onSelectThread: (thread: QaThreadRecord) => void;
  onDeleteThread: (threadId: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

const AUDIO_STARTER_PROMPTS = [
  'Explain what was just said in plain English',
  'Give me a concrete real-world example',
  'How does this connect to earlier points?',
  'Quiz me on what I just heard',
];

const VIDEO_STARTER_PROMPTS = [
  "Explain what's on screen right now",
  'Walk through the diagram or equation shown',
  'Explain what was just said in plain English',
  'How does this connect to earlier points?',
];

export const TutorPanel = forwardRef<TutorPanelHandle, TutorPanelProps>(({
  lecture,
  isVideo,
  isFullscreen = false,
  isTutorResized = false,
  isResizingTutor = false,
  onStartTutorResize,
  onTutorResizeKeyDown,
  onResetTutorWidth,
  includeVideoFrame,
  capturedFrame,
  currentTimeSec,
  currentSentenceIndex,
  isLecturePlaying,
  isSignedIn,
  isOfflineMode,
  isLocalLibraryMode,
  localLlmConfig,
  localLlmProxyAvailable,
  serverAiConfigured,
  clientApiKey,
  onOpenApiKey,
  spoilerMode,
  tutorStyle,
  interactionMode,
  webSearchEnabled,
  tutorVoiceEnabled,
  activeMessages,
  activeThreadId,
  activeThreadSaved,
  threads,
  isInterruptOpen,
  liveAutoStartNonce,
  onSpoilerModeChange,
  onTutorStyleChange,
  onInteractionModeChange,
  onWebSearchEnabledChange,
  onTutorVoiceEnabledChange,
  onIncludeVideoFrameChange,
  onCaptureVideoFrame,
  onCloseFullscreenTutor,
  onLiveActiveChange,
  onPauseLecture,
  onResumeLecture,
  onJumpToSentence,
  onAppendMessages,
  onSaveCurrentThread,
  onStartFreshThread,
  onSelectThread,
  onDeleteThread,
  onNotify,
}, ref) => {
  const [panelTab, setPanelTab] = useState<'active' | 'history'>('active');
  const [showMobileTune, setShowMobileTune] = useState(false);
  const [isFrameLightboxOpen, setIsFrameLightboxOpen] = useState(false);
  const [draftInput, setDraftInput] = useState('');
  const [isSendingChat, setIsSendingChat] = useState(false);
  const [pendingUserQuestion, setPendingUserQuestion] = useState('');
  const [localStreamDraft, setLocalStreamDraft] = useState('');
  const [streamWidgets, setStreamWidgets] = useState<AgUiWidget[]>([]);
  const [activeToolName, setActiveToolName] = useState<string | null>(null);
  const [localIsThinking, setLocalIsThinking] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [isTranscribingVoice, setIsTranscribingVoice] = useState(false);
  const [liveStatus, setLiveStatus] = useState<LiveStatus>('idle');
  const [liveMuted, setLiveMuted] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveInputDraft, setLiveInputDraft] = useState('');
  const [liveOutputDraft, setLiveOutputDraft] = useState('');
  const [audioLevels, setAudioLevels] = useState({ input: 0, output: 0 });

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const tutorVoiceEnabledRef = useRef(tutorVoiceEnabled);
  tutorVoiceEnabledRef.current = tutorVoiceEnabled;
  const ttsTokenRef = useRef(0);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsUrlRef = useRef<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const liveEngineRef = useRef<GeminiLiveVoiceEngine | null>(null);
  const liveInputAccRef = useRef('');
  const liveOutputAccRef = useRef('');
  const liveSourcesRef = useRef<GroundingSource[]>([]);
  const liveResumptionRef = useRef<{ key: string; handle: string; updatedAt: number } | null>(null);
  const prevAutoStartNonceRef = useRef(liveAutoStartNonce);
  const localChatAbortRef = useRef<AbortController | null>(null);
  const localStreamLatestRef = useRef('');
  const streamWidgetsRef = useRef<AgUiWidget[]>([]);
  const visionFallbackNotifiedModelRef = useRef('');

  const effectiveInteractionMode: InteractionMode = isOfflineMode ? 'chat' : interactionMode;
  const effectiveWebSearch = isOfflineMode ? false : webSearchEnabled;

  const currentSentence = lecture.sentences[currentSentenceIndex] || null;
  const isLiveRunning =
    !isOfflineMode &&
    (liveStatus === 'connecting' ||
      liveStatus === 'reconnecting' ||
      liveStatus === 'listening' ||
      liveStatus === 'speaking');
  const aiReady = isOfflineMode
    ? Boolean(localLlmConfig.baseUrl.trim() && localLlmConfig.model.trim())
    : serverAiConfigured || Boolean(clientApiKey);

  const priorThreadsSummary = threads
    .slice(0, 6)
    .map((t) => `- At Sentence #${t.anchorSentenceIndex + 1} (${formatTime(t.anchorTimeSec)}): "${t.title}"`)
    .join('\n');

  const sessionScopeKey = `${lecture.id}:${spoilerMode}:${tutorStyle}:${effectiveWebSearch ? '1' : '0'}`;
  const prevThreadIdRef = useRef<string | null>(activeThreadId);

  useEffect(() => {
    if (prevThreadIdRef.current !== activeThreadId) {
      const wasDraftPromoted = prevThreadIdRef.current === null && activeThreadId !== null && isLiveRunning;
      prevThreadIdRef.current = activeThreadId;
      if (!wasDraftPromoted) {
        liveResumptionRef.current = null;
      }
    }
  }, [activeThreadId, isLiveRunning]);

  // Keep fresh refs so long-lived Live Voice callbacks & auto-reconnects never use stale closures
  const latestPropsRef = useRef({
    lecture,
    isVideo,
    includeVideoFrame,
    capturedFrame,
    currentTimeSec,
    currentSentenceIndex,
    spoilerMode,
    tutorStyle,
    webSearchEnabled: effectiveWebSearch,
    activeMessages,
    priorThreadsSummary,
    clientApiKey,
    sessionScopeKey,
    onCaptureVideoFrame,
    onAppendMessages,
  });
  latestPropsRef.current = {
    lecture,
    isVideo,
    includeVideoFrame,
    capturedFrame,
    currentTimeSec,
    currentSentenceIndex,
    spoilerMode,
    tutorStyle,
    webSearchEnabled: effectiveWebSearch,
    activeMessages,
    priorThreadsSummary,
    clientApiKey,
    sessionScopeKey,
    onCaptureVideoFrame,
    onAppendMessages,
  };

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [
    activeMessages.length,
    liveInputDraft,
    liveOutputDraft,
    localStreamDraft,
    streamWidgets.length,
    activeToolName,
    pendingUserQuestion,
    isSendingChat,
  ]);

  useEffect(() => {
    onLiveActiveChange(isLiveRunning);
  }, [isLiveRunning, onLiveActiveChange]);

  // Clean up voice & streaming resources on unmount or lecture change
  useEffect(() => {
    liveResumptionRef.current = null;
    return () => {
      liveEngineRef.current?.stop(false);
      localChatAbortRef.current?.abort();
      localChatAbortRef.current = null;
      stopTtsPlayback();
    };
  }, [lecture.id]);

  // Immediately stop Live Voice, TTS, and voice recording if user switches to 100% Offline text-only mode
  useEffect(() => {
    if (!isOfflineMode) return;
    if (liveEngineRef.current) {
      liveEngineRef.current.stop(true);
      liveEngineRef.current = null;
    }
    setLiveStatus('idle');
    setLiveMuted(false);
    setLiveError(null);
    setLiveInputDraft('');
    setLiveOutputDraft('');
    if (speechRecRef.current) {
      speechRecRef.current.stop();
      speechRecRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecordingVoice(false);
    stopTtsPlayback();
  }, [isOfflineMode]);

  // Auto-start Live Voice if parent triggered Pause & Ask while in Live mode (Cloud mode only)
  useEffect(() => {
    if (liveAutoStartNonce > prevAutoStartNonceRef.current) {
      prevAutoStartNonceRef.current = liveAutoStartNonce;
      setPanelTab('active');
      if (
        !isOfflineMode &&
        tutorVoiceEnabledRef.current &&
        effectiveInteractionMode === 'live' &&
        !isLiveRunning &&
        aiReady
      ) {
        void startLiveVoice();
      }
    }
  }, [liveAutoStartNonce]);

  // If the viewer seeks to a new video frame while a Live Voice call is active, push it seamlessly
  useEffect(() => {
    if (isVideo && includeVideoFrame && isLiveRunning && capturedFrame && liveEngineRef.current) {
      liveEngineRef.current.sendVideoFrame(capturedFrame.base64, capturedFrame.mimeType);
    }
  }, [capturedFrame?.capturedAtSec, isVideo, includeVideoFrame, isLiveRunning]);

  const stopTtsPlayback = useCallback(() => {
    // Invalidate any in-flight /api/tts request, blob decode, or audio.play() promise
    ttsTokenRef.current += 1;
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (ttsAudioRef.current) {
      try {
        ttsAudioRef.current.onended = null;
        ttsAudioRef.current.onerror = null;
        ttsAudioRef.current.pause();
        ttsAudioRef.current.currentTime = 0;
        ttsAudioRef.current.src = '';
      } catch {
        // ignore
      }
      ttsAudioRef.current = null;
    }
    if (ttsUrlRef.current) {
      URL.revokeObjectURL(ttsUrlRef.current);
      ttsUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setSpeakingMsgId(null);
  }, []);

  // Immediately stop any active TTS or Live Voice whenever tutor voice is disabled
  useEffect(() => {
    if (!tutorVoiceEnabled) {
      stopTtsPlayback();
      if (liveEngineRef.current) {
        void stopLiveVoice();
      }
    }
  }, [tutorVoiceEnabled, stopTtsPlayback]);

  const speakText = async (text: string, msgId: string) => {
    stopTtsPlayback();
    const token = ttsTokenRef.current;
    const controller = new AbortController();
    ttsAbortRef.current = controller;
    setSpeakingMsgId(msgId);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (clientApiKey) headers['x-gemini-api-key'] = clientApiKey;
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers,
        body: JSON.stringify({ text, voiceName: 'Aoede' }),
        signal: controller.signal,
      });
      if (ttsTokenRef.current !== token) return;
      if (!resp.ok) throw new Error('TTS fallback');
      const blob = await resp.blob();
      if (ttsTokenRef.current !== token) return;

      const url = URL.createObjectURL(blob);
      if (ttsTokenRef.current !== token) {
        URL.revokeObjectURL(url);
        return;
      }
      ttsUrlRef.current = url;
      const audio = new Audio(url);
      ttsAudioRef.current = audio;
      audio.onended = () => {
        if (ttsTokenRef.current === token) {
          setSpeakingMsgId(null);
        }
      };
      audio.onerror = () => {
        if (ttsTokenRef.current === token) {
          setSpeakingMsgId(null);
        }
      };
      await audio.play();
      if (ttsTokenRef.current !== token) {
        audio.pause();
        audio.src = '';
        URL.revokeObjectURL(url);
      }
    } catch (err: unknown) {
      // Never fall back to browser speechSynthesis if the user stopped or disabled playback
      if (
        ttsTokenRef.current !== token ||
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }
      // Graceful browser speechSynthesis fallback
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const clean = text.replace(/```[\s\S]*?```/g, ' ').replace(/[*_#`~>]/g, '');
        const utter = new SpeechSynthesisUtterance(clean);
        utter.rate = 1.03;
        utter.onend = () => {
          if (ttsTokenRef.current === token) setSpeakingMsgId(null);
        };
        utter.onerror = () => {
          if (ttsTokenRef.current === token) setSpeakingMsgId(null);
        };
        if (ttsTokenRef.current === token) {
          window.speechSynthesis.speak(utter);
        }
      } else if (ttsTokenRef.current === token) {
        setSpeakingMsgId(null);
      }
    } finally {
      if (ttsAbortRef.current === controller) {
        ttsAbortRef.current = null;
      }
    }
  };

  const flushLiveTurnToThread = async () => {
    const userText = liveInputAccRef.current.trim();
    const assistantText = liveOutputAccRef.current.trim();
    const sources = liveSourcesRef.current.slice(0, 5);
    liveInputAccRef.current = '';
    liveOutputAccRef.current = '';
    liveSourcesRef.current = [];
    setLiveInputDraft('');
    setLiveOutputDraft('');

    const batch: QaMessage[] = [];
    const now = Date.now();
    if (userText) {
      batch.push({
        id: `u-${now}`,
        role: 'user',
        text: userText,
        mode: 'live',
        createdAt: now,
      });
    }
    if (assistantText) {
      batch.push({
        id: `a-${now + 1}`,
        role: 'assistant',
        text: assistantText,
        mode: 'live',
        createdAt: now + 1,
        ...(sources.length > 0 ? { sources } : {}),
      });
    }
    if (batch.length > 0) {
      await latestPropsRef.current.onAppendMessages(batch, 'live');
    }
  };

  const buildLiveSessionContext = (): LiveSessionContext => {
    const cur = latestPropsRef.current;
    const activeFrame =
      cur.isVideo && cur.includeVideoFrame
        ? cur.onCaptureVideoFrame() || cur.capturedFrame
        : null;

    // Reuse cached Gemini resumption handle if it belongs to this same thread/settings
    // and is fresh (within 9 minutes). Otherwise fall back cleanly to full messages history.
    const cached = liveResumptionRef.current;
    const isFreshHandle =
      cached &&
      cached.key === cur.sessionScopeKey &&
      Date.now() - cached.updatedAt < 9 * 60 * 1000;

    return {
      lectureTitle: cur.lecture.title,
      speaker: cur.lecture.speaker,
      sentences: cur.lecture.sentences,
      currentSentenceIndex: cur.currentSentenceIndex,
      currentTimeSec: cur.currentTimeSec,
      spoilerMode: cur.spoilerMode,
      tutorStyle: cur.tutorStyle,
      webSearchEnabled: cur.webSearchEnabled,
      isVideo: cur.isVideo,
      frameImage: activeFrame ? { data: activeFrame.base64, mimeType: activeFrame.mimeType } : null,
      priorThreadsSummary: cur.priorThreadsSummary,
      messages: cur.activeMessages.slice(-20).map((m) => ({
        role: m.role,
        text: m.text,
      })),
      resumptionHandle: isFreshHandle ? cached.handle : null,
      voiceName: 'Aoede',
      apiKey: cur.clientApiKey || undefined,
    };
  };

  const startLiveVoice = async () => {
    if (!aiReady) {
      onOpenApiKey();
      return;
    }
    setLiveError(null);
    stopTtsPlayback();
    onPauseLecture();
    setPanelTab('active');
    setLiveMuted(false);

    liveInputAccRef.current = '';
    liveOutputAccRef.current = '';
    liveSourcesRef.current = [];
    setLiveInputDraft('');
    setLiveOutputDraft('');

    const engine = new GeminiLiveVoiceEngine({
      onStatusChange: (status) => {
        setLiveStatus(status);
        if (status === 'listening' || status === 'speaking') {
          setLiveError(null);
        }
      },
      onSessionResumption: (handle) => {
        if (handle) {
          liveResumptionRef.current = {
            key: latestPropsRef.current.sessionScopeKey,
            handle,
            updatedAt: Date.now(),
          };
        } else {
          liveResumptionRef.current = null;
        }
      },
      onReconnecting: () => {
        if (liveInputAccRef.current.trim() || liveOutputAccRef.current.trim()) {
          void flushLiveTurnToThread();
        }
      },
      onInputTranscript: (delta) => {
        liveInputAccRef.current += delta;
        setLiveInputDraft(liveInputAccRef.current);
      },
      onOutputTranscript: (delta) => {
        liveOutputAccRef.current += delta;
        setLiveOutputDraft(liveOutputAccRef.current);
      },
      onGroundingSources: (sources) => {
        const merged = [...liveSourcesRef.current];
        const seen = new Set(merged.map((s) => s.uri));
        for (const s of sources) {
          if (!seen.has(s.uri)) {
            seen.add(s.uri);
            merged.push(s);
          }
        }
        liveSourcesRef.current = merged.slice(0, 5);
      },
      onTurnComplete: () => {
        void flushLiveTurnToThread();
      },
      onInterrupted: () => {
        if (liveOutputAccRef.current.trim()) {
          void flushLiveTurnToThread();
        }
      },
      onLevelChange: (input, output) => {
        setAudioLevels({ input, output });
      },
      onError: (msg) => {
        if (liveInputAccRef.current.trim() || liveOutputAccRef.current.trim()) {
          void flushLiveTurnToThread();
        }
        setLiveError(msg);
        setLiveStatus('error');
      },
      onClosed: (reason) => {
        void flushLiveTurnToThread();
        if (reason && reason !== 'Session ended') {
          setLiveError(reason);
        }
        setLiveStatus('idle');
      },
    });

    liveEngineRef.current = engine;
    await engine.start(() => buildLiveSessionContext());
  };

  const stopLiveVoice = async () => {
    const engine = liveEngineRef.current;
    liveEngineRef.current = null;
    engine?.stop(true);
    setLiveMuted(false);
    setLiveStatus('idle');
    await flushLiveTurnToThread();
  };

  const handleSetTutorVoiceEnabled = (enabled: boolean) => {
    tutorVoiceEnabledRef.current = enabled;
    if (!enabled) {
      stopTtsPlayback();
      if (liveEngineRef.current) {
        void stopLiveVoice();
      }
    }
    onTutorVoiceEnabledChange(enabled);
  };

  const handleToggleLiveMute = () => {
    const next = !liveMuted;
    setLiveMuted(next);
    liveEngineRef.current?.setMuted(next);
  };

  const handleToggleWebSearch = () => {
    const next = !webSearchEnabled;
    onWebSearchEnabledChange(next);
    if (isLiveRunning) {
      onNotify(
        next
          ? 'Web Search enabled — restart Live Voice to activate it in this call.'
          : 'Web Search turned off — restart Live Voice to apply to this call.'
      );
    }
  };

  const handleToggleVideoFrame = () => {
    const next = !includeVideoFrame;
    onIncludeVideoFrameChange(next);
    if (next) {
      const fresh = onCaptureVideoFrame();
      if (fresh && isLiveRunning && liveEngineRef.current) {
        liveEngineRef.current.sendVideoFrame(fresh.base64, fresh.mimeType);
        onNotify('Shared current video frame with your live tutor.');
      }
    }
  };

  const handleRefreshVideoFrame = () => {
    const fresh = onCaptureVideoFrame();
    if (!fresh) {
      onNotify('Video frame not ready yet — play or seek the video first.');
      return;
    }
    if (isLiveRunning && liveEngineRef.current) {
      liveEngineRef.current.sendVideoFrame(fresh.base64, fresh.mimeType);
      onNotify(`Updated live tutor with frame at ${formatTime(fresh.capturedAtSec)}.`);
    } else {
      onNotify(`Captured frame at ${formatTime(fresh.capturedAtSec)}.`);
    }
  };

  const stopLocalGeneration = () => {
    localChatAbortRef.current?.abort();
  };

  const sendChatQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || isSendingChat) return;

    if (!aiReady) {
      onOpenApiKey();
      return;
    }

    onPauseLecture();
    stopTtsPlayback();
    setDraftInput('');

    const activeFrame =
      isVideo && includeVideoFrame ? onCaptureVideoFrame() || capturedFrame : null;

    if (!isOfflineMode && effectiveInteractionMode === 'live' && isLiveRunning && liveEngineRef.current) {
      if (activeFrame) {
        liveEngineRef.current.sendVideoFrame(activeFrame.base64, activeFrame.mimeType);
      }
      liveInputAccRef.current = trimmed;
      setLiveInputDraft(trimmed);
      liveEngineRef.current.sendText(trimmed);
      return;
    }

    setIsSendingChat(true);
    setPendingUserQuestion(trimmed);
    setLocalStreamDraft('');
    setStreamWidgets([]);
    setActiveToolName(null);
    setLocalIsThinking(false);
    localStreamLatestRef.current = '';
    streamWidgetsRef.current = [];

    const userMsg: QaMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
      mode: 'chat',
      createdAt: Date.now(),
    };

    localChatAbortRef.current?.abort();
    const controller = new AbortController();
    localChatAbortRef.current = controller;

    const agUiThreadId = activeThreadId || `draft-${lecture.id}-${currentSentenceIndex}`;

    const agUiCallbacks = {
      onTextUpdate: (fullText: string, isThinking?: boolean) => {
        localStreamLatestRef.current = fullText;
        setLocalStreamDraft(fullText);
        setLocalIsThinking(Boolean(isThinking));
      },
      onWidget: (widget: AgUiWidget) => {
        streamWidgetsRef.current = [...streamWidgetsRef.current, widget];
        setStreamWidgets(streamWidgetsRef.current);
      },
      onActiveToolChange: (toolName: string | null) => {
        setActiveToolName(toolName);
      },
    };

    const clearStreamingUi = () => {
      setPendingUserQuestion('');
      setLocalStreamDraft('');
      setStreamWidgets([]);
      setActiveToolName(null);
      setLocalIsThinking(false);
      setIsSendingChat(false);
    };

    try {
      const result = isOfflineMode
        ? await runOfflineAgUiTutor(
            {
              threadId: agUiThreadId,
              config: localLlmConfig,
              useLocalProxy: localLlmProxyAvailable,
              lectureTitle: lecture.title,
              speaker: lecture.speaker,
              sentences: lecture.sentences,
              currentSentenceIndex,
              currentTimeSec,
              spoilerMode,
              tutorStyle,
              isVideo,
              frameImage: activeFrame
                ? { data: activeFrame.base64, mimeType: activeFrame.mimeType }
                : null,
              priorThreadsSummary,
              messages: activeMessages,
              userMessage: trimmed,
              abortController: controller,
            },
            agUiCallbacks
          )
        : await runCloudAgUiTutor(
            {
              threadId: agUiThreadId,
              userApiKey: clientApiKey || undefined,
              lectureTitle: lecture.title,
              speaker: lecture.speaker,
              sentences: lecture.sentences,
              currentSentenceIndex,
              currentTimeSec,
              spoilerMode,
              tutorStyle,
              webSearchEnabled: effectiveWebSearch,
              isVideo,
              frameImage: activeFrame
                ? { data: activeFrame.base64, mimeType: activeFrame.mimeType }
                : null,
              priorThreadsSummary,
              messages: activeMessages,
              userMessage: trimmed,
              abortController: controller,
            },
            agUiCallbacks
          );

      const finalText = result.reply.trim();
      const finalWidgets = result.widgets;
      const finalSources = result.sources;

      if (!finalText && finalWidgets.length === 0) {
        clearStreamingUi();
        return;
      }

      const assistantTs = Math.max(Date.now(), userMsg.createdAt + 1);
      const assistantMsg: QaMessage = {
        id: `a-${assistantTs}`,
        role: 'assistant',
        text: finalText,
        mode: 'chat',
        createdAt: assistantTs,
        ...(finalSources.length > 0 ? { sources: finalSources } : {}),
        ...(finalWidgets.length > 0 ? { widgets: finalWidgets } : {}),
      };

      // Clear pending user bubble & streaming state synchronously before appending so React batches
      // the swap atomically and the tutor reply never appears above a duplicate pending user bubble.
      clearStreamingUi();

      const appendPromise = onAppendMessages([userMsg, assistantMsg], 'chat');

      if (!isOfflineMode && tutorVoiceEnabledRef.current && assistantMsg.text.trim()) {
        void speakText(assistantMsg.text, assistantMsg.id);
      }

      await appendPromise;

      if (
        isOfflineMode &&
        result.visionFallbackUsed &&
        visionFallbackNotifiedModelRef.current !== localLlmConfig.model
      ) {
        visionFallbackNotifiedModelRef.current = localLlmConfig.model;
        onNotify(
          'This local model is text-only — answered using the transcript. Toggle Screen: Off to skip frame capture.'
        );
      }
    } catch (err: unknown) {
      if (err instanceof AgUiTutorError && err.needsApiKey) {
        onOpenApiKey();
      }
      if (controller.signal.aborted) {
        const partialText = localStreamLatestRef.current.trim();
        const partialWidgets = streamWidgetsRef.current;
        if (partialText || partialWidgets.length > 0) {
          const partialTs = Math.max(Date.now(), userMsg.createdAt + 1);
          const partialMsg: QaMessage = {
            id: `a-${partialTs}`,
            role: 'assistant',
            text: partialText,
            mode: 'chat',
            createdAt: partialTs,
            ...(partialWidgets.length > 0 ? { widgets: partialWidgets } : {}),
          };
          clearStreamingUi();
          await onAppendMessages([userMsg, partialMsg], 'chat');
        }
      } else {
        onNotify(
          err instanceof Error
            ? err.message
            : isOfflineMode
              ? 'Unable to reach your local LLM server.'
              : 'Unable to reach tutor.'
        );
      }
    } finally {
      localChatAbortRef.current = null;
      clearStreamingUi();
    }
  };

  // Turn-based Speech-to-Text (Web Speech API with MediaRecorder -> Gemini fallback)
  const toggleTurnVoiceRecord = async () => {
    if (isRecordingVoice) {
      if (speechRecRef.current) {
        speechRecRef.current.stop();
        speechRecRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setIsRecordingVoice(false);
      return;
    }

    if (!aiReady) {
      onOpenApiKey();
      return;
    }

    onPauseLecture();
    stopTtsPlayback();

    const SpeechRecCtor =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (SpeechRecCtor) {
      try {
        const rec = new SpeechRecCtor() as {
          lang: string;
          interimResults: boolean;
          maxAlternatives: number;
          onresult: (e: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void;
          onerror: () => void;
          onend: () => void;
          start: () => void;
          stop: () => void;
        };
        rec.lang = 'en-US';
        rec.interimResults = true;
        rec.maxAlternatives = 1;

        let finalTranscript = '';
        rec.onresult = (event) => {
          let combined = '';
          for (let i = 0; i < event.results.length; i++) {
            combined += event.results[i][0].transcript;
            if (event.results[i].isFinal) {
              finalTranscript = combined;
            }
          }
          setDraftInput(combined);
        };
        rec.onerror = () => {
          setIsRecordingVoice(false);
          speechRecRef.current = null;
        };
        rec.onend = () => {
          setIsRecordingVoice(false);
          speechRecRef.current = null;
          const spoken = finalTranscript.trim();
          if (spoken) {
            void sendChatQuestion(spoken);
          }
        };

        speechRecRef.current = rec;
        setIsRecordingVoice(true);
        rec.start();
        return;
      } catch {
        // fall back to MediaRecorder
      }
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recordedChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordedChunksRef.current, { type: mimeType || 'audio/webm' });
        if (blob.size < 400) return;
        setIsTranscribingVoice(true);
        try {
          const fd = new FormData();
          fd.append('audio', blob, 'question.webm');
          const headers: Record<string, string> = {};
          if (clientApiKey) headers['x-gemini-api-key'] = clientApiKey;
          const res = await fetch('/api/transcribe-question', { method: 'POST', headers, body: fd });
          const data = await res.json();
          if (res.ok && data.text) {
            await sendChatQuestion(data.text);
          } else {
            if (data?.needsApiKey) onOpenApiKey();
            onNotify(data?.error || 'Could not understand speech. Try again.');
          }
        } catch {
          onNotify('Voice transcription failed. Try typing instead.');
        } finally {
          setIsTranscribingVoice(false);
        }
      };

      mediaRecorderRef.current = recorder;
      setIsRecordingVoice(true);
      recorder.start();
    } catch {
      onNotify('Microphone permission is required for voice questions.');
    }
  };

  const handleDoneAndResume = async () => {
    if (isLiveRunning) {
      await stopLiveVoice();
    }
    if (localChatAbortRef.current) {
      localChatAbortRef.current.abort();
    }
    stopTtsPlayback();
    onResumeLecture();
  };

  useImperativeHandle(ref, () => ({
    focusComposer: () => {
      setPanelTab('active');
      window.setTimeout(() => {
        composerInputRef.current?.focus();
      }, 0);
    },
    setDraft: (text: string) => {
      setPanelTab('active');
      setDraftInput(text);
    },
    askQuestion: async (text: string) => {
      setPanelTab('active');
      await sendChatQuestion(text);
    },
    setPanelTab: (tab: 'active' | 'history') => {
      setPanelTab(tab);
    },
    toggleHistoryTab: () => {
      const next: 'active' | 'history' = panelTab === 'history' ? 'active' : 'history';
      setPanelTab(next);
      return next;
    },
    startLiveVoice: async () => {
      if (!tutorVoiceEnabledRef.current) {
        handleSetTutorVoiceEnabled(true);
      }
      await startLiveVoice();
    },
    stopLiveVoice: async () => {
      await stopLiveVoice();
    },
    toggleLiveMute: () => {
      const next = !liveMuted;
      handleToggleLiveMute();
      return next;
    },
    stopAudio: async () => {
      stopTtsPlayback();
      if (liveEngineRef.current) {
        await stopLiveVoice();
      }
    },
    speakMessage: async (idOrIndex?: string | number) => {
      const assistantMsgs = latestPropsRef.current.activeMessages.filter((m) => m.role === 'assistant');
      if (assistantMsgs.length === 0) return false;
      let target: QaMessage | undefined;
      if (typeof idOrIndex === 'string') {
        target = assistantMsgs.find((m) => m.id === idOrIndex);
      } else if (typeof idOrIndex === 'number') {
        target = assistantMsgs[idOrIndex];
      } else {
        target = assistantMsgs[assistantMsgs.length - 1];
      }
      if (!target) return false;
      await speakText(target.text, target.id);
      return true;
    },
    refreshVideoFrame: () => {
      handleRefreshVideoFrame();
    },
    doneAndResume: async () => {
      await handleDoneAndResume();
    },
    dismissLightbox: () => {
      if (isFrameLightboxOpen) {
        setIsFrameLightboxOpen(false);
        return true;
      }
      return false;
    },
    getState: () => ({
      panelTab,
      isSendingChat,
      speakingMsgId,
      liveStatus,
      liveMuted,
      isFrameLightboxOpen,
    }),
  }));

  const orbScale = 1 + Math.max(audioLevels.input, audioLevels.output) * 0.42;
  const shortLocalModel =
    localLlmConfig.model.length > 20
      ? `${localLlmConfig.model.slice(0, 19)}…`
      : localLlmConfig.model;

  return (
    <aside className="tutor-column" aria-label="AI Lecture Tutor">
      {onStartTutorResize && (
        <div
          className={`tutor-resize-handle${isResizingTutor ? ' active' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Drag to resize AI tutor panel, or double-click to reset width"
          aria-keyshortcuts="= - Shift+0"
          data-action="resize-tutor-handle"
          tabIndex={0}
          title="Drag left to expand tutor panel (= / -, double-click or Shift+0 to reset)"
          onPointerDown={onStartTutorResize}
          onKeyDown={onTutorResizeKeyDown}
          onDoubleClick={onResetTutorWidth}
        >
          <span className="tutor-resize-grip" aria-hidden="true" />
        </div>
      )}

      {/* Exact Playback Context Anchor Bar (collapsible settings drawer on mobile) */}
      <div className={`tutor-anchor-card ${showMobileTune ? 'tune-open' : ''}`}>
        <div className="anchor-top-row">
          <span className="anchor-label">
            S#{lecture.sentences.length > 0 ? currentSentenceIndex + 1 : 0} · {formatTime(currentTimeSec)}
            <span className="mobile-anchor-pills">
              · {spoilerMode === 'no-spoilers' ? 'No Spoilers' : 'Full'} ·{' '}
              {tutorStyle === 'concise' ? 'Concise' : tutorStyle === 'socratic' ? 'Socratic' : 'Deep'}
              {isVideo && includeVideoFrame ? ' · Screen' : ''}
              {isOfflineMode ? ' · Local' : effectiveWebSearch ? ' · Web' : ''}
              {!isOfflineMode && !tutorVoiceEnabled ? ' · Voice Off' : ''}
            </span>
          </span>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {isTutorResized && onResetTutorWidth && (
              <button
                id="btn-reset-tutor-width"
                type="button"
                className="btn btn-secondary btn-sm tutor-reset-width-btn"
                onClick={onResetTutorWidth}
                title="Reset tutor panel to default width (Shift+0)"
                aria-label="Reset tutor panel width"
                aria-keyshortcuts="Shift+0"
                data-action="reset-tutor-width"
              >
                <RotateCcw size={12} />
                <span>Reset width</span>
              </button>
            )}
            {activeMessages.length > 0 && (
              <button
                id="btn-new-thread"
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ minHeight: 28, fontSize: '0.74rem', padding: '0 8px' }}
                onClick={() => {
                  liveResumptionRef.current = null;
                  onStartFreshThread();
                }}
                aria-keyshortcuts="n"
                data-action="new-thread"
                title="Start a fresh Q&A thread at this timestamp (N)"
              >
                New
              </button>
            )}
            <button
              type="button"
              className={`btn btn-sm mobile-tune-btn ${showMobileTune ? 'btn-teal' : 'btn-secondary'}`}
              onClick={() => setShowMobileTune((v) => !v)}
              aria-expanded={showMobileTune}
              aria-label="Tutor settings"
              data-action="toggle-mobile-tune"
            >
              <SlidersHorizontal size={13} />
              <span>Tune</span>
            </button>
            {isFullscreen && onCloseFullscreenTutor && (
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{ width: 28, height: 28 }}
                onClick={onCloseFullscreenTutor}
                aria-label="Hide AI tutor panel"
                aria-keyshortcuts="Escape"
                data-action="close-fullscreen-tutor"
                title="Hide AI tutor panel (stay in fullscreen)"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        <p className="anchor-snippet">
          “{currentSentence ? currentSentence.text : 'Play or select any sentence to anchor your tutor.'}”
        </p>

        {isVideo && includeVideoFrame && capturedFrame && (
          <div className="frame-context-strip">
            <button
              type="button"
              className="frame-thumb-btn"
              onClick={() => setIsFrameLightboxOpen(true)}
              data-action="preview-video-frame"
              title="Preview the paused video frame shared with the AI tutor"
            >
              <img
                src={capturedFrame.dataUrl}
                alt={`Paused video frame at ${formatTime(capturedFrame.capturedAtSec)}`}
                className="frame-thumb-img"
              />
            </button>
            <div className="frame-context-copy">
              <span className="frame-context-title">
                <Camera size={12} />
                <span>Screen frame shared · {formatTime(capturedFrame.capturedAtSec)}</span>
              </span>
              <span className="frame-context-sub">
                {isOfflineMode
                  ? 'Shared with vision-capable local models (text models auto-fallback)'
                  : 'AI can read slides, equations, code & diagrams'}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              style={{ width: 30, height: 30, flexShrink: 0 }}
              onClick={handleRefreshVideoFrame}
              title="Re-capture current video frame (Shift+G)"
              aria-label="Re-capture current video frame"
              aria-keyshortcuts="Shift+G"
              data-action="refresh-video-frame"
            >
              <RefreshCw size={13} />
            </button>
          </div>
        )}

        <div className="tutor-controls-grid">
          <div className="segmented-control" role="group" aria-label="Spoiler protection mode">
            <button
              id="btn-spoiler-off"
              type="button"
              className={`seg-btn ${spoilerMode === 'no-spoilers' ? 'active' : ''}`}
              onClick={() => onSpoilerModeChange('no-spoilers')}
              aria-pressed={spoilerMode === 'no-spoilers'}
              aria-keyshortcuts="s"
              data-action="spoiler-no-spoilers"
              title="Only use what has played so far (S to toggle)"
            >
              <EyeOff size={13} />
              <span>No Spoilers</span>
            </button>
            <button
              id="btn-spoiler-full"
              type="button"
              className={`seg-btn ${spoilerMode === 'full-context' ? 'active' : ''}`}
              onClick={() => onSpoilerModeChange('full-context')}
              aria-pressed={spoilerMode === 'full-context'}
              aria-keyshortcuts="s"
              data-action="spoiler-full-context"
              title="Allow tutor to connect earlier and later points in the lecture (S to toggle)"
            >
              <Eye size={13} />
              <span>Full Context</span>
            </button>
          </div>

          <div className="segmented-control" role="group" aria-label="Tutor response style">
            {(['concise', 'socratic', 'deep-dive'] as TutorStyle[]).map((style) => (
              <button
                key={style}
                id={`btn-style-${style}`}
                type="button"
                className={`seg-btn ${tutorStyle === style ? 'active' : ''}`}
                onClick={() => onTutorStyleChange(style)}
                aria-pressed={tutorStyle === style}
                aria-keyshortcuts="t"
                data-action={`style-${style}`}
                title={`Tutor style: ${style} (T to cycle)`}
              >
                {style === 'concise' ? 'Concise' : style === 'socratic' ? 'Socratic' : 'Deep Dive'}
              </button>
            ))}
          </div>

          {isVideo && (
            <button
              id="btn-toggle-video-frame"
              type="button"
              className={`web-search-toggle ${includeVideoFrame ? 'active' : ''}`}
              onClick={handleToggleVideoFrame}
              aria-pressed={includeVideoFrame}
              aria-keyshortcuts="g"
              data-action="toggle-video-frame"
              title={
                includeVideoFrame
                  ? 'Automatically sends the paused video frame to the AI tutor (G)'
                  : 'Paused video frame is not sent (transcript-only mode) (G)'
              }
            >
              {includeVideoFrame ? <Camera size={13} /> : <CameraOff size={13} />}
              <span>Screen: {includeVideoFrame ? 'On' : 'Off'}</span>
            </button>
          )}

          {!isOfflineMode && (
            <button
              id="btn-toggle-web-search"
              type="button"
              className={`web-search-toggle ${effectiveWebSearch ? 'active' : ''}`}
              onClick={handleToggleWebSearch}
              aria-pressed={effectiveWebSearch}
              aria-keyshortcuts="w"
              data-action="toggle-web-search"
              title={
                effectiveWebSearch
                  ? 'Live Voice and Chat can search Google for external facts & background context (W)'
                  : 'Allow Live Voice and Chat to optionally search Google for outside context (W)'
              }
            >
              <Globe size={13} />
              <span>Web Search: {effectiveWebSearch ? 'On' : 'Off'}</span>
            </button>
          )}

          {!isOfflineMode && (
            <button
              id="btn-toggle-tutor-voice"
              type="button"
              className={`web-search-toggle ${tutorVoiceEnabled ? 'active' : ''}`}
              onClick={() => handleSetTutorVoiceEnabled(!tutorVoiceEnabled)}
              aria-pressed={tutorVoiceEnabled}
              aria-keyshortcuts="v"
              data-action="toggle-tutor-voice"
              title={
                tutorVoiceEnabled
                  ? 'Tutor voice is on — click to disable all spoken replies and Live Voice (V)'
                  : 'Tutor voice is off — text-only replies (click to re-enable) (V)'
              }
            >
              {tutorVoiceEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
              <span>Voice: {tutorVoiceEnabled ? 'On' : 'Off'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="tutor-mode-bar">
        <div className="mode-tabs" role="tablist" aria-label="Tutor interaction modes">
          {!isOfflineMode && (
            <button
              id="btn-mode-live"
              type="button"
              role="tab"
              aria-selected={panelTab === 'active' && effectiveInteractionMode === 'live'}
              aria-keyshortcuts="Alt+1"
              data-action="mode-live"
              className={`mode-tab ${panelTab === 'active' && effectiveInteractionMode === 'live' ? 'active' : ''}`}
              onClick={() => {
                setPanelTab('active');
                onInteractionModeChange('live');
              }}
              title="Live Voice mode (Alt+1)"
            >
              <Radio size={14} />
              <span>Live Voice</span>
            </button>
          )}

          <button
            id="btn-mode-chat"
            type="button"
            role="tab"
            aria-selected={panelTab === 'active' && effectiveInteractionMode === 'chat'}
            aria-keyshortcuts="Alt+2"
            data-action="mode-chat"
            className={`mode-tab ${panelTab === 'active' && effectiveInteractionMode === 'chat' ? 'active' : ''}`}
            onClick={() => {
              if (isLiveRunning) void stopLiveVoice();
              setPanelTab('active');
              if (!isOfflineMode) onInteractionModeChange('chat');
            }}
            title="Voice & Text chat mode (Alt+2)"
          >
            <MessageSquare size={14} />
            <span>{isOfflineMode ? 'Text Chat' : 'Voice & Text'}</span>
          </button>

          <button
            id="btn-tab-history"
            type="button"
            role="tab"
            aria-selected={panelTab === 'history'}
            aria-keyshortcuts="Alt+3"
            data-action="tab-history"
            className={`mode-tab ${panelTab === 'history' ? 'active' : ''}`}
            onClick={() => setPanelTab(panelTab === 'history' ? 'active' : 'history')}
            title="Saved Q&As (Alt+3)"
          >
            <History size={14} />
            <span>Q&amp;As ({threads.length})</span>
          </button>

          {isOfflineMode && (
            <button
              id="btn-tutor-local-badge"
              type="button"
              className="local-model-pill"
              onClick={onOpenApiKey}
              data-action="open-ai-settings"
              title="100% Offline Local LLM (Text Only) — click to change model or switch back to Cloud AI (P)"
            >
              <Cpu size={12} />
              <span>{shortLocalModel || 'Select model'}</span>
            </button>
          )}
        </div>
      </div>

      {/* On-device API Key / Local LLM prompt when AI is not yet configured */}
      {!aiReady && (
        <div className="resume-banner" style={{ background: 'var(--amber-soft)', borderBottomColor: '#ecd9b5' }}>
          <span className="resume-banner-text" style={{ color: '#5c3b07' }}>
            {isOfflineMode
              ? 'Choose a local LLM model (Ollama, LM Studio, or llama.cpp) to start offline text tutoring.'
              : 'Add your free Gemini API key to activate Live Voice & Tutor.'}
          </span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onOpenApiKey}
            data-action="open-ai-settings"
          >
            {isOfflineMode ? 'Configure Local LLM' : 'Set AI Key'}
          </button>
        </div>
      )}

      {/* Satisfying Resume Bar whenever paused in a Q&A session */}
      {(isInterruptOpen || isLiveRunning || (!isLecturePlaying && activeMessages.length > 0)) && (
        <div className="resume-banner">
          <span className="resume-banner-text">
            {isLiveRunning ? 'Paused for live voice' : 'Ready to continue?'}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {activeMessages.length > 0 && !activeThreadSaved && (
              <button
                id="btn-save-thread-bookmark"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void onSaveCurrentThread()}
                aria-keyshortcuts="Shift+B"
                data-action="save-thread"
                title={
                  isLocalLibraryMode
                    ? 'Save Q&A marker on this device (Shift+B)'
                    : isSignedIn
                      ? 'Save Q&A marker (Shift+B)'
                      : 'Sign in with Google to save Q&A marker'
                }
              >
                <Bookmark size={14} />
                <span>Save</span>
              </button>
            )}
            {activeMessages.length > 0 && activeThreadSaved && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: '0.75rem',
                  color: 'var(--teal)',
                  fontWeight: 600,
                }}
              >
                <BookmarkCheck size={14} />{' '}
                <span className="hide-mobile">{isLocalLibraryMode ? 'Saved' : 'Synced'}</span>
              </span>
            )}
            <button
              id="btn-resume-lecture"
              type="button"
              className="btn btn-teal btn-sm"
              onClick={() => void handleDoneAndResume()}
              aria-keyshortcuts="Shift+R"
              data-action="resume-lecture"
              title="Stop tutor audio and resume lecture (Shift+R)"
            >
              <Play size={13} />
              <span>Resume</span>
            </button>
          </div>
        </div>
      )}

      {panelTab === 'history' ? (
        <div className="threads-list">
          {threads.length === 0 ? (
            <div className="empty-tutor-state">
              <p className="empty-tutor-title">No saved Q&amp;A markers yet</p>
              <p className="empty-tutor-sub">
                {isLocalLibraryMode
                  ? 'Pause anywhere in the lecture and ask a question. Your Q&As automatically save locally on this device and appear as timeline markers here.'
                  : 'Pause anywhere in the lecture and ask a question. Your synced Q&As appear as timeline markers here.'}
              </p>
            </div>
          ) : (
            threads.map((thread) => (
              <div
                key={thread.id}
                className={`thread-card ${activeThreadId === thread.id ? 'active' : ''}`}
                data-action="select-thread"
                data-thread-id={thread.id}
                onClick={() => {
                  onSelectThread(thread);
                  setPanelTab('active');
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectThread(thread);
                    setPanelTab('active');
                  }
                }}
              >
                <div className="thread-card-head">
                  <span className="mono-badge">
                    {formatTime(thread.anchorTimeSec)} · S#{thread.anchorSentenceIndex + 1}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      {thread.messages.length} msgs · {thread.tutorStyle}
                    </span>
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ padding: 4, borderRadius: 6 }}
                      title="Delete Q&A marker"
                      aria-label="Delete Q&A marker"
                      data-action="delete-thread"
                      data-thread-id={thread.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void onDeleteThread(thread.id);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                <p className="thread-card-title">{thread.title}</p>
                <p className="thread-card-anchor">“{thread.anchorSentenceText}”</p>
              </div>
            ))
          )}
        </div>
      ) : (
        <>
          {/* Live Voice Controls Stage (Cloud mode only; completely hidden in 100% Offline text-only mode) */}
          {!isOfflineMode && effectiveInteractionMode === 'live' && (
            <div className={`live-stage ${activeMessages.length > 0 || liveInputDraft || liveOutputDraft ? 'has-messages' : ''}`}>
              <div className="voice-orb-wrap">
                <div
                  className={`voice-orb-ring ${liveStatus === 'speaking' ? 'speaking' : ''}`}
                  style={{
                    transform: `scale(${isLiveRunning ? orbScale : 0.92})`,
                    opacity: isLiveRunning ? 1 : 0.35,
                  }}
                />
                <button
                  id="btn-live-orb"
                  type="button"
                  data-action="live-orb"
                  className={`voice-orb-btn ${
                    liveStatus === 'speaking'
                      ? 'speaking'
                      : liveStatus === 'connecting' || liveStatus === 'reconnecting'
                        ? 'connecting'
                        : ''
                  }`}
                  onClick={() => {
                    if (isLiveRunning) {
                      void stopLiveVoice();
                    } else {
                      if (!tutorVoiceEnabled) {
                        handleSetTutorVoiceEnabled(true);
                      }
                      void startLiveVoice();
                    }
                  }}
                  aria-label={isLiveRunning ? 'Stop live voice conversation' : 'Start live voice conversation'}
                >
                  {isLiveRunning ? <Square size={22} /> : tutorVoiceEnabled ? <Mic size={24} /> : <VolumeX size={24} />}
                </button>
              </div>

              <div className="live-stage-copy">
                <div className="live-status-text">
                  {liveStatus === 'idle' &&
                    (tutorVoiceEnabled ? 'Tap to Pause & Talk Live' : 'Tutor voice is off')}
                  {liveStatus === 'connecting' && 'Connecting live tutor...'}
                  {liveStatus === 'reconnecting' && 'Reconnecting live tutor...'}
                  {liveStatus === 'listening' && (liveMuted ? 'Microphone muted' : 'Listening — ask anything')}
                  {liveStatus === 'speaking' && 'Tutor speaking (interrupt anytime)'}
                  {liveStatus === 'error' && 'Live voice paused'}
                </div>

                <div className="live-hint-text">
                  {liveError ? (
                    <span style={{ color: 'var(--danger)' }}>{liveError}</span>
                  ) : !tutorVoiceEnabled && !isLiveRunning ? (
                    'Tutor voice is disabled. Tap to re-enable voice, or type below.'
                  ) : isLiveRunning ? (
                    `Anchored at S#${currentSentenceIndex + 1} (${spoilerMode === 'no-spoilers' ? 'No Spoilers' : 'Full Context'}${isVideo && includeVideoFrame ? ' · Screen Shared' : ''}${effectiveWebSearch ? ' · Web Search' : ''})`
                  ) : isVideo && includeVideoFrame ? (
                    'Hands-free voice Q&A — tutor sees your paused video frame.'
                  ) : effectiveWebSearch ? (
                    'Hands-free voice Q&A with live Google Search grounding.'
                  ) : (
                    'Hands-free voice Q&A anchored to your exact timestamp.'
                  )}
                </div>
              </div>

              {isLiveRunning && (
                <div className="live-action-row">
                  <button
                    id="btn-live-mute"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleToggleLiveMute}
                    aria-pressed={liveMuted}
                    data-action="live-mute"
                  >
                    {liveMuted ? <MicOff size={14} /> : <Mic size={14} />}
                    <span>{liveMuted ? 'Unmute' : 'Mute'}</span>
                  </button>
                  <button
                    id="btn-live-stop"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void stopLiveVoice()}
                    aria-keyshortcuts="x"
                    data-action="live-stop"
                  >
                    <Square size={13} />
                    <span>End</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Conversation Messages Feed */}
          <div className="messages-scroll" role="log" aria-live="polite">
            {activeMessages.length === 0 && !liveInputDraft && !liveOutputDraft && !pendingUserQuestion ? (
              <div className="empty-tutor-state">
                {isOfflineMode && (
                  <div className="offline-empty-pill">
                    <WifiOff size={12} />
                    <span>100% Offline · Text Only{localLlmConfig.model ? ` · ${localLlmConfig.model}` : ''}</span>
                  </div>
                )}
                <p className="empty-tutor-title">
                  Ask anything about Sentence #{lecture.sentences.length > 0 ? currentSentenceIndex + 1 : 0}
                </p>
                <p className="empty-tutor-sub">
                  {isVideo && includeVideoFrame
                    ? spoilerMode === 'no-spoilers'
                      ? 'Your tutor sees the paused video frame and everything spoken so far without spoiling what comes next.'
                      : 'Your tutor sees the paused video frame and can connect it with anywhere in the lecture.'
                    : spoilerMode === 'no-spoilers'
                      ? 'Your tutor knows every word played so far and avoids spoiling upcoming points.'
                      : 'Your tutor can connect this exact moment with concepts from anywhere in the lecture.'}
                </p>
                <div className="prompt-chips">
                  {(isVideo && includeVideoFrame ? VIDEO_STARTER_PROMPTS : AUDIO_STARTER_PROMPTS).map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="prompt-chip"
                      onClick={() => void sendChatQuestion(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {activeMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`msg-bubble ${msg.role}${msg.widgets && msg.widgets.length > 0 ? ' has-widgets' : ''}`}
                  >
                    {msg.role === 'assistant' && msg.mode !== 'live' ? (
                      <>
                        {msg.text.trim() && <RichMarkdown text={msg.text} />}
                        {msg.widgets && msg.widgets.length > 0 && (
                          <AgUiWidgetRenderer
                            widgets={msg.widgets}
                            sentences={lecture.sentences}
                            onJumpToSentence={onJumpToSentence}
                          />
                        )}
                      </>
                    ) : (
                      <div>{msg.text}</div>
                    )}
                    {msg.role === 'assistant' && msg.sources && msg.sources.length > 0 && (
                      <div className="msg-sources" aria-label="Web search sources">
                        {msg.sources.map((src) => (
                          <a
                            key={src.uri}
                            href={src.uri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="source-chip"
                            title={src.title}
                          >
                            <Globe size={11} />
                            <span>{src.title}</span>
                            <ExternalLink size={10} />
                          </a>
                        ))}
                      </div>
                    )}
                    <div className="msg-footer">
                      <span>
                        {msg.role === 'user'
                          ? 'You'
                          : isOfflineMode
                            ? `Local Tutor${shortLocalModel ? ` · ${shortLocalModel}` : ''}`
                            : 'Lectura Tutor'}
                      </span>
                      {msg.role === 'assistant' && !isOfflineMode && msg.text.trim() && (
                        <button
                          type="button"
                          className="speak-mini-btn"
                          onClick={() => {
                            if (speakingMsgId === msg.id) stopTtsPlayback();
                            else void speakText(msg.text, msg.id);
                          }}
                        >
                          {speakingMsgId === msg.id ? <VolumeX size={12} /> : <Volume2 size={12} />}
                          <span>{speakingMsgId === msg.id ? 'Stop' : 'Listen'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}

                {pendingUserQuestion && isSendingChat && (
                  <div className="msg-bubble user">
                    <div>{pendingUserQuestion}</div>
                    <div className="msg-footer">
                      <span>You</span>
                    </div>
                  </div>
                )}

                {liveInputDraft && (
                  <div className="msg-bubble user streaming">
                    <div>{liveInputDraft}</div>
                    <div className="msg-footer">
                      <span>Listening...</span>
                    </div>
                  </div>
                )}

                {liveOutputDraft && (
                  <div className="msg-bubble assistant streaming">
                    <div>{liveOutputDraft}</div>
                    <div className="msg-footer">
                      <span>Speaking live...</span>
                    </div>
                  </div>
                )}

                {isSendingChat && (
                  <div className={`msg-bubble assistant streaming${streamWidgets.length > 0 ? ' has-widgets' : ''}`}>
                    {localStreamDraft ? (
                      <RichMarkdown text={localStreamDraft} />
                    ) : streamWidgets.length === 0 && !activeToolName ? (
                      <div>
                        {localIsThinking
                          ? `Reasoning locally (${shortLocalModel || 'Local LLM'})...`
                          : isOfflineMode
                            ? `Generating locally for Sentence #${currentSentenceIndex + 1}...`
                            : `Thinking through Sentence #${currentSentenceIndex + 1}...`}
                      </div>
                    ) : null}

                    {streamWidgets.length > 0 && (
                      <AgUiWidgetRenderer
                        widgets={streamWidgets}
                        sentences={lecture.sentences}
                        onJumpToSentence={onJumpToSentence}
                      />
                    )}

                    {activeToolName && (
                      <div className="agui-tool-status-pill" role="status" aria-live="polite">
                        <span className="agui-tool-pulse" />
                        <span>{AG_UI_TOOL_LABELS[activeToolName] || 'Building interactive widget…'}</span>
                      </div>
                    )}

                    {(localStreamDraft || streamWidgets.length > 0) && (
                      <div className="msg-footer">
                        <span>
                          {isOfflineMode
                            ? `Streaming from ${shortLocalModel || 'local model'}...`
                            : 'Streaming via AG-UI...'}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Composer Area (Turn-based Voice + Text, Live text inject, or Offline Text-Only) */}
          <div className="composer-area">
            {!isOfflineMode && effectiveInteractionMode === 'chat' && (
              <div className="composer-meta-row">
                <label className="toggle-inline">
                  <input
                    id="checkbox-speak-replies"
                    type="checkbox"
                    checked={tutorVoiceEnabled}
                    data-action="toggle-speak-replies"
                    aria-keyshortcuts="v"
                    onChange={(e) => {
                      handleSetTutorVoiceEnabled(e.target.checked);
                    }}
                  />
                  <span>Speak replies aloud</span>
                </label>

                {speakingMsgId && (
                  <button
                    id="btn-stop-tts"
                    type="button"
                    className="speak-mini-btn"
                    onClick={stopTtsPlayback}
                    aria-keyshortcuts="x"
                    data-action="stop-tts"
                    title="Stop tutor audio (X)"
                  >
                    <VolumeX size={12} />
                    <span>Stop audio</span>
                  </button>
                )}
              </div>
            )}

            <form
              className="composer-form"
              onSubmit={(e) => {
                e.preventDefault();
                void sendChatQuestion(draftInput);
              }}
            >
              {!isOfflineMode && effectiveInteractionMode === 'chat' && (
                <button
                  id="btn-turn-mic"
                  type="button"
                  className={`mic-record-btn ${isRecordingVoice ? 'recording' : ''}`}
                  onClick={() => void toggleTurnVoiceRecord()}
                  disabled={isTranscribingVoice || isSendingChat}
                  aria-label={isRecordingVoice ? 'Stop voice recording' : 'Speak a question'}
                  aria-pressed={isRecordingVoice}
                  data-action="turn-mic"
                  title={isRecordingVoice ? 'Tap to send spoken question' : 'Speak your question'}
                >
                  {isRecordingVoice ? <Square size={18} /> : <Mic size={19} />}
                </button>
              )}

              <textarea
                ref={composerInputRef}
                id="input-tutor-question"
                className="composer-input"
                rows={1}
                aria-label="Ask the AI tutor a question"
                aria-keyshortcuts="c"
                data-action="tutor-input"
                placeholder={
                  isTranscribingVoice
                    ? 'Transcribing your voice...'
                    : !isOfflineMode && effectiveInteractionMode === 'live' && isLiveRunning
                      ? 'Or type a term/question into the live call...'
                      : `Ask about Sentence #${lecture.sentences.length > 0 ? currentSentenceIndex + 1 : 0}... (C)`
                }
                value={draftInput}
                onChange={(e) => setDraftInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendChatQuestion(draftInput);
                  }
                }}
              />

              {isSendingChat ? (
                <button
                  id="btn-stop-generation"
                  type="button"
                  className="send-btn stop-btn"
                  onClick={stopLocalGeneration}
                  aria-label="Stop generating"
                  data-action="stop-generation"
                  title="Stop response generation"
                >
                  <Square size={16} />
                </button>
              ) : (
                <button
                  id="btn-send-question"
                  type="submit"
                  className="send-btn"
                  disabled={!draftInput.trim() || isSendingChat}
                  aria-label="Send question"
                  data-action="send-question"
                >
                  <Send size={18} />
                </button>
              )}
            </form>
          </div>
        </>
      )}

      {isFrameLightboxOpen && capturedFrame && (
        <div
          className="modal-backdrop"
          onClick={() => setIsFrameLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Paused video frame preview"
        >
          <div
            className="modal-panel"
            style={{ maxWidth: 820 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2 className="modal-title" style={{ fontSize: '1.05rem' }}>
                Frame Shared with AI Tutor ({formatTime(capturedFrame.capturedAtSec)})
              </h2>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => setIsFrameLightboxOpen(false)}
                aria-label="Close frame preview"
                aria-keyshortcuts="Escape"
                data-action="close-frame-preview"
              >
                <X size={19} />
              </button>
            </div>
            <div className="modal-body" style={{ padding: 14 }}>
              <img
                src={capturedFrame.dataUrl}
                alt={`Captured video frame at ${formatTime(capturedFrame.capturedAtSec)}`}
                style={{
                  width: '100%',
                  height: 'auto',
                  borderRadius: 'var(--radius-md)',
                  display: 'block',
                  background: '#141311',
                }}
              />
            </div>
          </div>
        </div>
      )}
    </aside>
  );
});

TutorPanel.displayName = 'TutorPanel';
