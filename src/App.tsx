import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { BookOpen, Film, Play, Share2, Sparkles, Upload, X } from 'lucide-react';
import type {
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
  auth,
  createLectureDoc,
  createPodcastFeedDoc,
  deleteLectureDoc,
  deletePodcastFeedDoc,
  deleteQaThreadDoc,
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
import { Header } from './components/Header';
import { AudioPlayer } from './components/AudioPlayer';
import { VideoPlayer } from './components/VideoPlayer';
import { MobilePlayerDock } from './components/MobilePlayerDock';
import { TranscriptView } from './components/TranscriptView';
import { TutorPanel } from './components/TutorPanel';
import { LibraryModal } from './components/LibraryModal';
import { UploadModal, type UploadModalMode } from './components/UploadModal';
import { ApiKeyModal } from './components/ApiKeyModal';
import { ExportModal } from './components/ExportModal';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2];
const CLIENT_KEY_STORAGE = 'lectura_gemini_api_key';
const LOCAL_LECTURES_STORAGE = 'lectura_local_lectures_v1';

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

export default function App() {
  const initialSaved = useMemo(() => loadPersistedPlayback(), []);

  const [user, setUser] = useState<User | null>(null);
  const [authResolved, setAuthResolved] = useState(!isFirebaseConfigured);
  const [lecturesHydrated, setLecturesHydrated] = useState(!isFirebaseConfigured);
  const [authBanner, setAuthBanner] = useState<{ message: string; showStandaloneLink?: boolean } | null>(null);
  const [serverAiConfigured, setServerAiConfigured] = useState<boolean>(true);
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
  const [localLectures, setLocalLectures] = useState<LectureRecord[]>(() =>
    isFirebaseConfigured ? [] : loadLocalLectures()
  );
  const [userThreads, setUserThreads] = useState<QaThreadRecord[]>([]);
  const [userPodcastFeeds, setUserPodcastFeeds] = useState<PodcastFeedRecord[]>([]);
  const [localPodcastFeeds, setLocalPodcastFeeds] = useState<PodcastFeedRecord[]>(() => loadLocalPodcastFeeds());
  const [activeLectureId, setActiveLectureId] = useState<string>(initialSaved.lectureId);
  const [cachedAudioIds, setCachedAudioIds] = useState<Set<string>>(new Set());

  const userLectures = isFirebaseConfigured ? syncedLectures : localLectures;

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
  const [uploadInitialMode, setUploadInitialMode] = useState<UploadModalMode>('create');
  const [autoResumePendingTx, setAutoResumePendingTx] = useState(false);
  const [exportLectureTarget, setExportLectureTarget] = useState<LectureRecord | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [deferredInstall, setDeferredInstall] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosInstallTip, setShowIosInstallTip] = useState(false);
  const attachMissingInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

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

  // Check whether backend already has a server-mounted Gemini secret
  useEffect(() => {
    void fetch('/api/health')
      .then((r) => r.json())
      .then((data) => {
        if (typeof data?.serverAiConfigured === 'boolean') {
          setServerAiConfigured(data.serverAiConfigured);
        }
      })
      .catch(() => {});
  }, []);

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
    normalizeLocalhostForAuth();
  }, []);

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

  // Auth state + strictly auth-gated Firestore realtime listeners
  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setAuthResolved(true);
      setLecturesHydrated(true);
      return;
    }

    let unsubLectures: (() => void) | null = null;
    let unsubThreads: (() => void) | null = null;
    let unsubPodcasts: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, (u) => {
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
  }, [showToast]);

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
    return userThreads.filter((t) => t.lectureId === activeLecture.id);
  }, [userThreads, activeLecture]);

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
      if (interactionMode === 'live') {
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

  // Desktop keyboard shortcuts
  useEffect(() => {
    const FULLSCREEN_SPEED_MAP: Record<string, number> = {
      '0': 0.75,
      '1': 1,
      '2': 1.25,
      '3': 1.5,
      '4': 1.75,
      '5': 2,
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (isLibraryOpen || isUploadOpen || isApiKeyOpen || Boolean(exportLectureTarget)) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        skipBy(-10);
        if (isActiveVideo) flashVideoOsd('« 10s');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        skipBy(10);
        if (isActiveVideo) flashVideoOsd('10s »');
      } else if (e.key.toLowerCase() === 'i') {
        e.preventDefault();
        handlePauseAndAsk();
      } else if (e.key.toLowerCase() === 'f' && isActiveVideo) {
        e.preventDefault();
        toggleVideoFullscreen();
      } else if (document.fullscreenElement && e.key in FULLSCREEN_SPEED_MAP) {
        e.preventDefault();
        handleSetPlaybackRate(FULLSCREEN_SPEED_MAP[e.key]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    togglePlay,
    skipBy,
    handlePauseAndAsk,
    toggleVideoFullscreen,
    handleSetPlaybackRate,
    flashVideoOsd,
    isLibraryOpen,
    isUploadOpen,
    isApiKeyOpen,
    exportLectureTarget,
    isActiveVideo,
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
  };

  const handleAppendMessages = useCallback(async (newMsgs: QaMessage[], mode: InteractionMode) => {
    const snap = latestThreadStateRef.current;
    if (!snap.activeLecture || newMsgs.length === 0) return;

    const combined = [...snap.activeMessages, ...newMsgs];
    const currentUser = auth?.currentUser;

    // Update ref synchronously so back-to-back calls before the next render append sequentially
    latestThreadStateRef.current = {
      ...snap,
      activeMessages: combined,
    };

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
    let currentUser = auth?.currentUser || null;
    if (!currentUser) {
      currentUser = await handleSignIn();
      if (!currentUser) return;
    }

    const threadId = `qa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const anchorTime = draftAnchor?.timeSec ?? currentTimeSec;
    const anchorIdx = draftAnchor?.sentenceIndex ?? currentSentenceIndex;
    const anchorText = draftAnchor?.text || activeLecture.sentences[anchorIdx]?.text || '';
    const firstUserMsg = draftMessages.find((m) => m.role === 'user');
    const title = (firstUserMsg?.text || 'Lecture Q&A').slice(0, 120);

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

    if (isFirebaseConfigured) {
      let currentUser = auth?.currentUser || null;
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

    // Local-only library mode when Firebase config is not present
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

    if (!isFirebaseConfigured) {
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

    let currentUser = auth?.currentUser || null;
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
    if (isFirebaseConfigured) {
      await deleteLectureDoc(lectureId);
    } else {
      const nextLocal = localLectures.filter((l) => l.id !== lectureId);
      setLocalLectures(nextLocal);
      saveLocalLectures(nextLocal);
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
    await deleteQaThreadDoc(threadId);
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
    if (user && activeLecture && !activeLecture.isDemo) {
      lastSavedProgressRef.current = t;
      const idx = findActiveSentenceIndex(activeLecture.sentences, t);
      void updateLectureProgress(activeLecture.id, t, idx).catch(() => {});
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
        onSignIn={() => void handleSignIn()}
        onSignOut={() => void handleSignOut()}
        canInstallPwa={Boolean(deferredInstall)}
        onInstallPwa={() => void handleInstallPwa()}
        showKeyButton={!serverAiConfigured}
        hasClientApiKey={Boolean(clientApiKey)}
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
        <div className="mobile-tabs-pill">
          <button
            id="btn-mobile-tab-lecture"
            type="button"
            className={`mobile-tab-btn ${mobileView === 'transcript' ? 'active' : ''}`}
            onClick={() => setMobileView('transcript')}
          >
            {isActiveVideo ? <Film size={15} /> : <BookOpen size={15} />}
            <span>{isActiveVideo ? 'Video' : 'Lecture'}</span>
          </button>
          <button
            id="btn-mobile-tab-tutor"
            type="button"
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
        className="workspace-grid"
        data-mobile-view={mobileView}
        data-fs-tutor={isFullscreenTutorOpen ? 'open' : 'closed'}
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
                  title="Export lecture bundle to send to another device"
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
                    Transcript synced. Attach{' '}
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
            lecture={activeLecture}
            isVideo={isActiveVideo}
            isFullscreen={isFullscreen}
            onCloseFullscreenTutor={() => setIsFullscreenTutorOpen(false)}
            includeVideoFrame={includeVideoFrame}
            capturedFrame={capturedFrame}
            currentTimeSec={currentTimeSec}
            currentSentenceIndex={currentSentenceIndex}
            isLecturePlaying={isPlaying}
            isSignedIn={Boolean(user)}
            serverAiConfigured={serverAiConfigured}
            clientApiKey={clientApiKey}
            onOpenApiKey={() => setIsApiKeyOpen(true)}
            spoilerMode={spoilerMode}
            tutorStyle={tutorStyle}
            interactionMode={interactionMode}
            webSearchEnabled={webSearchEnabled}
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
            onIncludeVideoFrameChange={setIncludeVideoFrame}
            onCaptureVideoFrame={handleCaptureVideoFrame}
            onLiveActiveChange={setIsLiveActive}
            onPauseLecture={pauseLecture}
            onResumeLecture={resumeLecture}
            onAppendMessages={handleAppendMessages}
            onSaveCurrentThread={handleSaveCurrentThread}
            onStartFreshThread={() => {
              setActiveThreadId(null);
              setDraftMessages([]);
              setDraftAnchor({
                timeSec: currentTimeSec,
                sentenceIndex: currentSentenceIndex,
                text: activeLecture.sentences[currentSentenceIndex]?.text || '',
              });
            }}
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
            ? userThreads.filter((t) => t.lectureId === exportLectureTarget.id)
            : []
        }
        resolveAudioBlob={resolveAudioBlob}
        onClose={() => setExportLectureTarget(null)}
        onNotify={showToast}
      />

      <ApiKeyModal
        isOpen={isApiKeyOpen}
        currentKey={clientApiKey}
        serverAiConfigured={serverAiConfigured}
        onClose={() => setIsApiKeyOpen(false)}
        onSaveKey={handleSaveClientKey}
        onClearKey={handleClearClientKey}
      />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
