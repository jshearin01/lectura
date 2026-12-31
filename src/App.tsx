import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { BookOpen, Film, Play, Share2, Sparkles, Upload, X } from 'lucide-react';
import type {
  AiSettings,
  InteractionMode,
  LectureRecord,
  ParsedPodcastFeed,
  PodcastFeedRecord,
  QaMessage,
  QaThreadRecord,
  SpoilerMode,
  TranscriptSentence,
  TutorStyle,
} from './types';
import {
  createLectureDoc,
  createPodcastFeedDoc,
  deleteLectureDoc,
  deletePodcastFeedDoc,
  deleteQaThreadDoc,
  getFirebaseAuth,
  getStandaloneAuthUrl,
  isEmbeddedIframe,
  isFirebaseConfigured,
  normalizeLocalhostForAuth,
  saveQaThreadDoc,
  signInWithGoogle,
  signOutUser,
  subscribeUserLectures,
  subscribeUserPodcastFeeds,
  subscribeUserThreads,
  updateLectureProgress,
  updatePodcastFeedDoc,
} from './lib/firebase';
import { deleteAudioBlob, getAudioBlob, listCachedAudioIds, saveAudioBlob } from './lib/audioCache';
import { loadDemoLecture } from './lib/demoLecture';
import {
  hasSavedAiSettings,
  loadAiSettings,
  saveAiSettings,
} from './lib/localLlmClient';
import {
  ATTACH_MEDIA_ACCEPT,
  captureVideoFrame,
  isVideoBlob,
  isVideoLecture,
  type CapturedVideoFrame,
} from './lib/mediaUtils';
import { findActiveSentenceIndex, formatTime } from './lib/transcriptParser';
import type { UnpackedBundle } from './lib/lectureBundle';
import {
  dismissIosInstallTip,
  isIosInstallTipDismissed,
  loadPersistedPlayback,
  savePersistedPlayback,
  type PersistedPlaybackState,
} from './lib/playbackPersistence';
import { loadPendingTranscribeJob } from './lib/chunkedTranscriber';
import { loadLocalPodcastFeeds, saveLocalPodcastFeeds } from './lib/podcastClient';
import {
  createLecturaAgentBridge,
  type LecturaActionHandler,
  type LecturaStateSnapshot,
} from './lib/agentBridge';
import { Header } from './components/Header';
import { AudioPlayer } from './components/AudioPlayer';
import { VideoPlayer } from './components/VideoPlayer';
import { MobilePlayerDock } from './components/MobilePlayerDock';
import { TranscriptView, type TranscriptViewHandle } from './components/TranscriptView';
import { TutorPanel, type TutorPanelHandle } from './components/TutorPanel';
import { LibraryModal } from './components/LibraryModal';
import { UploadModal, type UploadModalMode } from './components/UploadModal';
import { ApiKeyModal } from './components/ApiKeyModal';
import { ExportModal } from './components/ExportModal';
import { ShortcutsModal } from './components/ShortcutsModal';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2];
const CLIENT_KEY_STORAGE = 'lectura_gemini_api_key';
const LOCAL_LECTURES_STORAGE = 'lectura_local_lectures_v1';
const LOCAL_THREADS_STORAGE = 'lectura_local_threads_v1';

function loadLocalLectures(): LectureRecord[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_LECTURES_STORAGE);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LectureRecord[]) : [];
  } catch {
    return [];
  }
}

function saveLocalLectures(items: LectureRecord[]): void {
  try {
    window.localStorage.setItem(LOCAL_LECTURES_STORAGE, JSON.stringify(items.slice(0, 30)));
  } catch {
    // ignore quota errors
  }
}

function loadLocalThreads(): QaThreadRecord[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_THREADS_STORAGE);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QaThreadRecord[]) : [];
  } catch {
    return [];
  }
}

function saveLocalThreads(items: QaThreadRecord[]): void {
  try {
    window.localStorage.setItem(LOCAL_THREADS_STORAGE, JSON.stringify(items.slice(0, 150)));
  } catch {
    // ignore quota errors
  }
}

export default function App() {
  const initialSaved = useMemo(() => loadPersistedPlayback(), []);

  const [aiSettings, setAiSettings] = useState<AiSettings>(() => loadAiSettings());
  const isOfflineMode = aiSettings.provider === 'local';
  const useLocalLibrary = isOfflineMode || !isFirebaseConfigured;

  const [user, setUser] = useState<User | null>(null);
  const [authResolved, setAuthResolved] = useState(useLocalLibrary);
  const [lecturesHydrated, setLecturesHydrated] = useState(useLocalLibrary);
  const [authBanner, setAuthBanner] = useState<{ message: string; showStandaloneLink?: boolean } | null>(null);
  const [serverAiConfigured, setServerAiConfigured] = useState<boolean>(true);
  const [localLlmProxyAvailable, setLocalLlmProxyAvailable] = useState<boolean>(false);
  const [clientApiKey, setClientApiKey] = useState<string>(() => {
    try {
      return window.localStorage.getItem(CLIENT_KEY_STORAGE) || '';
    } catch {
      return '';
    }
  });
  const [isApiKeyOpen, setIsApiKeyOpen] = useState(false);
  const [demoLecture, setDemoLecture] = useState<LectureRecord | null>(null);
  const [syncedLectures, setSyncedLectures] = useState<LectureRecord[]>([]);
  const [localLectures, setLocalLectures] = useState<LectureRecord[]>(() => loadLocalLectures());
  const [userThreads, setUserThreads] = useState<QaThreadRecord[]>([]);
  const [localThreads, setLocalThreads] = useState<QaThreadRecord[]>(() => loadLocalThreads());
  const [userPodcastFeeds, setUserPodcastFeeds] = useState<PodcastFeedRecord[]>([]);
  const [localPodcastFeeds, setLocalPodcastFeeds] = useState<PodcastFeedRecord[]>(() => loadLocalPodcastFeeds());
  const [activeLectureId, setActiveLectureId] = useState<string>(initialSaved.lectureId);
  const [cachedAudioIds, setCachedAudioIds] = useState<Set<string>>(new Set());

  const userLectures = useLocalLibrary ? localLectures : syncedLectures;
  const allThreads = useLocalLibrary ? localThreads : userThreads;

  // Media playback state (supports both <audio> and <video>)
  const appShellRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const lastSavedProgressRef = useRef<number>(0);
  const lastLocalPersistRef = useRef<number>(0);
  const positionsMapRef = useRef<Record<string, number>>({ ...initialSaved.positionsByLecture });
  const pendingRestoreRef = useRef<{
    lectureId: string;
    targetTimeSec: number;
    shouldAutoPlay: boolean;
  } | null>({
    lectureId: initialSaved.lectureId,
    targetTimeSec:
      initialSaved.currentTimeSec > 0
        ? initialSaved.currentTimeSec
        : initialSaved.positionsByLecture[initialSaved.lectureId] || 0,
    shouldAutoPlay: initialSaved.wasPlaying,
  });

  const [audioSrc, setAudioSrc] = useState<string>('');
  const [activeMediaBlobType, setActiveMediaBlobType] = useState<string>('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isFullscreenTutorOpen, setIsFullscreenTutorOpen] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(
    initialSaved.currentTimeSec > 0 ? initialSaved.currentTimeSec : 0
  );
  const [durationSec, setDurationSec] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(initialSaved.playbackRate);
  const [resumePromptSec, setResumePromptSec] = useState<number | null>(null);

  // Tutor & video vision state (restored from last session)
  const [spoilerMode, setSpoilerMode] = useState<SpoilerMode>(initialSaved.spoilerMode);
  const [tutorStyle, setTutorStyle] = useState<TutorStyle>(initialSaved.tutorStyle);
  const [interactionMode, setInteractionMode] = useState<InteractionMode>(initialSaved.interactionMode);
  const [webSearchEnabled, setWebSearchEnabled] = useState<boolean>(initialSaved.webSearchEnabled);
  const [includeVideoFrame, setIncludeVideoFrame] = useState<boolean>(initialSaved.includeVideoFrame);
  const [transcriptCollapsed, setTranscriptCollapsed] = useState<boolean>(initialSaved.transcriptCollapsed);
  const [tutorVoiceEnabled, setTutorVoiceEnabled] = useState<boolean>(initialSaved.tutorVoiceEnabled);
  const [tutorPanelWidthPx, setTutorPanelWidthPx] = useState<number | null>(initialSaved.tutorPanelWidthPx);
  const [isResizingTutor, setIsResizingTutor] = useState(false);
  const workspaceGridRef = useRef<HTMLElement | null>(null);
  const [capturedFrame, setCapturedFrame] = useState<CapturedVideoFrame | null>(null);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [draftMessages, setDraftMessages] = useState<QaMessage[]>([]);
  const [draftAnchor, setDraftAnchor] = useState<{ timeSec: number; sentenceIndex: number; text: string } | null>(null);
  const [isInterruptOpen, setIsInterruptOpen] = useState(false);
  const [isLiveActive, setIsLiveActive] = useState(false);
  const [liveAutoStartNonce, setLiveAutoStartNonce] = useState(0);

  // Mobile & modal UI state
  const [mobileView, setMobileView] = useState<'transcript' | 'tutor'>('transcript');
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [uploadInitialMode, setUploadInitialMode] = useState<UploadModalMode>('create');
  const [autoResumePendingTx, setAutoResumePendingTx] = useState(false);
  const [exportLectureTarget, setExportLectureTarget] = useState<LectureRecord | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [deferredInstall, setDeferredInstall] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosInstallTip, setShowIosInstallTip] = useState(false);
  const attachMissingInputRef = useRef<HTMLInputElement | null>(null);
  const tutorPanelRef = useRef<TutorPanelHandle | null>(null);
  const transcriptViewRef = useRef<TranscriptViewHandle | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  const handleTutorVoiceEnabledChange = useCallback((enabled: boolean) => {
    setTutorVoiceEnabled(enabled);
    if (!enabled) {
      setInteractionMode((prev) => (prev === 'live' ? 'chat' : prev));
    }
  }, []);

  const getTutorWidthBounds = useCallback((gridWidth: number, fullscreen: boolean) => {
    if (fullscreen) {
      const defaultW = Math.min(430, Math.max(350, Math.round(gridWidth * 0.34)));
      const maxW = Math.max(defaultW, Math.round(gridWidth - 320));
      return { minW: defaultW, maxW };
    }
    // Matches default CSS `grid-template-columns: minmax(0, 1.32fr) minmax(360px, 1fr)`
    const defaultW = Math.max(360, Math.round(gridWidth / 2.32));
    const maxW = Math.max(defaultW, Math.round(gridWidth - 340));
    return { minW: defaultW, maxW };
  }, []);

  const handleResetTutorWidth = useCallback(() => {
    setTutorPanelWidthPx(null);
  }, []);

  const setTutorWidthClamped = useCallback(
    (widthPx: number | null) => {
      if (widthPx === null) {
        setTutorPanelWidthPx(null);
        return;
      }
      const gridEl = workspaceGridRef.current;
      if (!gridEl || window.innerWidth <= 960) return;
      const { minW, maxW } = getTutorWidthBounds(gridEl.getBoundingClientRect().width, isFullscreen);
      if (widthPx <= minW + 4 || maxW <= minW) {
        setTutorPanelWidthPx(null);
      } else {
        setTutorPanelWidthPx(Math.min(maxW, Math.round(widthPx)));
      }
    },
    [getTutorWidthBounds, isFullscreen]
  );

  const stepTutorWidth = useCallback(
    (deltaPx: number) => {
      const gridEl = workspaceGridRef.current;
      if (!gridEl || window.innerWidth <= 960) return;
      const { minW, maxW } = getTutorWidthBounds(gridEl.getBoundingClientRect().width, isFullscreen);
      if (maxW <= minW) return;
      setTutorPanelWidthPx((prev) => {
        const next = (prev ?? minW) + deltaPx;
        if (next <= minW + 4) return null;
        return Math.min(maxW, Math.round(next));
      });
    },
    [getTutorWidthBounds, isFullscreen]
  );

  const handleStartTutorResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || window.innerWidth <= 960) return;
      const gridEl = workspaceGridRef.current;
      if (!gridEl) return;

      e.preventDefault();
      const gridRect = gridEl.getBoundingClientRect();
      const { minW, maxW } = getTutorWidthBounds(gridRect.width, isFullscreen);
      if (maxW <= minW) return;

      setIsResizingTutor(true);
      document.body.classList.add('is-resizing-tutor');

      const updateFromClientX = (clientX: number) => {
        const rawWidth = Math.round(gridRect.right - clientX);
        if (rawWidth <= minW + 4) {
          setTutorPanelWidthPx(null);
        } else {
          setTutorPanelWidthPx(Math.min(maxW, Math.max(minW, rawWidth)));
        }
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        updateFromClientX(moveEvent.clientX);
      };

      const onPointerUp = () => {
        setIsResizingTutor(false);
        document.body.classList.remove('is-resizing-tutor');
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    },
    [getTutorWidthBounds, isFullscreen]
  );

  const handleTutorResizeKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (window.innerWidth <= 960) return;
      const gridEl = workspaceGridRef.current;
      if (!gridEl) return;
      const { minW, maxW } = getTutorWidthBounds(gridEl.getBoundingClientRect().width, isFullscreen);

      if (e.key === 'Home') {
        e.preventDefault();
        setTutorPanelWidthPx(null);
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setTutorPanelWidthPx((prev) => Math.min(maxW, (prev ?? minW) + 32));
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setTutorPanelWidthPx((prev) => {
          const next = (prev ?? minW) - 32;
          return next <= minW + 4 ? null : next;
        });
      }
    },
    [getTutorWidthBounds, isFullscreen]
  );

  // Keep any custom tutor width clamped within viewport bounds when window or fullscreen changes
  useEffect(() => {
    const clampWidth = () => {
      if (window.innerWidth <= 960) return;
      const gridEl = workspaceGridRef.current;
      if (!gridEl) return;
      const { minW, maxW } = getTutorWidthBounds(gridEl.getBoundingClientRect().width, isFullscreen);
      setTutorPanelWidthPx((prev) => {
        if (prev === null) return null;
        if (prev <= minW + 4 || maxW <= minW) return null;
        return Math.min(maxW, prev);
      });
    };
    clampWidth();
    window.addEventListener('resize', clampWidth);
    return () => window.removeEventListener('resize', clampWidth);
  }, [getTutorWidthBounds, isFullscreen]);

  const getActiveMediaEl = useCallback((): HTMLMediaElement | null => {
    return videoRef.current || audioRef.current;
  }, []);

  const persistSnapshot = useCallback(
    (overrides?: Partial<PersistedPlaybackState>) => {
      const lecId = overrides?.lectureId ?? activeLectureId;
      const mediaEl = videoRef.current || audioRef.current;
      const liveTime =
        overrides?.currentTimeSec ??
        (mediaEl && Number.isFinite(mediaEl.currentTime)
          ? mediaEl.currentTime
          : currentTimeSec);
      const playingNow =
        overrides?.wasPlaying ?? (mediaEl ? !mediaEl.paused : isPlaying);

      if (lecId && liveTime >= 0) {
        positionsMapRef.current[lecId] = Number(liveTime.toFixed(2));
      }

      savePersistedPlayback({
        lectureId: lecId,
        currentTimeSec: Number((liveTime || 0).toFixed(2)),
        playbackRate: overrides?.playbackRate ?? playbackRate,
        wasPlaying: Boolean(playingNow),
        spoilerMode: overrides?.spoilerMode ?? spoilerMode,
        tutorStyle: overrides?.tutorStyle ?? tutorStyle,
        interactionMode: overrides?.interactionMode ?? interactionMode,
        webSearchEnabled: overrides?.webSearchEnabled ?? webSearchEnabled,
        includeVideoFrame: overrides?.includeVideoFrame ?? includeVideoFrame,
        transcriptCollapsed: overrides?.transcriptCollapsed ?? transcriptCollapsed,
        tutorVoiceEnabled: overrides?.tutorVoiceEnabled ?? tutorVoiceEnabled,
        tutorPanelWidthPx:
          overrides && 'tutorPanelWidthPx' in overrides
            ? (overrides.tutorPanelWidthPx ?? null)
            : tutorPanelWidthPx,
        positionsByLecture: positionsMapRef.current,
        updatedAt: Date.now(),
      });
    },
    [
      activeLectureId,
      currentTimeSec,
      isPlaying,
      playbackRate,
      spoilerMode,
      tutorStyle,
      interactionMode,
      webSearchEnabled,
      includeVideoFrame,
      transcriptCollapsed,
      tutorVoiceEnabled,
      tutorPanelWidthPx,
    ]
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(t);
  }, [toast]);

  // Persist live playback state right before browser tab closes, refreshes, or mobile PWA suspends
  useEffect(() => {
    const flushState = () => persistSnapshot();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        persistSnapshot();
      }
    };
    window.addEventListener('pagehide', flushState);
    window.addEventListener('beforeunload', flushState);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushState);
      window.removeEventListener('beforeunload', flushState);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [persistSnapshot]);

  // Persist user preferences when toggled
  useEffect(() => {
    persistSnapshot();
  }, [
    playbackRate,
    spoilerMode,
    tutorStyle,
    interactionMode,
    webSearchEnabled,
    includeVideoFrame,
    transcriptCollapsed,
    tutorVoiceEnabled,
    tutorPanelWidthPx,
  ]);

  // Auto-open Upload Modal and resume any interrupted transcription on refresh/reopen
  useEffect(() => {
    const pending = loadPendingTranscribeJob();
    if (pending) {
      setUploadInitialMode('create');
      setAutoResumePendingTx(true);
      setIsUploadOpen(true);
    }
  }, []);

  // Check backend capabilities (Gemini server key + optional local LLM proxy defaults)
  useEffect(() => {
    void fetch('/api/health')
      .then((r) => r.json())
      .then((data) => {
        if (typeof data?.serverAiConfigured === 'boolean') {
          setServerAiConfigured(data.serverAiConfigured);
        }
        if (typeof data?.localLlmProxyAvailable === 'boolean') {
          setLocalLlmProxyAvailable(data.localLlmProxyAvailable);
        }
        const defaults = data?.localLlmDefaults;
        if (defaults && typeof defaults === 'object') {
          const explicitSaved = hasSavedAiSettings();
          setAiSettings((prev) => {
            const mergedLocal = {
              ...prev.local,
              baseUrl:
                !explicitSaved && typeof defaults.baseUrl === 'string' && defaults.baseUrl.trim()
                  ? defaults.baseUrl.trim()
                  : prev.local.baseUrl,
              model:
                !prev.local.model && typeof defaults.model === 'string' && defaults.model.trim()
                  ? defaults.model.trim()
                  : prev.local.model,
              sttBaseUrl:
                !prev.local.sttBaseUrl &&
                typeof defaults.sttBaseUrl === 'string' &&
                defaults.sttBaseUrl.trim()
                  ? defaults.sttBaseUrl.trim()
                  : prev.local.sttBaseUrl,
              sttModel:
                !prev.local.sttModel &&
                typeof defaults.sttModel === 'string' &&
                defaults.sttModel.trim()
                  ? defaults.sttModel.trim()
                  : prev.local.sttModel,
            };
            const nextProvider =
              !explicitSaved && data?.defaultOfflineMode === true ? 'local' : prev.provider;
            return {
              provider: nextProvider,
              local: mergedLocal,
            };
          });
        }
      })
      .catch(() => {
        setLocalLlmProxyAvailable(false);
      });
  }, []);

  const handleSaveAiSettings = useCallback(
    (next: AiSettings) => {
      const prevProvider = aiSettings.provider;
      setAiSettings(next);
      saveAiSettings(next);
      if (next.provider === 'local') {
        setAuthBanner(null);
        setIsLiveActive(false);
        showToast(
          prevProvider !== 'local'
            ? `100% Offline Local LLM enabled (${next.local.model || 'text-only'}).`
            : `Offline Local LLM settings saved (${next.local.model || 'local'}).`
        );
      } else if (prevProvider === 'local') {
        showToast('Switched back to Cloud AI (Gemini).');
      }
    },
    [aiSettings.provider, showToast]
  );

  const handleSaveClientKey = (key: string) => {
    setClientApiKey(key);
    try {
      window.localStorage.setItem(CLIENT_KEY_STORAGE, key);
    } catch {
      // ignore
    }
    showToast('Gemini API key saved on this device.');
  };

  const handleClearClientKey = () => {
    setClientApiKey('');
    try {
      window.localStorage.removeItem(CLIENT_KEY_STORAGE);
    } catch {
      // ignore
    }
    showToast('API key removed from this device.');
  };

  useEffect(() => {
    if (!isOfflineMode && isFirebaseConfigured) {
      normalizeLocalhostForAuth();
    }
  }, [isOfflineMode]);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstall(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);

    const ua = window.navigator.userAgent || '';
    const isIos = /iphone|ipad|ipod/i.test(ua);
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    if (isIos && !isStandalone && !isIosInstallTipDismissed()) {
      setShowIosInstallTip(true);
    }

    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  useEffect(() => {
    void loadDemoLecture()
      .then((demo) => {
        setDemoLecture(demo);
      })
      .catch(() => {
        showToast('Could not load demo lecture metadata.');
      });

    void listCachedAudioIds().then(setCachedAudioIds);
  }, [showToast]);

  // Auth state + strictly auth-gated Firestore realtime listeners (skipped completely in 100% Offline mode)
  useEffect(() => {
    if (isOfflineMode || !isFirebaseConfigured) {
      setUser(null);
      setAuthResolved(true);
      setLecturesHydrated(true);
      return;
    }

    const activeAuth = getFirebaseAuth();
    if (!activeAuth) {
      setAuthResolved(true);
      setLecturesHydrated(true);
      return;
    }

    let unsubLectures: (() => void) | null = null;
    let unsubThreads: (() => void) | null = null;
    let unsubPodcasts: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(activeAuth, (u) => {
      unsubLectures?.();
      unsubThreads?.();
      unsubPodcasts?.();
      unsubLectures = null;
      unsubThreads = null;
      unsubPodcasts = null;
      setUser(u);
      setAuthResolved(true);

      if (!u) {
        setSyncedLectures([]);
        setUserThreads([]);
        setUserPodcastFeeds([]);
        setLecturesHydrated(true);
        return;
      }

      setAuthBanner(null);
      unsubLectures = subscribeUserLectures(
        u.uid,
        (items) => {
          setSyncedLectures(items);
          setLecturesHydrated(true);
        },
        () => {
          setLecturesHydrated(true);
          showToast('Unable to sync lectures right now.');
        }
      );
      unsubThreads = subscribeUserThreads(
        u.uid,
        (items) => setUserThreads(items),
        () => showToast('Unable to sync Q&A markers right now.')
      );
      unsubPodcasts = subscribeUserPodcastFeeds(
        u.uid,
        (items) => setUserPodcastFeeds(items),
        () => {}
      );
    });

    return () => {
      unsubAuth();
      unsubLectures?.();
      unsubThreads?.();
      unsubPodcasts?.();
    };
  }, [showToast, isOfflineMode]);

  const subscribedFeeds = user ? userPodcastFeeds : localPodcastFeeds;

  const handleSubscribePodcastFeed = useCallback(
    async (feed: ParsedPodcastFeed) => {
      const existing = subscribedFeeds.find((f) => f.feedUrl === feed.feedUrl);
      if (existing) {
        showToast(`Already subscribed to ${feed.title}.`);
        return;
      }
      const id = `pod-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const now = Date.now();
      if (user) {
        await createPodcastFeedDoc(user.uid, {
          id,
          feedUrl: feed.feedUrl,
          title: feed.title,
          author: feed.author,
          artworkUrl: feed.artworkUrl,
          autoCheck: true,
          importedGuids: [],
        });
      } else {
        const next: PodcastFeedRecord[] = [
          {
            id,
            ownerId: 'local',
            feedUrl: feed.feedUrl,
            title: feed.title,
            author: feed.author,
            artworkUrl: feed.artworkUrl,
            autoCheck: true,
            importedGuids: [],
            lastCheckedAtMs: now,
            createdAtMs: now,
            updatedAtMs: now,
          },
          ...localPodcastFeeds,
        ];
        setLocalPodcastFeeds(next);
        saveLocalPodcastFeeds(next);
      }
      showToast(`Subscribed to ${feed.title}!`);
    },
    [subscribedFeeds, user, localPodcastFeeds, showToast]
  );

  const handleToggleAutoCheckFeed = useCallback(
    async (feedId: string, autoCheck: boolean) => {
      if (user) {
        await updatePodcastFeedDoc(feedId, { autoCheck });
      } else {
        const next = localPodcastFeeds.map((f) => (f.id === feedId ? { ...f, autoCheck, updatedAtMs: Date.now() } : f));
        setLocalPodcastFeeds(next);
        saveLocalPodcastFeeds(next);
      }
      showToast(autoCheck ? 'Auto-check enabled for new episodes.' : 'Auto-check paused for this feed.');
    },
    [user, localPodcastFeeds, showToast]
  );

  const handleUnsubscribePodcastFeed = useCallback(
    async (feedId: string) => {
      if (user) {
        await deletePodcastFeedDoc(feedId);
      } else {
        const next = localPodcastFeeds.filter((f) => f.id !== feedId);
        setLocalPodcastFeeds(next);
        saveLocalPodcastFeeds(next);
      }
      showToast('Removed podcast feed.');
    },
    [user, localPodcastFeeds, showToast]
  );

  const handleMarkEpisodeImported = useCallback(
    async (feedUrl: string, guid: string) => {
      const sub = subscribedFeeds.find((f) => f.feedUrl === feedUrl);
      if (!sub || sub.importedGuids.includes(guid)) return;
      const nextGuids = [...sub.importedGuids, guid].slice(-200);
      if (user) {
        await updatePodcastFeedDoc(sub.id, {
          importedGuids: nextGuids,
          lastCheckedAtMs: Date.now(),
        });
      } else {
        const next = localPodcastFeeds.map((f) =>
          f.id === sub.id ? { ...f, importedGuids: nextGuids, lastCheckedAtMs: Date.now(), updatedAtMs: Date.now() } : f
        );
        setLocalPodcastFeeds(next);
        saveLocalPodcastFeeds(next);
      }
    },
    [subscribedFeeds, user, localPodcastFeeds]
  );

  // Wait for Firestore hydration before falling back if last played lecture was a synced user lecture
  const isWaitingForSavedLecture =
    activeLectureId !== 'demo-attention-lecture' &&
    (!authResolved || !lecturesHydrated) &&
    !userLectures.some((l) => l.id === activeLectureId);

  const activeLecture: LectureRecord | null = useMemo(() => {
    if (isWaitingForSavedLecture) return null;
    if (demoLecture && activeLectureId === demoLecture.id) return demoLecture;
    const found = userLectures.find((l) => l.id === activeLectureId);
    return found || demoLecture;
  }, [activeLectureId, demoLecture, userLectures, isWaitingForSavedLecture]);

  const isActiveVideo = useMemo(
    () => isVideoLecture(activeLecture, activeMediaBlobType),
    [activeLecture, activeMediaBlobType]
  );

  // If saved user lecture no longer exists after hydration, gracefully point to demo
  useEffect(() => {
    if (
      authResolved &&
      lecturesHydrated &&
      activeLectureId !== 'demo-attention-lecture' &&
      !userLectures.some((l) => l.id === activeLectureId)
    ) {
      setActiveLectureId('demo-attention-lecture');
    }
  }, [authResolved, lecturesHydrated, activeLectureId, userLectures]);

  const lectureThreads = useMemo(() => {
    if (!activeLecture) return [];
    return allThreads.filter((t) => t.lectureId === activeLecture.id);
  }, [allThreads, activeLecture]);

  const activeSavedThread = useMemo(() => {
    if (!activeThreadId) return null;
    return lectureThreads.find((t) => t.id === activeThreadId) || null;
  }, [activeThreadId, lectureThreads]);

  const activeMessages =
    activeSavedThread && activeSavedThread.messages.length >= draftMessages.length
      ? activeSavedThread.messages
      : draftMessages;

  // Keep synchronous refs so long-lived Live Voice callbacks never suffer stale closures
  const latestThreadStateRef = useRef({
    activeLecture,
    activeThreadId,
    activeSavedThread,
    activeMessages,
    draftAnchor,
    currentTimeSec,
    currentSentenceIndex: 0,
    spoilerMode,
    tutorStyle,
    useLocalLibrary,
  });

  const currentSentenceIndex = useMemo(() => {
    if (!activeLecture) return 0;
    return findActiveSentenceIndex(activeLecture.sentences, currentTimeSec);
  }, [activeLecture, currentTimeSec]);

  const handleCaptureVideoFrame = useCallback((): CapturedVideoFrame | null => {
    const frame = captureVideoFrame(videoRef.current);
    if (frame) {
      setCapturedFrame(frame);
    }
    return frame;
  }, []);

  // Hydrate <audio>/<video> source & exact saved resume position whenever activeLecture changes
  useEffect(() => {
    let cancelled = false;
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }

    if (!activeLecture) return;

    setIsPlaying(false);
    setDurationSec(activeLecture.durationSec || 0);
    setActiveThreadId(null);
    setDraftMessages([]);
    setDraftAnchor(null);
    setIsInterruptOpen(false);
    setResumePromptSec(null);
    setCapturedFrame(null);

    const localPos = positionsMapRef.current[activeLecture.id] || 0;
    const remotePos = activeLecture.lastPositionSec || 0;
    const initialRestore = pendingRestoreRef.current;
    const isInitialMatch = initialRestore && initialRestore.lectureId === activeLecture.id;
    const targetSec = isInitialMatch
      ? Math.max(initialRestore.targetTimeSec, remotePos)
      : localPos > 0
        ? localPos
        : remotePos;

    if (!isInitialMatch) {
      pendingRestoreRef.current = {
        lectureId: activeLecture.id,
        targetTimeSec: targetSec,
        shouldAutoPlay: false,
      };
    } else {
      pendingRestoreRef.current = {
        lectureId: activeLecture.id,
        targetTimeSec: targetSec,
        shouldAutoPlay: initialRestore.shouldAutoPlay,
      };
    }

    setCurrentTimeSec(targetSec);

    if (activeLecture.isDemo && activeLecture.demoAudioUrl) {
      setActiveMediaBlobType('audio/mpeg');
      setAudioSrc(activeLecture.demoAudioUrl);
      return;
    }

    void getAudioBlob(activeLecture.id).then((blob) => {
      if (cancelled) return;
      if (blob) {
        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        setActiveMediaBlobType(blob.type || '');
        setAudioSrc(url);
      } else {
        setActiveMediaBlobType('');
        setAudioSrc('');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [activeLecture?.id, cachedAudioIds]);

  useEffect(() => {
    const el = getActiveMediaEl();
    if (el) {
      el.playbackRate = playbackRate;
    }
  }, [playbackRate, audioSrc, isActiveVideo, getActiveMediaEl]);

  // Mobile Lock-Screen Media Session API integration
  useEffect(() => {
    if (!('mediaSession' in navigator) || !activeLecture) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: activeLecture.title,
        artist: activeLecture.speaker || 'Lectura',
        album: isActiveVideo ? 'Lectura Video Studio' : 'Lectura Audio Studio',
        artwork: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      });
      navigator.mediaSession.setActionHandler('play', () => {
        void getActiveMediaEl()?.play();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        getActiveMediaEl()?.pause();
      });
      navigator.mediaSession.setActionHandler('seekbackward', () => {
        const el = getActiveMediaEl();
        if (el) {
          el.currentTime = Math.max(0, el.currentTime - 10);
        }
      });
      navigator.mediaSession.setActionHandler('seekforward', () => {
        const el = getActiveMediaEl();
        if (el) {
          el.currentTime = Math.min(durationSec || 0, el.currentTime + 10);
        }
      });
    } catch {
      // ignore on unsupported browsers
    }
  }, [activeLecture, durationSec, isActiveVideo, getActiveMediaEl]);

  const pauseLecture = useCallback(() => {
    const el = getActiveMediaEl();
    if (el && !el.paused) {
      el.pause();
    }
    if (isActiveVideo) {
      handleCaptureVideoFrame();
    }
    setIsPlaying(false);
    persistSnapshot({ wasPlaying: false });
  }, [getActiveMediaEl, isActiveVideo, handleCaptureVideoFrame, persistSnapshot]);

  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      if (!fs) {
        setIsFullscreenTutorOpen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleVideoFullscreen = useCallback(() => {
    if (!isActiveVideo) return;
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
        return;
      }
      const target = appShellRef.current || videoRef.current;
      if (target?.requestFullscreen) {
        void target.requestFullscreen().catch(() => {});
      } else {
        const webkitVideo = videoRef.current as unknown as { webkitEnterFullscreen?: () => void } | null;
        webkitVideo?.webkitEnterFullscreen?.();
      }
    } catch {
      // ignore unsupported fullscreen errors
    }
  }, [isActiveVideo]);

  const resumeLecture = useCallback(() => {
    const el = getActiveMediaEl();
    setIsInterruptOpen(false);
    setIsFullscreenTutorOpen(false);
    setResumePromptSec(null);
    setMobileView('transcript');
    if (el && audioSrc) {
      void el.play().catch(() => {
        showToast(`Tap Play to resume ${isActiveVideo ? 'video' : 'audio'} playback.`);
      });
    }
  }, [getActiveMediaEl, audioSrc, isActiveVideo, showToast]);

  const togglePlay = useCallback(() => {
    const el = getActiveMediaEl();
    if (!el || !audioSrc) return;
    setResumePromptSec(null);
    if (el.paused) {
      setIsInterruptOpen(false);
      setIsFullscreenTutorOpen(false);
      void el.play().catch(() => showToast(`Tap again to play ${isActiveVideo ? 'video' : 'audio'}.`));
    } else {
      el.pause();
    }
  }, [getActiveMediaEl, audioSrc, isActiveVideo, showToast]);

  const seekTo = useCallback(
    (timeSec: number) => {
      const clamped = Math.max(0, Math.min(durationSec || timeSec, timeSec));
      setCurrentTimeSec(clamped);
      const el = getActiveMediaEl();
      if (el) {
        el.currentTime = clamped;
      }
      persistSnapshot({ currentTimeSec: clamped });
    },
    [durationSec, getActiveMediaEl, persistSnapshot]
  );

  const skipBy = useCallback(
    (delta: number) => {
      seekTo(currentTimeSec + delta);
    },
    [currentTimeSec, seekTo]
  );

  const cycleRate = useCallback(() => {
    setPlaybackRate((prev) => {
      const idx = SPEED_OPTIONS.indexOf(prev);
      return SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    });
  }, []);

  const handlePauseAndAsk = useCallback(
    (overrideSentence?: TranscriptSentence) => {
      pauseLecture();
      if (overrideSentence) {
        seekTo(overrideSentence.start);
      }
      if (isActiveVideo) {
        handleCaptureVideoFrame();
      }
      const targetIdx = overrideSentence ? overrideSentence.index : currentSentenceIndex;
      const targetTime = overrideSentence ? overrideSentence.start : currentTimeSec;
      const targetSentence = activeLecture?.sentences[targetIdx];

      if (
        activeSavedThread &&
        Math.abs(activeSavedThread.anchorSentenceIndex - targetIdx) > 1
      ) {
        setActiveThreadId(null);
        setDraftMessages([]);
      }
      setDraftAnchor({
        timeSec: targetTime,
        sentenceIndex: targetIdx,
        text: targetSentence?.text || '',
      });
      setIsInterruptOpen(true);
      if (document.fullscreenElement) {
        setIsFullscreenTutorOpen(true);
      }
      setMobileView('tutor');
      if (!isOfflineMode && interactionMode === 'live' && tutorVoiceEnabled) {
        setLiveAutoStartNonce((n) => n + 1);
      }
    },
    [
      pauseLecture,
      seekTo,
      isActiveVideo,
      handleCaptureVideoFrame,
      currentSentenceIndex,
      currentTimeSec,
      activeLecture,
      activeSavedThread,
      interactionMode,
      isOfflineMode,
      tutorVoiceEnabled,
    ]
  );

  const [videoOsd, setVideoOsd] = useState<{ label: string; nonce: number } | null>(null);

  const flashVideoOsd = useCallback((label: string) => {
    setVideoOsd((prev) => ({ label, nonce: (prev?.nonce || 0) + 1 }));
  }, []);

  const handleSetPlaybackRate = useCallback(
    (rate: number) => {
      setPlaybackRate(rate);
      flashVideoOsd(`Speed: ${rate}x`);
    },
    [flashVideoOsd]
  );

  const setMediaMuted = useCallback(
    (muted: boolean) => {
      const el = getActiveMediaEl();
      if (!el) return;
      el.muted = muted;
      if (isActiveVideo) flashVideoOsd(muted ? 'Muted' : 'Unmuted');
    },
    [getActiveMediaEl, isActiveVideo, flashVideoOsd]
  );

  const toggleMediaMute = useCallback(() => {
    const el = getActiveMediaEl();
    if (!el) return;
    setMediaMuted(!el.muted);
  }, [getActiveMediaEl, setMediaMuted]);

  const seekToSentenceIndex = useCallback(
    (index: number) => {
      if (!activeLecture || activeLecture.sentences.length === 0) return;
      const clampedIdx = Math.max(0, Math.min(activeLecture.sentences.length - 1, index));
      const target = activeLecture.sentences[clampedIdx];
      if (target) seekTo(target.start);
    },
    [activeLecture, seekTo]
  );

  const cycleTutorStyle = useCallback(() => {
    const order: TutorStyle[] = ['concise', 'socratic', 'deep-dive'];
    setTutorStyle((prev) => order[(order.indexOf(prev) + 1) % order.length]);
  }, []);

  const handleStartFreshThread = useCallback(() => {
    setActiveThreadId(null);
    setDraftMessages([]);
    if (activeLecture) {
      setDraftAnchor({
        timeSec: currentTimeSec,
        sentenceIndex: currentSentenceIndex,
        text: activeLecture.sentences[currentSentenceIndex]?.text || '',
      });
    }
  }, [activeLecture, currentTimeSec, currentSentenceIndex]);

  const closeAllModals = useCallback((): boolean => {
    let closed = false;
    if (isShortcutsOpen) {
      setIsShortcutsOpen(false);
      closed = true;
    }
    if (isLibraryOpen) {
      setIsLibraryOpen(false);
      closed = true;
    }
    if (isUploadOpen) {
      setAutoResumePendingTx(false);
      setIsUploadOpen(false);
      closed = true;
    }
    if (isApiKeyOpen) {
      setIsApiKeyOpen(false);
      closed = true;
    }
    if (exportLectureTarget) {
      setExportLectureTarget(null);
      closed = true;
    }
    if (tutorPanelRef.current?.dismissLightbox()) {
      closed = true;
    }
    if (!closed && isFullscreen && isFullscreenTutorOpen) {
      setIsFullscreenTutorOpen(false);
      closed = true;
    }
    return closed;
  }, [
    isShortcutsOpen,
    isLibraryOpen,
    isUploadOpen,
    isApiKeyOpen,
    exportLectureTarget,
    isFullscreen,
    isFullscreenTutorOpen,
  ]);

  const handleSignIn = useCallback(async (): Promise<User | null> => {
    if (isEmbeddedIframe()) {
      setAuthBanner({
        message: 'Google Sign-In works best in a full browser window.',
        showStandaloneLink: true,
      });
    }
    const res = await signInWithGoogle();
    if (res.user) {
      setAuthBanner(null);
      showToast(`Signed in as ${res.user.displayName || res.user.email}`);
      return res.user;
    }
    if (res.needsStandaloneBrowser || res.errorMessage) {
      setAuthBanner({
        message: res.errorMessage || 'Unable to complete sign-in here.',
        showStandaloneLink: Boolean(res.needsStandaloneBrowser),
      });
    }
    return null;
  }, [showToast]);

  const handleSignOut = async () => {
    await signOutUser();
    setActiveLectureId('demo-attention-lecture');
    setActiveThreadId(null);
    setDraftMessages([]);
    persistSnapshot({ lectureId: 'demo-attention-lecture', currentTimeSec: 0, wasPlaying: false });
    showToast('Signed out.');
  };

  latestThreadStateRef.current = {
    activeLecture,
    activeThreadId,
    activeSavedThread,
    activeMessages,
    draftAnchor,
    currentTimeSec,
    currentSentenceIndex,
    spoilerMode,
    tutorStyle,
    useLocalLibrary,
  };

  const handleAppendMessages = useCallback(async (newMsgs: QaMessage[], mode: InteractionMode) => {
    const snap = latestThreadStateRef.current;
    if (!snap.activeLecture || newMsgs.length === 0) return;

    const combined = [...snap.activeMessages, ...newMsgs];
    const currentUser = snap.useLocalLibrary ? null : getFirebaseAuth()?.currentUser || null;

    // Update ref synchronously so back-to-back calls before the next render append sequentially
    latestThreadStateRef.current = {
      ...snap,
      activeMessages: combined,
    };

    if (snap.useLocalLibrary) {
      const existingId = snap.activeSavedThread?.id || snap.activeThreadId;
      const threadId = existingId || `qa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const anchorTime = snap.activeSavedThread
        ? snap.activeSavedThread.anchorTimeSec
        : snap.draftAnchor?.timeSec ?? snap.currentTimeSec;
      const anchorIdx = snap.activeSavedThread
        ? snap.activeSavedThread.anchorSentenceIndex
        : snap.draftAnchor?.sentenceIndex ?? snap.currentSentenceIndex;
      const anchorText = snap.activeSavedThread
        ? snap.activeSavedThread.anchorSentenceText
        : snap.draftAnchor?.text || snap.activeLecture.sentences[anchorIdx]?.text || '';
      const firstUserMsg = combined.find((m) => m.role === 'user');
      const title =
        snap.activeSavedThread?.title ||
        (firstUserMsg?.text || 'Lecture Q&A').slice(0, 120);
      const now = Date.now();

      const updatedRecord: QaThreadRecord = {
        id: threadId,
        ownerId: 'local',
        lectureId: snap.activeLecture.id,
        anchorTimeSec: Number(anchorTime.toFixed(2)),
        anchorSentenceIndex: anchorIdx,
        anchorSentenceText: anchorText,
        title,
        spoilerMode: snap.spoilerMode,
        tutorStyle: snap.tutorStyle,
        interactionMode: mode,
        messages: combined,
        messageCount: combined.length,
        createdAtMs: snap.activeSavedThread?.createdAtMs || now,
        updatedAtMs: now,
      };

      latestThreadStateRef.current = {
        ...latestThreadStateRef.current,
        activeThreadId: threadId,
      };

      setActiveThreadId(threadId);
      setDraftMessages(combined);
      setLocalThreads((prev) => {
        const exists = prev.some((t) => t.id === threadId);
        const next = exists
          ? prev.map((t) => (t.id === threadId ? updatedRecord : t))
          : [...prev, updatedRecord];
        next.sort((a, b) => a.anchorTimeSec - b.anchorTimeSec || b.updatedAtMs - a.updatedAtMs);
        saveLocalThreads(next);
        return next;
      });
      return;
    }

    if (currentUser) {
      const existingId = snap.activeSavedThread?.id || snap.activeThreadId;
      const isNew = !existingId;
      const threadId = existingId || `qa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const anchorTime = snap.activeSavedThread
        ? snap.activeSavedThread.anchorTimeSec
        : snap.draftAnchor?.timeSec ?? snap.currentTimeSec;
      const anchorIdx = snap.activeSavedThread
        ? snap.activeSavedThread.anchorSentenceIndex
        : snap.draftAnchor?.sentenceIndex ?? snap.currentSentenceIndex;
      const anchorText = snap.activeSavedThread
        ? snap.activeSavedThread.anchorSentenceText
        : snap.draftAnchor?.text || snap.activeLecture.sentences[anchorIdx]?.text || '';
      const firstUserMsg = combined.find((m) => m.role === 'user');
      const title =
        snap.activeSavedThread?.title ||
        (firstUserMsg?.text || 'Voice Question').slice(0, 120);

      latestThreadStateRef.current = {
        ...latestThreadStateRef.current,
        activeThreadId: threadId,
      };

      setActiveThreadId(threadId);
      setDraftMessages(combined);

      await saveQaThreadDoc(
        currentUser.uid,
        {
          id: threadId,
          lectureId: snap.activeLecture.id,
          anchorTimeSec: anchorTime,
          anchorSentenceIndex: anchorIdx,
          anchorSentenceText: anchorText,
          title,
          spoilerMode: snap.spoilerMode,
          tutorStyle: snap.tutorStyle,
          interactionMode: mode,
          messages: combined,
        },
        isNew
      );
    } else {
      setDraftMessages(combined);
      if (!snap.draftAnchor) {
        const nextAnchor = {
          timeSec: snap.currentTimeSec,
          sentenceIndex: snap.currentSentenceIndex,
          text: snap.activeLecture.sentences[snap.currentSentenceIndex]?.text || '',
        };
        latestThreadStateRef.current = {
          ...latestThreadStateRef.current,
          draftAnchor: nextAnchor,
        };
        setDraftAnchor(nextAnchor);
      }
    }
  }, []);

  const handleSaveCurrentThread = async () => {
    if (!activeLecture || draftMessages.length === 0) return;

    const threadId = `qa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const anchorTime = draftAnchor?.timeSec ?? currentTimeSec;
    const anchorIdx = draftAnchor?.sentenceIndex ?? currentSentenceIndex;
    const anchorText = draftAnchor?.text || activeLecture.sentences[anchorIdx]?.text || '';
    const firstUserMsg = draftMessages.find((m) => m.role === 'user');
    const title = (firstUserMsg?.text || 'Lecture Q&A').slice(0, 120);

    if (useLocalLibrary) {
      const now = Date.now();
      const record: QaThreadRecord = {
        id: threadId,
        ownerId: 'local',
        lectureId: activeLecture.id,
        anchorTimeSec: Number(anchorTime.toFixed(2)),
        anchorSentenceIndex: anchorIdx,
        anchorSentenceText: anchorText,
        title,
        spoilerMode,
        tutorStyle,
        interactionMode: isOfflineMode ? 'chat' : interactionMode,
        messages: draftMessages,
        messageCount: draftMessages.length,
        createdAtMs: now,
        updatedAtMs: now,
      };
      setLocalThreads((prev) => {
        const next = [...prev, record].sort(
          (a, b) => a.anchorTimeSec - b.anchorTimeSec || b.updatedAtMs - a.updatedAtMs
        );
        saveLocalThreads(next);
        return next;
      });
      setActiveThreadId(threadId);
      showToast('Q&A marker saved locally on this device!');
      return;
    }

    let currentUser = getFirebaseAuth()?.currentUser || null;
    if (!currentUser) {
      currentUser = await handleSignIn();
      if (!currentUser) return;
    }

    await saveQaThreadDoc(
      currentUser.uid,
      {
        id: threadId,
        lectureId: activeLecture.id,
        anchorTimeSec: anchorTime,
        anchorSentenceIndex: anchorIdx,
        anchorSentenceText: anchorText,
        title,
        spoilerMode,
        tutorStyle,
        interactionMode,
        messages: draftMessages,
      },
      true
    );
    setActiveThreadId(threadId);
    showToast('Q&A marker saved to your timeline!');
  };

  const handleSaveUploadedLecture = async (payload: {
    audioFile: File;
    title: string;
    speaker: string;
    description: string;
    durationSec: number;
    sentences: TranscriptSentence[];
  }) => {
    const isVid = isVideoBlob(payload.audioFile);
    const lectureId = `lec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (!useLocalLibrary) {
      let currentUser = getFirebaseAuth()?.currentUser || null;
      if (!currentUser) {
        currentUser = await handleSignIn();
        if (!currentUser) {
          throw new Error('Sign in with Google to save lectures to your synced library.');
        }
      }

      const persisted = await saveAudioBlob(lectureId, payload.audioFile);
      await createLectureDoc(currentUser.uid, {
        id: lectureId,
        title: payload.title,
        speaker: payload.speaker,
        description: payload.description,
        audioFileName: payload.audioFile.name,
        durationSec: payload.durationSec,
        sentences: payload.sentences,
      });

      const refreshedCache = await listCachedAudioIds();
      setCachedAudioIds(refreshedCache);
      setActiveLectureId(lectureId);
      persistSnapshot({ lectureId, currentTimeSec: 0, wasPlaying: false });
      setMobileView('transcript');
      showToast(
        persisted
          ? `${isVid ? 'Video lecture' : 'Lecture'} saved and ready to play!`
          : `${isVid ? 'Video' : 'Recording'} ready to play! (Too large for offline cache — re-attach if you reload.)`
      );
      return;
    }

    // On-device library mode (100% Offline Local LLM mode or no Firebase config)
    const persisted = await saveAudioBlob(lectureId, payload.audioFile);
    const now = Date.now();
    const newLocal: LectureRecord = {
      id: lectureId,
      ownerId: 'local',
      title: payload.title,
      speaker: payload.speaker,
      description: payload.description,
      audioFileName: payload.audioFile.name,
      durationSec: payload.durationSec,
      sentenceCount: payload.sentences.length,
      sentences: payload.sentences,
      lastPositionSec: 0,
      lastSentenceIndex: 0,
      createdAtMs: now,
      updatedAtMs: now,
    };
    const nextLocal = [newLocal, ...localLectures];
    setLocalLectures(nextLocal);
    saveLocalLectures(nextLocal);

    const refreshedCache = await listCachedAudioIds();
    setCachedAudioIds(refreshedCache);
    setActiveLectureId(lectureId);
    persistSnapshot({ lectureId, currentTimeSec: 0, wasPlaying: false });
    setMobileView('transcript');
    showToast(
      persisted
        ? `${isVid ? 'Video lecture' : 'Lecture'} saved on this device!`
        : `${isVid ? 'Video' : 'Recording'} ready to play! (Too large for browser offline cache — re-attach if you reload.)`
    );
  };

  const handleAttachLocalAudio = async (lectureId: string, file: File) => {
    const isVid = isVideoBlob(file);
    const persisted = await saveAudioBlob(lectureId, file);
    const refreshed = await listCachedAudioIds();
    setCachedAudioIds(refreshed);
    showToast(
      persisted
        ? `${isVid ? 'Video' : 'Audio'} attached to this device!`
        : `${isVid ? 'Video' : 'Audio'} ready for this session!`
    );
  };

  const resolveAudioBlob = useCallback(async (lecture: LectureRecord): Promise<Blob | null> => {
    if (lecture.isDemo && lecture.demoAudioUrl) {
      const resp = await fetch(lecture.demoAudioUrl);
      if (!resp.ok) return null;
      return await resp.blob();
    }
    return await getAudioBlob(lecture.id);
  }, []);

  const handleImportBundle = async (bundle: UnpackedBundle) => {
    const src = bundle.manifest.lecture;
    const isVid = isVideoBlob(bundle.audioFile) || isVideoLecture({ audioFileName: src.audioFileName });

    if (useLocalLibrary) {
      const lectureId = `lec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      if (bundle.audioFile) {
        await saveAudioBlob(lectureId, bundle.audioFile);
      }
      const now = Date.now();
      const imported: LectureRecord = {
        id: lectureId,
        ownerId: 'local',
        title: src.title || 'Imported Lecture',
        speaker: src.speaker || '',
        description: src.description || '',
        audioFileName: src.audioFileName || bundle.audioFile?.name || 'lecture.mp3',
        durationSec: src.durationSec || 0,
        sentenceCount: src.sentences.length,
        sentences: src.sentences,
        lastPositionSec: src.lastPositionSec || 0,
        lastSentenceIndex: src.lastSentenceIndex || 0,
        createdAtMs: now,
        updatedAtMs: now,
      };
      const nextLocal = [imported, ...localLectures];
      setLocalLectures(nextLocal);
      saveLocalLectures(nextLocal);

      const importedThreadsRaw = Array.isArray(bundle.manifest.threads) ? bundle.manifest.threads : [];
      if (importedThreadsRaw.length > 0) {
        const addedThreads: QaThreadRecord[] = [];
        for (let i = 0; i < importedThreadsRaw.length; i++) {
          const t = importedThreadsRaw[i];
          if (!t || !Array.isArray(t.messages) || t.messages.length === 0) continue;
          addedThreads.push({
            id: `qa-${now + i}-${Math.random().toString(36).slice(2, 6)}`,
            ownerId: 'local',
            lectureId,
            anchorTimeSec: Number(t.anchorTimeSec || 0),
            anchorSentenceIndex: Number(t.anchorSentenceIndex || 0),
            anchorSentenceText: String(t.anchorSentenceText || ''),
            title: String(t.title || 'Q&A Bookmark'),
            spoilerMode: t.spoilerMode === 'full-context' ? 'full-context' : 'no-spoilers',
            tutorStyle:
              t.tutorStyle === 'socratic' || t.tutorStyle === 'deep-dive' ? t.tutorStyle : 'concise',
            interactionMode: t.interactionMode === 'live' ? 'live' : 'chat',
            messages: t.messages,
            messageCount: t.messages.length,
            createdAtMs: now,
            updatedAtMs: now,
          });
        }
        if (addedThreads.length > 0) {
          setLocalThreads((prev) => {
            const next = [...prev, ...addedThreads].sort(
              (a, b) => a.anchorTimeSec - b.anchorTimeSec || b.updatedAtMs - a.updatedAtMs
            );
            saveLocalThreads(next);
            return next;
          });
        }
      }

      const refreshedCache = await listCachedAudioIds();
      setCachedAudioIds(refreshedCache);
      setActiveLectureId(lectureId);
      persistSnapshot({ lectureId, currentTimeSec: src.lastPositionSec || 0, wasPlaying: false });
      setMobileView('transcript');
      showToast(
        bundle.audioFile
          ? `Imported "${src.title}" with ${isVid ? 'video' : 'audio'} & transcript!`
          : `Imported "${src.title}" transcript!`
      );
      return;
    }

    let currentUser = getFirebaseAuth()?.currentUser || null;
    if (!currentUser) {
      currentUser = await handleSignIn();
      if (!currentUser) {
        throw new Error('Sign in with Google to import this lecture bundle.');
      }
    }

    const existingSynced = userLectures.find((l) => l.id === src.id);

    if (existingSynced) {
      if (bundle.audioFile) {
        await saveAudioBlob(existingSynced.id, bundle.audioFile);
        const refreshed = await listCachedAudioIds();
        setCachedAudioIds(refreshed);
      }
      setActiveLectureId(existingSynced.id);
      persistSnapshot({ lectureId: existingSynced.id });
      setMobileView('transcript');
      showToast(
        bundle.audioFile
          ? `Attached ${isVid ? 'video' : 'audio'} to your synced lecture!`
          : 'Opened your synced lecture!'
      );
      return;
    }

    const lectureId = `lec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    if (bundle.audioFile) {
      await saveAudioBlob(lectureId, bundle.audioFile);
    }

    await createLectureDoc(currentUser.uid, {
      id: lectureId,
      title: src.title || 'Imported Lecture',
      speaker: src.speaker || '',
      description: src.description || '',
      audioFileName: src.audioFileName || bundle.audioFile?.name || 'lecture.mp3',
      durationSec: src.durationSec || 0,
      sentences: src.sentences,
    });

    const importedThreads = Array.isArray(bundle.manifest.threads) ? bundle.manifest.threads : [];
    for (let i = 0; i < importedThreads.length; i++) {
      const t = importedThreads[i];
      if (!t || !Array.isArray(t.messages) || t.messages.length === 0) continue;
      const newThreadId = `qa-${Date.now() + i}-${Math.random().toString(36).slice(2, 6)}`;
      await saveQaThreadDoc(
        currentUser.uid,
        {
          id: newThreadId,
          lectureId,
          anchorTimeSec: Number(t.anchorTimeSec || 0),
          anchorSentenceIndex: Number(t.anchorSentenceIndex || 0),
          anchorSentenceText: String(t.anchorSentenceText || ''),
          title: String(t.title || 'Q&A Bookmark'),
          spoilerMode: t.spoilerMode === 'full-context' ? 'full-context' : 'no-spoilers',
          tutorStyle:
            t.tutorStyle === 'socratic' || t.tutorStyle === 'deep-dive' ? t.tutorStyle : 'concise',
          interactionMode: t.interactionMode === 'live' ? 'live' : 'chat',
          messages: t.messages,
        },
        true
      );
    }

    const refreshedCache = await listCachedAudioIds();
    setCachedAudioIds(refreshedCache);
    setActiveLectureId(lectureId);
    persistSnapshot({ lectureId, currentTimeSec: src.lastPositionSec || 0, wasPlaying: false });
    setMobileView('transcript');
    showToast(
      bundle.audioFile
        ? `Imported "${src.title}" with ${isVid ? 'video' : 'audio'} & transcript!`
        : `Imported "${src.title}" transcript!`
    );
  };

  const handleDeleteLecture = async (lectureId: string) => {
    if (!useLocalLibrary) {
      await deleteLectureDoc(lectureId);
    } else {
      const nextLocal = localLectures.filter((l) => l.id !== lectureId);
      setLocalLectures(nextLocal);
      saveLocalLectures(nextLocal);
      setLocalThreads((prev) => {
        const next = prev.filter((t) => t.lectureId !== lectureId);
        saveLocalThreads(next);
        return next;
      });
    }
    await deleteAudioBlob(lectureId);
    delete positionsMapRef.current[lectureId];
    const refreshed = await listCachedAudioIds();
    setCachedAudioIds(refreshed);
    if (activeLectureId === lectureId) {
      setActiveLectureId('demo-attention-lecture');
      persistSnapshot({ lectureId: 'demo-attention-lecture', currentTimeSec: 0, wasPlaying: false });
    }
    showToast('Lecture removed.');
  };

  const handleDeleteThread = async (threadId: string) => {
    if (useLocalLibrary) {
      setLocalThreads((prev) => {
        const next = prev.filter((t) => t.id !== threadId);
        saveLocalThreads(next);
        return next;
      });
    } else {
      await deleteQaThreadDoc(threadId);
    }
    if (activeThreadId === threadId) {
      setActiveThreadId(null);
      setDraftMessages([]);
    }
    showToast('Q&A marker removed.');
  };

  const handleSelectThread = (thread: QaThreadRecord) => {
    pauseLecture();
    seekTo(thread.anchorTimeSec);
    setActiveThreadId(thread.id);
    setDraftMessages(thread.messages);
    setSpoilerMode(thread.spoilerMode);
    setTutorStyle(thread.tutorStyle);
    setIsInterruptOpen(true);
    if (document.fullscreenElement) {
      setIsFullscreenTutorOpen(true);
    }
    setMobileView('tutor');
  };

  const handleInstallPwa = async () => {
    if (!deferredInstall) return;
    await deferredInstall.prompt();
    const choice = await deferredInstall.userChoice;
    if (choice.outcome === 'accepted') {
      setDeferredInstall(null);
      showToast('Lectura installed!');
    }
  };

  const handleSelectLecture = (lec: LectureRecord) => {
    // Save current lecture position before switching
    persistSnapshot({ wasPlaying: false });
    setActiveLectureId(lec.id);
    const savedPos = positionsMapRef.current[lec.id] ?? lec.lastPositionSec ?? 0;
    persistSnapshot({ lectureId: lec.id, currentTimeSec: savedPos, wasPlaying: false });
    setMobileView('transcript');
  };

  // Shared media element event handlers for both <audio> and <video>
  const handleMediaLoadedMetadata = (e: React.SyntheticEvent<HTMLMediaElement>) => {
    const el = e.currentTarget;
    el.playbackRate = playbackRate;
    if (Number.isFinite(el.duration) && el.duration > 0) {
      setDurationSec(el.duration);
    }

    const restore = pendingRestoreRef.current;
    if (restore && activeLecture && restore.lectureId === activeLecture.id) {
      pendingRestoreRef.current = null;
      const safeMax =
        Number.isFinite(el.duration) && el.duration > 0
          ? Math.max(0, el.duration - 0.5)
          : restore.targetTimeSec;
      const target = Math.min(restore.targetTimeSec, safeMax);
      if (target > 0.5) {
        el.currentTime = target;
        setCurrentTimeSec(target);
      }
      if (restore.shouldAutoPlay && target < safeMax) {
        void el.play().catch(() => {
          setResumePromptSec(target);
        });
      } else if (target > 2) {
        setResumePromptSec(target);
      }
    }

    if (isActiveVideo) {
      window.setTimeout(() => {
        handleCaptureVideoFrame();
      }, 160);
    }
  };

  const handleMediaTimeUpdate = (e: React.SyntheticEvent<HTMLMediaElement>) => {
    const t = e.currentTarget.currentTime;
    setCurrentTimeSec(t);

    // Persist local playback timestamp every ~1 second so refresh resumes smoothly
    const now = Date.now();
    if (now - lastLocalPersistRef.current > 1000) {
      lastLocalPersistRef.current = now;
      persistSnapshot({ currentTimeSec: t });
    }

    // Periodically sync listening/watching progress to Firestore for user-owned lectures
    if (
      user &&
      activeLecture &&
      !activeLecture.isDemo &&
      Math.abs(t - lastSavedProgressRef.current) > 6
    ) {
      lastSavedProgressRef.current = t;
      const idx = findActiveSentenceIndex(activeLecture.sentences, t);
      void updateLectureProgress(activeLecture.id, t, idx).catch(() => {});
    }
  };

  const handleMediaPlay = () => {
    setIsPlaying(true);
    setResumePromptSec(null);
    persistSnapshot({ wasPlaying: true });
  };

  const handleMediaPause = () => {
    setIsPlaying(false);
    const el = getActiveMediaEl();
    const t = el?.currentTime ?? currentTimeSec;
    if (isActiveVideo) {
      handleCaptureVideoFrame();
    }
    persistSnapshot({ currentTimeSec: t, wasPlaying: false });
    if (activeLecture && !activeLecture.isDemo) {
      const idx = findActiveSentenceIndex(activeLecture.sentences, t);
      if (useLocalLibrary) {
        setLocalLectures((prev) => {
          const next = prev.map((l) =>
            l.id === activeLecture.id
              ? { ...l, lastPositionSec: Number(t.toFixed(2)), lastSentenceIndex: idx, updatedAtMs: Date.now() }
              : l
          );
          saveLocalLectures(next);
          return next;
        });
      } else if (user) {
        lastSavedProgressRef.current = t;
        void updateLectureProgress(activeLecture.id, t, idx).catch(() => {});
      }
    }
  };

  const handleMediaEnded = () => {
    setIsPlaying(false);
    persistSnapshot({ wasPlaying: false });
  };

  const handleMediaSeeked = () => {
    if (isActiveVideo) {
      handleCaptureVideoFrame();
    }
  };

  const currentSentenceText =
    activeLecture?.sentences[currentSentenceIndex]?.text || '';

  // Keep fresh snapshot + handlers ref for zero-rebind global hotkeys and window.__LECTURA__ CDP bridge
  const buildStateSnapshot = (): LecturaStateSnapshot => {
    const mediaEl = getActiveMediaEl();
    const tutorInternal = tutorPanelRef.current?.getState();
    const transcriptInternal = transcriptViewRef.current?.getState();
    const allLectures = demoLecture ? [demoLecture, ...userLectures] : userLectures;
    const activeModal: LecturaStateSnapshot['ui']['activeModal'] = isShortcutsOpen
      ? 'shortcuts'
      : isLibraryOpen
        ? 'library'
        : isUploadOpen
          ? 'upload'
          : isApiKeyOpen
            ? 'api-key'
            : exportLectureTarget
              ? 'export'
              : null;

    return {
      version: '1.0',
      ready: Boolean(activeLecture),
      lecture: activeLecture
        ? {
            id: activeLecture.id,
            title: activeLecture.title,
            speaker: activeLecture.speaker,
            isVideo: isActiveVideo,
            durationSec: durationSec || activeLecture.durationSec,
            sentenceCount: activeLecture.sentences.length,
            hasMedia: Boolean(audioSrc),
          }
        : null,
      playback: {
        isPlaying,
        currentTimeSec: Number(currentTimeSec.toFixed(2)),
        durationSec: Number((durationSec || activeLecture?.durationSec || 0).toFixed(2)),
        playbackRate,
        muted: Boolean(mediaEl?.muted),
        currentSentenceIndex,
        currentSentenceText,
        isFullscreen,
        isFullscreenTutorOpen,
      },
      tutor: {
        interactionMode: isOfflineMode ? 'chat' : interactionMode,
        panelTab: tutorInternal?.panelTab ?? 'active',
        spoilerMode,
        tutorStyle,
        webSearchEnabled: isOfflineMode ? false : webSearchEnabled,
        tutorVoiceEnabled,
        includeVideoFrame,
        isOfflineMode,
        localModel: aiSettings.local.model,
        isLiveActive,
        liveStatus: tutorInternal?.liveStatus ?? 'idle',
        liveMuted: tutorInternal?.liveMuted ?? false,
        isSendingChat: tutorInternal?.isSendingChat ?? false,
        speakingMsgId: tutorInternal?.speakingMsgId ?? null,
        activeThreadId,
        activeThreadSaved: Boolean(activeSavedThread),
        messageCount: activeMessages.length,
        threadCount: lectureThreads.length,
        messages: activeMessages.map((m) => ({
          id: m.id,
          role: m.role,
          text: m.text,
          mode: m.mode,
        })),
        tutorPanelWidthPx,
        isTutorResized: tutorPanelWidthPx !== null,
      },
      ui: {
        activeModal,
        mobileView,
        transcriptCollapsed,
        autoFollow: transcriptInternal?.autoFollow ?? true,
        transcriptSearch: transcriptInternal?.searchQuery ?? '',
        isSignedIn: Boolean(user),
      },
      lectures: allLectures.map((l) => ({
        id: l.id,
        title: l.title,
        speaker: l.speaker,
        sentenceCount: l.sentences.length,
        isDemo: Boolean(l.isDemo),
      })),
      threads: lectureThreads.map((t) => ({
        id: t.id,
        title: t.title,
        anchorTimeSec: t.anchorTimeSec,
        anchorSentenceIndex: t.anchorSentenceIndex,
        messageCount: t.messages.length,
      })),
    };
  };

  const actionHandlers: Record<string, LecturaActionHandler> = {
    // Playback
    play: async () => {
      const el = getActiveMediaEl();
      if (el && audioSrc) {
        setResumePromptSec(null);
        setIsInterruptOpen(false);
        await el.play();
      }
    },
    pause: () => pauseLecture(),
    togglePlay: () => togglePlay(),
    seek: (p) => {
      const t = Number(p?.timeSec ?? p?.seconds ?? 0);
      if (Number.isFinite(t)) seekTo(t);
    },
    skip: (p) => {
      const d = Number(p?.deltaSec ?? p?.seconds ?? 0);
      if (Number.isFinite(d)) skipBy(d);
    },
    seekToSentence: (p) => {
      const idx = Number(p?.index ?? 0);
      if (Number.isFinite(idx)) seekToSentenceIndex(idx);
    },
    prevSentence: () => seekToSentenceIndex(currentSentenceIndex - 1),
    nextSentence: () => seekToSentenceIndex(currentSentenceIndex + 1),
    setSpeed: (p) => {
      const r = Number(p?.rate ?? 1);
      if (Number.isFinite(r) && r >= 0.5 && r <= 3) handleSetPlaybackRate(r);
    },
    cycleSpeed: () => cycleRate(),
    toggleMute: () => toggleMediaMute(),
    setMuted: (p) => setMediaMuted(Boolean(p?.muted)),
    toggleFullscreen: () => toggleVideoFullscreen(),

    // AI Tutor
    pauseAndAsk: (p) => {
      const idx = p?.sentenceIndex;
      if (typeof idx === 'number' && activeLecture?.sentences[idx]) {
        handlePauseAndAsk(activeLecture.sentences[idx]);
      } else {
        handlePauseAndAsk();
      }
      if (isOfflineMode || interactionMode !== 'live' || !tutorVoiceEnabled) {
        tutorPanelRef.current?.focusComposer();
      }
    },
    resumeLecture: async () => {
      await tutorPanelRef.current?.doneAndResume();
    },
    focusComposer: () => {
      setMobileView('tutor');
      if (isFullscreen) setIsFullscreenTutorOpen(true);
      tutorPanelRef.current?.focusComposer();
    },
    setDraft: (p) => {
      setMobileView('tutor');
      tutorPanelRef.current?.setDraft(String(p?.text ?? ''));
    },
    askQuestion: async (p) => {
      const text = String(p?.text ?? '').trim();
      if (!text) throw new Error('askQuestion requires { text: string }');
      setMobileView('tutor');
      if (isFullscreen) setIsFullscreenTutorOpen(true);
      await tutorPanelRef.current?.askQuestion(text);
    },
    setSpoilerMode: (p) => {
      const mode = p?.mode === 'full-context' ? 'full-context' : 'no-spoilers';
      setSpoilerMode(mode);
    },
    toggleSpoilerMode: () => {
      setSpoilerMode((prev) => (prev === 'no-spoilers' ? 'full-context' : 'no-spoilers'));
    },
    setTutorStyle: (p) => {
      const s = p?.style;
      if (s === 'concise' || s === 'socratic' || s === 'deep-dive') setTutorStyle(s);
    },
    cycleTutorStyle: () => cycleTutorStyle(),
    setInteractionMode: (p) => {
      if (isOfflineMode) return;
      const m = p?.mode === 'live' ? 'live' : 'chat';
      tutorPanelRef.current?.setPanelTab('active');
      setInteractionMode(m);
    },
    setTutorTab: (p) => {
      const t = p?.tab === 'history' ? 'history' : 'active';
      tutorPanelRef.current?.setPanelTab(t);
    },
    toggleTutorHistory: () => tutorPanelRef.current?.toggleHistoryTab(),
    setWebSearch: (p) => {
      if (!isOfflineMode) setWebSearchEnabled(Boolean(p?.enabled));
    },
    toggleWebSearch: () => {
      if (!isOfflineMode) setWebSearchEnabled((v) => !v);
    },
    setTutorVoice: (p) => {
      if (!isOfflineMode) handleTutorVoiceEnabledChange(Boolean(p?.enabled));
    },
    toggleTutorVoice: () => {
      if (!isOfflineMode) handleTutorVoiceEnabledChange(!tutorVoiceEnabled);
    },
    setIncludeVideoFrame: (p) => setIncludeVideoFrame(Boolean(p?.enabled)),
    toggleIncludeVideoFrame: () => setIncludeVideoFrame((v) => !v),
    refreshVideoFrame: () => tutorPanelRef.current?.refreshVideoFrame(),
    startLiveVoice: async () => {
      if (isOfflineMode) throw new Error('Live Voice is unavailable in 100% Offline mode.');
      setInteractionMode('live');
      tutorPanelRef.current?.setPanelTab('active');
      await tutorPanelRef.current?.startLiveVoice();
    },
    stopLiveVoice: async () => {
      await tutorPanelRef.current?.stopLiveVoice();
    },
    toggleLiveMute: () => tutorPanelRef.current?.toggleLiveMute(),
    stopAudio: async () => {
      await tutorPanelRef.current?.stopAudio();
    },
    speakMessage: async (p) => {
      const idOrIdx =
        typeof p?.id === 'string' ? p.id : typeof p?.index === 'number' ? p.index : undefined;
      return tutorPanelRef.current?.speakMessage(idOrIdx) ?? false;
    },
    startNewThread: () => handleStartFreshThread(),
    saveThread: async () => {
      await handleSaveCurrentThread();
    },
    selectThread: (p) => {
      let target: QaThreadRecord | undefined;
      if (typeof p?.id === 'string') {
        target = lectureThreads.find((t) => t.id === p.id);
      } else if (typeof p?.index === 'number') {
        target = lectureThreads[p.index];
      }
      if (!target) throw new Error('Thread not found.');
      handleSelectThread(target);
    },
    deleteThread: async (p) => {
      const id = String(p?.id ?? '');
      if (!id) throw new Error('deleteThread requires { id: string }');
      await handleDeleteThread(id);
    },

    // Transcript & Layout
    setTranscriptSearch: (p) => transcriptViewRef.current?.setSearchQuery(String(p?.query ?? '')),
    focusTranscriptSearch: () => {
      setMobileView('transcript');
      if (isActiveVideo && transcriptCollapsed) setTranscriptCollapsed(false);
      window.setTimeout(() => transcriptViewRef.current?.focusSearch(), 0);
    },
    setAutoScroll: (p) => transcriptViewRef.current?.setAutoFollow(Boolean(p?.enabled)),
    toggleAutoScroll: () => transcriptViewRef.current?.toggleAutoFollow(),
    setTranscriptCollapsed: (p) => setTranscriptCollapsed(Boolean(p?.collapsed)),
    toggleTranscriptCollapsed: () => setTranscriptCollapsed((v) => !v),
    setTutorWidth: (p) => {
      const val = p?.widthPx;
      setTutorWidthClamped(val === null || val === undefined ? null : Number(val));
    },
    expandTutorPanel: (p) => stepTutorWidth(Math.abs(Number(p?.deltaPx ?? 64))),
    shrinkTutorPanel: (p) => stepTutorWidth(-Math.abs(Number(p?.deltaPx ?? 64))),
    resetTutorWidth: () => handleResetTutorWidth(),
    setMobileView: (p) => setMobileView(p?.view === 'tutor' ? 'tutor' : 'transcript'),

    // Navigation & Modals
    selectLecture: (p) => {
      const all = demoLecture ? [demoLecture, ...userLectures] : userLectures;
      let target: LectureRecord | undefined;
      if (typeof p?.id === 'string') target = all.find((l) => l.id === p.id);
      else if (typeof p?.index === 'number') target = all[p.index];
      else if (typeof p?.title === 'string') {
        const q = p.title.toLowerCase();
        target = all.find((l) => l.title.toLowerCase().includes(q));
      }
      if (!target) throw new Error('Lecture not found.');
      handleSelectLecture(target);
    },
    openLibrary: () => {
      closeAllModals();
      setIsLibraryOpen(true);
    },
    openUpload: (p) => {
      closeAllModals();
      const rawMode = String(p?.mode ?? 'create');
      const mode: UploadModalMode =
        rawMode === 'podcast' || rawMode === 'podcasts'
          ? 'podcast'
          : rawMode === 'import'
            ? 'import'
            : 'create';
      setAutoResumePendingTx(false);
      setUploadInitialMode(mode);
      setIsUploadOpen(true);
    },
    openExport: () => {
      if (!activeLecture) return;
      closeAllModals();
      setExportLectureTarget(activeLecture);
    },
    openApiKey: () => {
      closeAllModals();
      setIsApiKeyOpen(true);
    },
    openShortcuts: () => {
      setIsShortcutsOpen((v) => !v);
    },
    closeModals: () => closeAllModals(),
  };

  const automationRef = useRef({
    buildStateSnapshot,
    actionHandlers,
    isActiveVideo,
    isOfflineMode,
    isShortcutsOpen,
    isLibraryOpen,
    isUploadOpen,
    isApiKeyOpen,
    hasExportTarget: Boolean(exportLectureTarget),
    flashVideoOsd,
    closeAllModals,
  });
  automationRef.current = {
    buildStateSnapshot,
    actionHandlers,
    isActiveVideo,
    isOfflineMode,
    isShortcutsOpen,
    isLibraryOpen,
    isUploadOpen,
    isApiKeyOpen,
    hasExportTarget: Boolean(exportLectureTarget),
    flashVideoOsd,
    closeAllModals,
  };

  // Expose window.__LECTURA__ CDP / browser-agent bridge + lectura:command CustomEvent listener
  useEffect(() => {
    const proxyHandlers: Record<string, LecturaActionHandler> = {};
    for (const key of Object.keys(automationRef.current.actionHandlers)) {
      proxyHandlers[key] = (payload) => automationRef.current.actionHandlers[key](payload);
    }

    const bridge = createLecturaAgentBridge(
      () => automationRef.current.buildStateSnapshot(),
      proxyHandlers
    );
    window.__LECTURA__ = bridge;
    document.documentElement.dataset.lecturaReady = 'true';

    const onCustomCommand = (ev: Event) => {
      const detail = (ev as CustomEvent<{ action?: string; payload?: Record<string, unknown> }>).detail;
      if (detail?.action) {
        void bridge.dispatch(detail.action, detail.payload);
      }
    };
    window.addEventListener('lectura:command', onCustomCommand);

    return () => {
      window.removeEventListener('lectura:command', onCustomCommand);
      delete window.__LECTURA__;
      delete document.documentElement.dataset.lecturaReady;
    };
  }, []);

  // Comprehensive global keyboard shortcuts
  useEffect(() => {
    const SPEED_MAP: Record<string, number> = {
      '0': 0.75,
      '1': 1,
      '2': 1.25,
      '3': 1.5,
      '4': 1.75,
      '5': 2,
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const cur = automationRef.current;
      const target = e.target as HTMLElement | null;
      const isEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );

      // Escape always works: close active modal/overlay or blur focused input
      if (e.key === 'Escape') {
        if (cur.closeAllModals()) {
          e.preventDefault();
          return;
        }
        if (isEditable && target) {
          target.blur();
          e.preventDefault();
        }
        return;
      }

      if (e.metaKey || e.ctrlKey) return;
      if (isEditable) return;

      const anyModalOpen =
        cur.isLibraryOpen ||
        cur.isUploadOpen ||
        cur.isApiKeyOpen ||
        cur.hasExportTarget ||
        cur.isShortcutsOpen;

      // '?' toggles Keyboard Shortcuts modal even when it's open
      if (e.key === '?' && !e.altKey) {
        if (!anyModalOpen || cur.isShortcutsOpen) {
          e.preventDefault();
          void cur.actionHandlers.openShortcuts();
        }
        return;
      }

      if (anyModalOpen) return;

      // Alt+1 / Alt+2 / Alt+3: Tutor mode & history tabs
      if (e.altKey) {
        if (e.key === '1' && !cur.isOfflineMode) {
          e.preventDefault();
          void cur.actionHandlers.setInteractionMode({ mode: 'live' });
        } else if (e.key === '2') {
          e.preventDefault();
          void cur.actionHandlers.setInteractionMode({ mode: 'chat' });
        } else if (e.key === '3') {
          e.preventDefault();
          void cur.actionHandlers.toggleTutorHistory();
        }
        return;
      }

      // Shift-modified shortcuts
      if (e.shiftKey) {
        const upper = e.key.toUpperCase();
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          void cur.actionHandlers.skip({ deltaSec: -30 });
          if (cur.isActiveVideo) cur.flashVideoOsd('« 30s');
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          void cur.actionHandlers.skip({ deltaSec: 30 });
          if (cur.isActiveVideo) cur.flashVideoOsd('30s »');
          return;
        }
        if (upper === 'R') {
          e.preventDefault();
          void cur.actionHandlers.resumeLecture();
          return;
        }
        if (upper === 'B') {
          e.preventDefault();
          void cur.actionHandlers.saveThread();
          return;
        }
        if (upper === 'G' && cur.isActiveVideo) {
          e.preventDefault();
          void cur.actionHandlers.refreshVideoFrame();
          return;
        }
        if (e.code === 'Digit0' || e.key === ')') {
          e.preventDefault();
          void cur.actionHandlers.resetTutorWidth();
          return;
        }
        if (e.key === '+') {
          e.preventDefault();
          void cur.actionHandlers.expandTutorPanel({ deltaPx: 64 });
          return;
        }
        return;
      }

      const lower = e.key.toLowerCase();

      // Playback
      if (e.code === 'Space' || lower === 'k') {
        e.preventDefault();
        void cur.actionHandlers.togglePlay();
      } else if (e.key === 'ArrowLeft' || lower === 'j') {
        e.preventDefault();
        void cur.actionHandlers.skip({ deltaSec: -10 });
        if (cur.isActiveVideo) cur.flashVideoOsd('« 10s');
      } else if (e.key === 'ArrowRight' || lower === 'l') {
        e.preventDefault();
        void cur.actionHandlers.skip({ deltaSec: 10 });
        if (cur.isActiveVideo) cur.flashVideoOsd('10s »');
      } else if (e.key === ',' || e.key === '[') {
        e.preventDefault();
        void cur.actionHandlers.prevSentence();
      } else if (e.key === '.' || e.key === ']') {
        e.preventDefault();
        void cur.actionHandlers.nextSentence();
      } else if (e.key in SPEED_MAP) {
        e.preventDefault();
        void cur.actionHandlers.setSpeed({ rate: SPEED_MAP[e.key] });
      } else if (lower === 'r') {
        e.preventDefault();
        void cur.actionHandlers.cycleSpeed();
      } else if (lower === 'm') {
        e.preventDefault();
        void cur.actionHandlers.toggleMute();
      } else if (lower === 'f' && cur.isActiveVideo) {
        e.preventDefault();
        void cur.actionHandlers.toggleFullscreen();
      }
      // AI Tutor
      else if (lower === 'i') {
        e.preventDefault();
        void cur.actionHandlers.pauseAndAsk();
      } else if (lower === 'c') {
        e.preventDefault();
        void cur.actionHandlers.focusComposer();
      } else if (lower === 'v' && !cur.isOfflineMode) {
        e.preventDefault();
        void cur.actionHandlers.toggleTutorVoice();
      } else if (lower === 's') {
        e.preventDefault();
        void cur.actionHandlers.toggleSpoilerMode();
      } else if (lower === 't') {
        e.preventDefault();
        void cur.actionHandlers.cycleTutorStyle();
      } else if (lower === 'w' && !cur.isOfflineMode) {
        e.preventDefault();
        void cur.actionHandlers.toggleWebSearch();
      } else if (lower === 'g' && cur.isActiveVideo) {
        e.preventDefault();
        void cur.actionHandlers.toggleIncludeVideoFrame();
      } else if (lower === 'n') {
        e.preventDefault();
        void cur.actionHandlers.startNewThread();
      } else if (lower === 'x') {
        e.preventDefault();
        void cur.actionHandlers.stopAudio();
      }
      // Transcript & Layout
      else if (e.key === '/') {
        e.preventDefault();
        void cur.actionHandlers.focusTranscriptSearch();
      } else if (lower === 'a') {
        e.preventDefault();
        void cur.actionHandlers.toggleAutoScroll();
      } else if (lower === 'h' && cur.isActiveVideo) {
        e.preventDefault();
        void cur.actionHandlers.toggleTranscriptCollapsed();
      } else if (e.key === '=') {
        e.preventDefault();
        void cur.actionHandlers.expandTutorPanel({ deltaPx: 64 });
      } else if (e.key === '-') {
        e.preventDefault();
        void cur.actionHandlers.shrinkTutorPanel({ deltaPx: 64 });
      }
      // Navigation & Modals
      else if (lower === 'o') {
        e.preventDefault();
        void cur.actionHandlers.openLibrary();
      } else if (lower === 'u') {
        e.preventDefault();
        void cur.actionHandlers.openUpload();
      } else if (lower === 'e') {
        e.preventDefault();
        void cur.actionHandlers.openExport();
      } else if (lower === 'p') {
        e.preventDefault();
        void cur.actionHandlers.openApiKey();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div
      ref={appShellRef}
      className="app-shell"
      data-fullscreen={isFullscreen && isActiveVideo ? 'true' : 'false'}
    >
      {!isActiveVideo && (
        <audio
          ref={audioRef}
          src={audioSrc || undefined}
          playsInline
          preload="metadata"
          onLoadedMetadata={handleMediaLoadedMetadata}
          onTimeUpdate={handleMediaTimeUpdate}
          onPlay={handleMediaPlay}
          onPause={handleMediaPause}
          onEnded={handleMediaEnded}
        />
      )}

      <Header
        lectureTitle={activeLecture?.title || (isWaitingForSavedLecture ? 'Resuming lecture...' : 'Loading...')}
        user={user}
        onOpenLibrary={() => setIsLibraryOpen(true)}
        onOpenUpload={() => {
          setAutoResumePendingTx(false);
          setUploadInitialMode('create');
          setIsUploadOpen(true);
        }}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        onSignIn={() => void handleSignIn()}
        onSignOut={() => void handleSignOut()}
        canInstallPwa={Boolean(deferredInstall)}
        onInstallPwa={() => void handleInstallPwa()}
        showKeyButton={!serverAiConfigured}
        hasClientApiKey={Boolean(clientApiKey)}
        isOfflineMode={isOfflineMode}
        localModelName={aiSettings.local.model}
        onOpenApiKey={() => setIsApiKeyOpen(true)}
      />

      {authBanner && (
        <div className="notice-banner" role="alert">
          <span>
            {authBanner.message}{' '}
            {authBanner.showStandaloneLink && (
              <a href={getStandaloneAuthUrl()} target="_blank" rel="noopener noreferrer">
                Open in Browser to Sign In
              </a>
            )}
          </span>
          <button type="button" onClick={() => setAuthBanner(null)} aria-label="Dismiss notice">
            <X size={16} />
          </button>
        </div>
      )}

      {showIosInstallTip && !authBanner && (
        <div className="notice-banner">
          <span>
            Add Lectura to Home Screen: tap <strong>Share</strong> → <strong>Add to Home Screen</strong>.
          </span>
          <button
            type="button"
            onClick={() => {
              dismissIosInstallTip();
              setShowIosInstallTip(false);
            }}
            aria-label="Dismiss install tip"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Clean Mobile Two-Tab Switcher */}
      <nav className="mobile-tabs" aria-label="Workspace sections">
        <div className="mobile-tabs-pill" role="tablist">
          <button
            id="btn-mobile-tab-lecture"
            type="button"
            role="tab"
            aria-selected={mobileView === 'transcript'}
            data-action="mobile-tab-lecture"
            className={`mobile-tab-btn ${mobileView === 'transcript' ? 'active' : ''}`}
            onClick={() => setMobileView('transcript')}
          >
            {isActiveVideo ? <Film size={15} /> : <BookOpen size={15} />}
            <span>{isActiveVideo ? 'Video' : 'Lecture'}</span>
          </button>
          <button
            id="btn-mobile-tab-tutor"
            type="button"
            role="tab"
            aria-selected={mobileView === 'tutor'}
            data-action="mobile-tab-tutor"
            className={`mobile-tab-btn ${mobileView === 'tutor' ? 'active' : ''}`}
            onClick={() => setMobileView('tutor')}
          >
            <Sparkles size={15} />
            <span>AI Tutor</span>
            {lectureThreads.length > 0 && <span className="tab-count">{lectureThreads.length}</span>}
          </button>
        </div>
      </nav>

      {/* Main Split Workspace */}
      <main
        ref={workspaceGridRef}
        className={`workspace-grid${isResizingTutor ? ' is-resizing' : ''}`}
        data-mobile-view={mobileView}
        data-fs-tutor={isFullscreenTutorOpen ? 'open' : 'closed'}
        data-tutor-resized={tutorPanelWidthPx !== null ? 'true' : 'false'}
        style={
          tutorPanelWidthPx !== null
            ? ({ '--tutor-custom-width': `${tutorPanelWidthPx}px` } as React.CSSProperties)
            : undefined
        }
      >
        {/* Left: Lecture Player (Video or Audio) & Synced Transcript */}
        <section className="lecture-column">
          {isWaitingForSavedLecture ? (
            <div className="empty-tutor-state" style={{ padding: 32 }}>
              <p className="empty-tutor-title">Resuming your last lecture...</p>
              <p className="empty-tutor-sub">Restoring synced transcript and local playback position.</p>
            </div>
          ) : activeLecture ? (
            <>
              <div className="lecture-meta-header">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <h1 className="lecture-title">{activeLecture.title}</h1>
                  <div className="lecture-submeta">
                    {isActiveVideo && (
                      <span className="media-kind-badge">
                        <Film size={11} />
                        <span>Video</span>
                      </span>
                    )}
                    {activeLecture.speaker && <span className="lecture-speaker-text">{activeLecture.speaker}</span>}
                    <span className="mono-badge">
                      S#{activeLecture.sentences.length > 0 ? currentSentenceIndex + 1 : 0}/{activeLecture.sentences.length}
                    </span>
                  </div>
                </div>
                <button
                  id="btn-export-lecture"
                  type="button"
                  className="btn btn-secondary btn-sm header-icon-mobile"
                  style={{ flexShrink: 0 }}
                  onClick={() => setExportLectureTarget(activeLecture)}
                  aria-label="Export lecture"
                  aria-keyshortcuts="e"
                  data-action="open-export"
                  title="Export lecture bundle to send to another device (E)"
                >
                  <Share2 size={14} />
                  <span className="hide-mobile">Export</span>
                </button>
              </div>

              {/* Desktop resume chip when restored from previous session */}
              {resumePromptSec !== null && !isPlaying && Boolean(audioSrc) && (
                <div className="desktop-resume-bar">
                  <span>
                    Resumed at <strong>{formatTime(resumePromptSec)}</strong> (Sentence #{currentSentenceIndex + 1})
                  </span>
                  <button
                    type="button"
                    className="btn btn-teal btn-sm"
                    onClick={resumeLecture}
                  >
                    <Play size={13} />
                    <span>Continue Playing</span>
                  </button>
                </div>
              )}

              {!audioSrc && !activeLecture.isDemo && (
                <div className="audio-missing-bar">
                  <span>
                    {useLocalLibrary ? 'Transcript saved locally.' : 'Transcript synced.'} Attach{' '}
                    <strong>{activeLecture.audioFileName || (isActiveVideo ? 'your video' : 'your MP3')}</strong> or
                    import your <strong>.lectura.zip</strong> bundle on this device.
                  </span>
                  <input
                    ref={attachMissingInputRef}
                    type="file"
                    accept={ATTACH_MEDIA_ACCEPT}
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void handleAttachLocalAudio(activeLecture.id, f);
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ flexShrink: 0 }}
                    onClick={() => attachMissingInputRef.current?.click()}
                  >
                    <Upload size={14} />
                    <span>{isActiveVideo ? 'Attach Video' : 'Attach MP3'}</span>
                  </button>
                </div>
              )}

              {isActiveVideo ? (
                <VideoPlayer
                  videoRef={videoRef}
                  src={audioSrc}
                  isPlaying={isPlaying}
                  hasMedia={Boolean(audioSrc)}
                  currentTimeSec={currentTimeSec}
                  durationSec={durationSec || activeLecture.durationSec}
                  playbackRate={playbackRate}
                  currentSentenceIndex={currentSentenceIndex}
                  totalSentences={activeLecture.sentences.length}
                  currentSentenceText={currentSentenceText}
                  threads={lectureThreads}
                  activeThreadId={activeThreadId}
                  isLiveActive={isLiveActive}
                  isOfflineMode={isOfflineMode}
                  transcriptCollapsed={transcriptCollapsed}
                  isFullscreen={isFullscreen}
                  isFullscreenTutorOpen={isFullscreenTutorOpen}
                  osdFeedback={videoOsd}
                  onToggleTranscriptCollapsed={() => setTranscriptCollapsed((v) => !v)}
                  onToggleFullscreen={toggleVideoFullscreen}
                  onToggleFullscreenTutor={() => setIsFullscreenTutorOpen((v) => !v)}
                  onTogglePlay={togglePlay}
                  onSeek={seekTo}
                  onSkip={skipBy}
                  onCycleRate={cycleRate}
                  onSetRate={handleSetPlaybackRate}
                  onPauseAndAsk={() => handlePauseAndAsk()}
                  onSelectThreadPin={handleSelectThread}
                  onLoadedMetadata={handleMediaLoadedMetadata}
                  onTimeUpdate={handleMediaTimeUpdate}
                  onPlay={handleMediaPlay}
                  onPause={handleMediaPause}
                  onEnded={handleMediaEnded}
                  onSeeked={handleMediaSeeked}
                />
              ) : (
                /* Desktop Audio Player Card (hidden on mobile where unified MobilePlayerDock takes over) */
                <div className="desktop-player-wrap">
                  <AudioPlayer
                    isPlaying={isPlaying}
                    hasAudio={Boolean(audioSrc)}
                    currentTimeSec={currentTimeSec}
                    durationSec={durationSec || activeLecture.durationSec}
                    playbackRate={playbackRate}
                    currentSentenceIndex={currentSentenceIndex}
                    totalSentences={activeLecture.sentences.length}
                    threads={lectureThreads}
                    activeThreadId={activeThreadId}
                    isLiveActive={isLiveActive}
                    isOfflineMode={isOfflineMode}
                    onTogglePlay={togglePlay}
                    onSeek={seekTo}
                    onSkip={skipBy}
                    onCycleRate={cycleRate}
                    onPauseAndAsk={() => handlePauseAndAsk()}
                    onSelectThreadPin={handleSelectThread}
                  />
                </div>
              )}

              {(!isActiveVideo || !transcriptCollapsed) && (
                <TranscriptView
                  ref={transcriptViewRef}
                  sentences={activeLecture.sentences}
                  currentSentenceIndex={currentSentenceIndex}
                  isPlaying={isPlaying}
                  spoilerMode={spoilerMode}
                  threads={lectureThreads}
                  onSeekToSentence={(sentence) => seekTo(sentence.start)}
                  onAskAboutSentence={(sentence) => handlePauseAndAsk(sentence)}
                  onOpenSentenceThread={handleSelectThread}
                />
              )}
            </>
          ) : null}
        </section>

        {/* Right: Context-Aware AI Tutor */}
        {activeLecture && (
          <TutorPanel
            ref={tutorPanelRef}
            lecture={activeLecture}
            isVideo={isActiveVideo}
            isFullscreen={isFullscreen}
            isTutorResized={tutorPanelWidthPx !== null}
            isResizingTutor={isResizingTutor}
            onStartTutorResize={handleStartTutorResize}
            onTutorResizeKeyDown={handleTutorResizeKeyDown}
            onResetTutorWidth={handleResetTutorWidth}
            onCloseFullscreenTutor={() => setIsFullscreenTutorOpen(false)}
            includeVideoFrame={includeVideoFrame}
            capturedFrame={capturedFrame}
            currentTimeSec={currentTimeSec}
            currentSentenceIndex={currentSentenceIndex}
            isLecturePlaying={isPlaying}
            isSignedIn={Boolean(user)}
            isOfflineMode={isOfflineMode}
            isLocalLibraryMode={useLocalLibrary}
            localLlmConfig={aiSettings.local}
            localLlmProxyAvailable={localLlmProxyAvailable}
            serverAiConfigured={serverAiConfigured}
            clientApiKey={clientApiKey}
            onOpenApiKey={() => setIsApiKeyOpen(true)}
            spoilerMode={spoilerMode}
            tutorStyle={tutorStyle}
            interactionMode={interactionMode}
            webSearchEnabled={webSearchEnabled}
            tutorVoiceEnabled={tutorVoiceEnabled}
            activeMessages={activeMessages}
            activeThreadId={activeThreadId}
            activeThreadSaved={Boolean(activeSavedThread)}
            threads={lectureThreads}
            isInterruptOpen={isInterruptOpen}
            liveAutoStartNonce={liveAutoStartNonce}
            onSpoilerModeChange={setSpoilerMode}
            onTutorStyleChange={setTutorStyle}
            onInteractionModeChange={setInteractionMode}
            onWebSearchEnabledChange={setWebSearchEnabled}
            onTutorVoiceEnabledChange={handleTutorVoiceEnabledChange}
            onIncludeVideoFrameChange={setIncludeVideoFrame}
            onCaptureVideoFrame={handleCaptureVideoFrame}
            onLiveActiveChange={setIsLiveActive}
            onPauseLecture={pauseLecture}
            onResumeLecture={resumeLecture}
            onJumpToSentence={seekToSentenceIndex}
            onAppendMessages={handleAppendMessages}
            onSaveCurrentThread={handleSaveCurrentThread}
            onStartFreshThread={handleStartFreshThread}
            onSelectThread={handleSelectThread}
            onDeleteThread={handleDeleteThread}
            onNotify={showToast}
          />
        )}
      </main>

      {/* Unified Mobile Bottom Player Dock (replaces desktop transport controls on mobile — zero duplicate players) */}
      {mobileView === 'transcript' && activeLecture && (
        <MobilePlayerDock
          isPlaying={isPlaying}
          hasAudio={Boolean(audioSrc)}
          currentTimeSec={currentTimeSec}
          durationSec={durationSec || activeLecture.durationSec}
          playbackRate={playbackRate}
          threads={lectureThreads}
          activeThreadId={activeThreadId}
          isLiveActive={isLiveActive}
          isOfflineMode={isOfflineMode}
          resumePromptSec={resumePromptSec}
          onTogglePlay={togglePlay}
          onSeek={seekTo}
          onSkip={skipBy}
          onCycleRate={cycleRate}
          onPauseAndAsk={() => handlePauseAndAsk()}
          onSelectThreadPin={handleSelectThread}
          onResumeFromSaved={resumeLecture}
        />
      )}

      <LibraryModal
        isOpen={isLibraryOpen}
        demoLecture={demoLecture}
        userLectures={userLectures}
        activeLectureId={activeLecture?.id || ''}
        cachedAudioIds={cachedAudioIds}
        isSignedIn={Boolean(user)}
        isOfflineMode={isOfflineMode}
        isLocalLibraryMode={useLocalLibrary}
        onClose={() => setIsLibraryOpen(false)}
        onSelectLecture={handleSelectLecture}
        onExportLecture={(lec) => setExportLectureTarget(lec)}
        onDeleteLecture={handleDeleteLecture}
        onAttachLocalAudio={handleAttachLocalAudio}
        onOpenUpload={(mode = 'create') => {
          setAutoResumePendingTx(false);
          setUploadInitialMode(mode);
          setIsUploadOpen(true);
        }}
        onSignIn={() => void handleSignIn()}
      />

      <UploadModal
        isOpen={isUploadOpen}
        initialMode={uploadInitialMode}
        autoResumePending={autoResumePendingTx}
        isSignedIn={Boolean(user)}
        isCloudSyncConfigured={isFirebaseConfigured}
        isOfflineMode={isOfflineMode}
        localLlmConfig={aiSettings.local}
        localLlmProxyAvailable={localLlmProxyAvailable}
        serverAiConfigured={serverAiConfigured}
        clientApiKey={clientApiKey}
        subscribedFeeds={subscribedFeeds}
        onOpenApiKey={() => setIsApiKeyOpen(true)}
        onClose={() => {
          setAutoResumePendingTx(false);
          setIsUploadOpen(false);
        }}
        onSaveLecture={handleSaveUploadedLecture}
        onImportBundle={handleImportBundle}
        onSubscribeFeed={handleSubscribePodcastFeed}
        onToggleAutoCheckFeed={handleToggleAutoCheckFeed}
        onUnsubscribeFeed={handleUnsubscribePodcastFeed}
        onMarkEpisodeImported={handleMarkEpisodeImported}
      />

      <ExportModal
        isOpen={Boolean(exportLectureTarget)}
        lecture={exportLectureTarget}
        threads={
          exportLectureTarget
            ? allThreads.filter((t) => t.lectureId === exportLectureTarget.id)
            : []
        }
        resolveAudioBlob={resolveAudioBlob}
        onClose={() => setExportLectureTarget(null)}
        onNotify={showToast}
      />

      <ApiKeyModal
        isOpen={isApiKeyOpen}
        aiSettings={aiSettings}
        currentKey={clientApiKey}
        serverAiConfigured={serverAiConfigured}
        localLlmProxyAvailable={localLlmProxyAvailable}
        onClose={() => setIsApiKeyOpen(false)}
        onSaveKey={handleSaveClientKey}
        onClearKey={handleClearClientKey}
        onSaveAiSettings={handleSaveAiSettings}
      />

      <ShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
