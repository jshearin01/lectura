import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FileAudio,
  FileText,
  Film,
  Loader2,
  Lock,
  Package,
  RotateCcw,
  Rss,
  Sparkles,
  StopCircle,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  LocalLlmConfig,
  ParsedPodcastFeed,
  PodcastFeedRecord,
  TranscriptSentence,
} from '../types';
import {
  UPLOAD_MEDIA_ACCEPT,
  isVideoBlob,
  measureMediaDuration,
} from '../lib/mediaUtils';
import { extractTranscriptMetadata, formatTime, parseTranscriptInput } from '../lib/transcriptParser';
import { unpackLectureBundleFile, type UnpackedBundle } from '../lib/lectureBundle';
import {
  clearPendingTranscribeJob,
  createOrResumePendingJob,
  loadPendingTranscribeJob,
  loadPendingTranscribeMedia,
  mergeCompletedChunkSentences,
  runResumableTranscription,
  type PendingTranscribeJob,
  type TranscriptionProgress,
} from '../lib/chunkedTranscriber';
import { PodcastFeedPanel } from './PodcastFeedPanel';

export type UploadModalMode = 'create' | 'podcast' | 'import';

interface UploadModalProps {
  isOpen: boolean;
  initialMode?: UploadModalMode;
  autoResumePending?: boolean;
  isSignedIn: boolean;
  isCloudSyncConfigured?: boolean;
  isOfflineMode: boolean;
  localLlmConfig: LocalLlmConfig;
  localLlmProxyAvailable: boolean;
  serverAiConfigured: boolean;
  clientApiKey: string;
  subscribedFeeds: PodcastFeedRecord[];
  onOpenApiKey: () => void;
  onClose: () => void;
  onSaveLecture: (payload: {
    audioFile: File;
    title: string;
    speaker: string;
    description: string;
    durationSec: number;
    sentences: TranscriptSentence[];
  }) => Promise<void>;
  onImportBundle: (bundle: UnpackedBundle) => Promise<void>;
  onSubscribeFeed: (feed: ParsedPodcastFeed) => Promise<void>;
  onToggleAutoCheckFeed: (feedId: string, autoCheck: boolean) => Promise<void>;
  onUnsubscribeFeed: (feedId: string) => Promise<void>;
  onMarkEpisodeImported: (feedUrl: string, guid: string) => Promise<void>;
}

export const UploadModal: React.FC<UploadModalProps> = ({
  isOpen,
  initialMode = 'create',
  autoResumePending = false,
  isSignedIn,
  isCloudSyncConfigured = true,
  isOfflineMode,
  localLlmConfig,
  localLlmProxyAvailable,
  serverAiConfigured,
  clientApiKey,
  subscribedFeeds,
  onOpenApiKey,
  onClose,
  onSaveLecture,
  onImportBundle,
  onSubscribeFeed,
  onToggleAutoCheckFeed,
  onUnsubscribeFeed,
  onMarkEpisodeImported,
}) => {
  const hasLocalWhisper = Boolean(localLlmConfig.sttBaseUrl.trim());
  const [modalMode, setModalMode] = useState<UploadModalMode>(initialMode);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [durationSec, setDurationSec] = useState(0);
  const [title, setTitle] = useState('');
  const [speaker, setSpeaker] = useState('');
  const [description, setDescription] = useState('');
  const [transcriptTab, setTranscriptTab] = useState<'auto' | 'manual'>(
    isOfflineMode && !hasLocalWhisper ? 'manual' : 'auto'
  );
  const [manualText, setManualText] = useState('');
  const [manualFileName, setManualFileName] = useState('');
  const [autoSentences, setAutoSentences] = useState<TranscriptSentence[]>([]);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isPodcastBusy, setIsPodcastBusy] = useState(false);
  const [podcastBusyLabel, setPodcastBusyLabel] = useState<string | undefined>(undefined);
  const [txProgress, setTxProgress] = useState<TranscriptionProgress | null>(null);
  const [resumedBanner, setResumedBanner] = useState<string | null>(null);

  // Portable .lectura.zip bundle import state
  const [bundleFileName, setBundleFileName] = useState('');
  const [unpackedBundle, setUnpackedBundle] = useState<UnpackedBundle | null>(null);
  const [isUnpacking, setIsUnpacking] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDraggingMedia, setIsDraggingMedia] = useState(false);
  const [isDraggingBundle, setIsDraggingBundle] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const resumedOnceRef = useRef(false);

  const isLocked = isTranscribing || isPodcastBusy;
  const isSelectedVideo = isVideoBlob(audioFile);

  // Prevent browser from navigating away if user drops a file slightly outside the dropzone
  useEffect(() => {
    if (!isOpen) return;
    const preventNav = (e: DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener('dragover', preventNav);
    window.addEventListener('drop', preventNav);
    return () => {
      window.removeEventListener('dragover', preventNav);
      window.removeEventListener('drop', preventNav);
    };
  }, [isOpen]);

  const handlePodcastBusyChange = useCallback((busy: boolean, label?: string) => {
    setIsPodcastBusy(busy);
    setPodcastBusyLabel(label);
  }, []);

  useEffect(() => {
    if (isOpen && !isLocked) {
      setModalMode(isOfflineMode && initialMode === 'podcast' ? 'create' : initialMode);
      if (isOfflineMode && !hasLocalWhisper) {
        setTranscriptTab('manual');
      }
      setError(null);
    }
  }, [isOpen, initialMode, isLocked, isOfflineMode, hasLocalWhisper]);

  // Guard accidental browser tab close while actively downloading or transcribing
  useEffect(() => {
    if (!isLocked) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isLocked]);

  // Block Escape key while modal is locked during transcription or podcast download
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isLocked) {
          e.preventDefault();
          e.stopPropagation();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, isLocked, onClose]);

  const executeJob = async (job: PendingTranscribeJob, transcribeBlob: Blob) => {
    if (isOfflineMode) {
      if (!hasLocalWhisper) {
        setError(
          'Cloud auto-transcription is disabled in 100% Offline mode. Attach an SRT/VTT/TXT/JSON transcript or configure an optional local Whisper server in AI Settings.'
        );
        return;
      }
    } else if (!serverAiConfigured && !clientApiKey) {
      onOpenApiKey();
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setIsTranscribing(true);

    try {
      const { job: finishedJob, sentences } = await runResumableTranscription({
        job,
        file: transcribeBlob,
        clientApiKey,
        localWhisper: isOfflineMode
          ? { config: localLlmConfig, useLocalProxy: localLlmProxyAvailable }
          : null,
        signal: controller.signal,
        onNeedsApiKey: onOpenApiKey,
        onProgress: (prog, updatedJob) => {
          setTxProgress(prog);
          if (updatedJob.title && !title.trim()) setTitle(updatedJob.title);
          if (updatedJob.speaker && !speaker.trim()) setSpeaker(updatedJob.speaker);
          if (updatedJob.description && !description.trim()) setDescription(updatedJob.description);
        },
      });

      setAutoSentences(sentences);
      if (finishedJob.title) setTitle(finishedJob.title);
      if (finishedJob.speaker) setSpeaker(finishedJob.speaker);
      if (finishedJob.description) setDescription(finishedJob.description);
      setResumedBanner(
        finishedJob.isVideoSource && !audioFile
          ? 'Transcription finished! Re-select your video file above to save and start watching.'
          : null
      );
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      setError(
        err instanceof Error
          ? `${err.message} Progress has been saved — tap Resume Transcription to continue.`
          : 'Transcription paused. Progress is saved — tap Resume Transcription to continue.'
      );
    } finally {
      setIsTranscribing(false);
      abortRef.current = null;
    }
  };

  // Automatically restore & resume an interrupted transcription after refresh/reopen
  useEffect(() => {
    if (!isOpen || !autoResumePending || resumedOnceRef.current || isTranscribing) return;
    const pending = loadPendingTranscribeJob();
    if (!pending) return;

    resumedOnceRef.current = true;
    setModalMode('create');
    setTranscriptTab('auto');

    void loadPendingTranscribeMedia().then((cached) => {
      if (!cached) {
        void clearPendingTranscribeJob();
        return;
      }

      if (cached.originalFile) {
        setAudioFile(cached.originalFile);
      }
      setDurationSec(pending.durationSec);
      if (pending.title) setTitle(pending.title);
      if (pending.speaker) setSpeaker(pending.speaker);
      if (pending.description) setDescription(pending.description);

      const doneCount = Object.keys(pending.completedChunks).length;
      const total = pending.chunks.length;

      if (pending.status === 'completed' || doneCount >= total) {
        const merged = mergeCompletedChunkSentences(pending);
        setAutoSentences(merged);
        setTxProgress({
          completedCount: total,
          totalChunks: total,
          percent: 100,
          sentencesSoFar: merged.length,
          elapsedSec: 0,
          etaSec: 0,
          latestSentence: merged[merged.length - 1]?.text || '',
          stageLabel: `Restored finished transcript (${merged.length} sentences). Ready to save!`,
        });
        setResumedBanner(
          cached.originalFile
            ? 'Restored your finished transcription from before refresh.'
            : 'Restored your finished transcript! Re-select your video file above to save & watch.'
        );
      } else {
        setResumedBanner(
          `Resuming transcription from segment ${doneCount + 1} of ${total} (${Math.round(
            (doneCount / total) * 100
          )}% already saved).`
        );
        void executeJob(pending, cached.transcribeBlob);
      }
    });
  }, [isOpen, autoResumePending, isTranscribing, serverAiConfigured, clientApiKey]);

  const manualSentences = useMemo(() => {
    if (!manualText.trim()) return [];
    return parseTranscriptInput(manualText, manualFileName, durationSec);
  }, [manualText, manualFileName, durationSec]);

  const activeSentences = transcriptTab === 'auto' ? autoSentences : manualSentences;

  if (!isOpen) return null;

  const handleRequestClose = () => {
    // Strictly lock modal while transcribing or downloading a podcast episode
    if (isLocked) return;
    onClose();
  };

  const handlePodcastEpisodeReady = async (payload: {
    audioFile: File;
    title: string;
    speaker: string;
    description: string;
    durationSec: number;
    sentences: TranscriptSentence[];
    autoSaveIfSignedIn: boolean;
  }) => {
    if (payload.autoSaveIfSignedIn) {
      await onSaveLecture({
        audioFile: payload.audioFile,
        title: payload.title,
        speaker: payload.speaker,
        description: payload.description,
        durationSec: payload.durationSec,
        sentences: payload.sentences,
      });
      onClose();
      return;
    }

    // If user is not signed in yet, populate the ready-to-save form so zero download/transcription work is lost
    setAudioFile(payload.audioFile);
    setDurationSec(payload.durationSec);
    setTitle(payload.title);
    setSpeaker(payload.speaker);
    setDescription(payload.description);
    setTranscriptTab('auto');
    setAutoSentences(payload.sentences);
    setResumedBanner('Podcast episode downloaded & transcribed — sign in with Google below to save and listen.');
    setModalMode('create');
  };

  const handleBundlePick = async (file: File | null) => {
    if (!file || isTranscribing) return;
    setError(null);
    setIsUnpacking(true);
    setUnpackedBundle(null);
    setBundleFileName(file.name);
    try {
      const bundle = await unpackLectureBundleFile(file);
      setUnpackedBundle(bundle);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not read lecture bundle.');
      setBundleFileName('');
    } finally {
      setIsUnpacking(false);
    }
  };

  const handleAudioPick = async (file: File | null) => {
    if (!file || isTranscribing) return;
    if (file.name.toLowerCase().endsWith('.zip')) {
      setModalMode('import');
      await handleBundlePick(file);
      return;
    }
    setError(null);
    setResumedBanner(null);
    setTxProgress(null);
    setAudioFile(file);
    // Keep any already-completed restored transcript if user is simply re-attaching the matching video file
    const pending = loadPendingTranscribeJob();
    const isReattachingFinished =
      pending &&
      pending.status === 'completed' &&
      pending.fileName === file.name &&
      pending.fileSize === file.size &&
      autoSentences.length > 0;
    if (!isReattachingFinished) {
      setAutoSentences([]);
    }
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '));
    }
    const dur = await measureMediaDuration(file);
    setDurationSec(Number(dur.toFixed(2)));
  };

  const handleTranscriptFilePick = async (file: File | null) => {
    if (!file || isTranscribing) return;
    setError(null);
    const content = await file.text();
    setManualFileName(file.name);
    setManualText(content);
    const meta = extractTranscriptMetadata(content, file.name);
    if (meta.title && !title.trim()) setTitle(meta.title);
    if (meta.speaker && !speaker.trim()) setSpeaker(meta.speaker);
    if (meta.description && !description.trim()) setDescription(meta.description);
  };

  const handleAutoTranscribe = async () => {
    if (!audioFile) {
      setError('Select a video (MP4, WebM, MOV) or audio (MP3, M4A, WAV) file first.');
      return;
    }
    if (isOfflineMode) {
      if (!hasLocalWhisper) {
        setError(
          'Attach an SRT/VTT/TXT/JSON transcript below, or configure an optional local Whisper server in AI Settings.'
        );
        return;
      }
    } else if (!serverAiConfigured && !clientApiKey) {
      onOpenApiKey();
      return;
    }
    const isVid = isVideoBlob(audioFile);
    const maxBytes = isVid ? 2048 * 1024 * 1024 : 150 * 1024 * 1024;
    if (audioFile.size > maxBytes) {
      setError(
        isVid
          ? 'Video file exceeds 2 GB. Please attach an SRT/VTT subtitle file instead.'
          : 'Audio file exceeds 150 MB. Please compress or attach an existing transcript.'
      );
      return;
    }

    setError(null);
    setIsTranscribing(true);
    setTxProgress({
      completedCount: 0,
      totalChunks: 1,
      percent: 2,
      sentencesSoFar: 0,
      elapsedSec: 0,
      etaSec: null,
      latestSentence: '',
      stageLabel: isVid ? 'Inspecting video container...' : 'Preparing audio segments...',
    });

    try {
      const { job, transcribeBlob } = await createOrResumePendingJob(
        audioFile,
        durationSec,
        {
          title: title.trim(),
          speaker: speaker.trim(),
          description: description.trim(),
        },
        (stageLabel) => {
          setTxProgress((prev) => ({
            completedCount: prev?.completedCount ?? 0,
            totalChunks: prev?.totalChunks ?? 1,
            percent: Math.max(4, prev?.percent ?? 4),
            sentencesSoFar: prev?.sentencesSoFar ?? 0,
            elapsedSec: prev?.elapsedSec ?? 0,
            etaSec: null,
            latestSentence: '',
            stageLabel,
          }));
        }
      );
      await executeJob(job, transcribeBlob);
    } catch (err: unknown) {
      setIsTranscribing(false);
      setTxProgress(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Could not prepare this recording for transcription.'
      );
    }
  };

  const handleCancelAndDiscard = async () => {
    abortRef.current?.abort();
    setIsTranscribing(false);
    setTxProgress(null);
    setResumedBanner(null);
    setAutoSentences([]);
    await clearPendingTranscribeJob();
    setError(null);
  };

  const handleSave = async () => {
    if (isTranscribing) return;

    if (modalMode === 'import') {
      if (!unpackedBundle) {
        setError('Please select a .lectura.zip bundle file first.');
        return;
      }
      setError(null);
      setIsSaving(true);
      try {
        await onImportBundle(unpackedBundle);
        setUnpackedBundle(null);
        setBundleFileName('');
        onClose();
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Could not import bundle.');
      } finally {
        setIsSaving(false);
      }
      return;
    }

    if (!audioFile) {
      setError('Please select an MP4/WebM/MOV video or MP3/M4A/WAV audio file.');
      return;
    }
    if (activeSentences.length === 0) {
      setError(
        transcriptTab === 'auto'
          ? 'Run Auto-Transcribe first, or switch to Attach / Paste Transcript.'
          : 'Please attach or paste a transcript.'
      );
      return;
    }

    setError(null);
    setIsSaving(true);
    try {
      const effectiveDuration =
        durationSec > 0 ? durationSec : activeSentences[activeSentences.length - 1].end || 60;
      await onSaveLecture({
        audioFile,
        title: title.trim() || audioFile.name.replace(/\.[^.]+$/, '') || 'Untitled Lecture',
        speaker: speaker.trim(),
        description: description.trim(),
        durationSec: effectiveDuration,
        sentences: activeSentences,
      });
      await clearPendingTranscribeJob();
      setAudioFile(null);
      setTitle('');
      setSpeaker('');
      setDescription('');
      setManualText('');
      setAutoSentences([]);
      setTxProgress(null);
      setResumedBanner(null);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not save lecture.');
    } finally {
      setIsSaving(false);
    }
  };

  const pendingJobSnapshot = loadPendingTranscribeJob();
  const hasResumableCheckpoint =
    !isTranscribing &&
    Boolean(
      pendingJobSnapshot &&
        audioFile &&
        pendingJobSnapshot.fileName === audioFile.name &&
        pendingJobSnapshot.status === 'running' &&
        Object.keys(pendingJobSnapshot.completedChunks).length > 0
    );

  const canSubmit =
    !isTranscribing &&
    !isSaving &&
    (modalMode === 'import'
      ? Boolean(unpackedBundle)
      : Boolean(audioFile) && activeSentences.length > 0);

  return (
    <div
      className="modal-backdrop"
      onClick={handleRequestClose}
      role="dialog"
      aria-modal="true"
      aria-label="Add or import lecture"
    >
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h2 className="modal-title">
              {isTranscribing
                ? 'Transcribing Lecture...'
                : isPodcastBusy
                  ? podcastBusyLabel || 'Importing Podcast...'
                  : 'Add Lecture or Podcast'}
            </h2>
            {isLocked && (
              <span className="tx-lock-badge" title="Modal locked while processing">
                <Lock size={12} /> Locked
              </span>
            )}
          </div>
          {!isLocked && (
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              onClick={handleRequestClose}
              aria-label="Close upload modal"
            >
              <X size={20} />
            </button>
          )}
        </div>

        <div className="modal-body">
          {/* Mode Switcher */}
          {!isLocked && (
            <div className="segmented-control modal-mode-tabs" style={{ alignSelf: 'flex-start' }}>
              <button
                id="btn-mode-new-mp3"
                type="button"
                className={`seg-btn ${modalMode === 'create' ? 'active' : ''}`}
                onClick={() => {
                  setModalMode('create');
                  setError(null);
                }}
              >
                <Film size={13} />
                <span>Audio / Video</span>
              </button>
              <button
                id="btn-mode-podcasts"
                type="button"
                className={`seg-btn ${modalMode === 'podcast' ? 'active' : ''}`}
                onClick={() => {
                  setModalMode('podcast');
                  setError(null);
                }}
              >
                <Rss size={13} />
                <span>Podcasts</span>
              </button>
              <button
                id="btn-mode-import-bundle"
                type="button"
                className={`seg-btn ${modalMode === 'import' ? 'active' : ''}`}
                onClick={() => {
                  setModalMode('import');
                  setError(null);
                }}
              >
                <Package size={13} />
                <span>Bundle (.zip)</span>
              </button>
            </div>
          )}

          {resumedBanner && modalMode !== 'podcast' && (
            <div
              style={{
                padding: '9px 12px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--teal-soft)',
                color: 'var(--teal)',
                fontSize: '0.82rem',
                fontWeight: 500,
              }}
            >
              {resumedBanner}
            </div>
          )}

          {error && modalMode !== 'podcast' && <div className="error-inline">{error}</div>}

          {modalMode === 'podcast' ? (
            isOfflineMode ? (
              <div className="offline-guarantee-box" style={{ flexDirection: 'column', gap: 10, padding: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                  <WifiOff size={16} style={{ color: 'var(--teal)' }} />
                  <span>Podcast RSS feeds require an internet connection</span>
                </div>
                <p style={{ margin: 0, fontSize: '0.84rem', lineHeight: 1.5, color: 'var(--text-secondary)' }}>
                  You&apos;re currently in <strong>100% Offline Local LLM</strong> mode, so online podcast directory search and RSS streaming are disabled. Load local audio/video files or a <code>.lectura.zip</code> bundle instead, or switch back to Cloud AI in AI Settings.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setModalMode('create')}
                  >
                    Add Local Audio / Video
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setModalMode('import')}
                  >
                    Import .lectura.zip
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      onClose();
                      onOpenApiKey();
                    }}
                  >
                    AI Settings
                  </button>
                </div>
              </div>
            ) : (
              <PodcastFeedPanel
                subscribedFeeds={subscribedFeeds}
                isSignedIn={isSignedIn}
                serverAiConfigured={serverAiConfigured}
                clientApiKey={clientApiKey}
                onOpenApiKey={onOpenApiKey}
                onSubscribeFeed={onSubscribeFeed}
                onToggleAutoCheck={onToggleAutoCheckFeed}
                onUnsubscribeFeed={onUnsubscribeFeed}
                onMarkEpisodeImported={onMarkEpisodeImported}
                onEpisodeReady={handlePodcastEpisodeReady}
                onBusyChange={handlePodcastBusyChange}
              />
            )
          ) : modalMode === 'import' ? (
            <div>
              <span className="field-label">Select or drop a .lectura.zip file exported from another device</span>
              <label
                className={`dropzone ${unpackedBundle ? 'has-file' : ''} ${isDraggingBundle ? 'drag-over' : ''}`}
                style={{ display: 'block' }}
                onDragEnter={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDraggingBundle(true);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'copy';
                  if (!isDraggingBundle) setIsDraggingBundle(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setIsDraggingBundle(false);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDraggingBundle(false);
                  const dropped = e.dataTransfer.files?.[0] || null;
                  if (dropped) void handleBundlePick(dropped);
                }}
              >
                <input
                  id="input-import-bundle"
                  type="file"
                  accept=".zip,application/zip,application/x-zip-compressed"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    e.currentTarget.value = '';
                    void handleBundlePick(f);
                  }}
                />
                {isUnpacking ? (
                  <div>
                    <Loader2 size={24} className="spin" style={{ color: 'var(--accent)', marginBottom: 6 }} />
                    <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>Unpacking lecture bundle...</div>
                  </div>
                ) : unpackedBundle ? (
                  <div>
                    <Package size={24} style={{ color: 'var(--accent)', marginBottom: 6 }} />
                    <div style={{ fontWeight: 600, fontSize: '0.93rem' }}>
                      {unpackedBundle.manifest.lecture.title}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 3 }}>
                      {bundleFileName} · {unpackedBundle.manifest.lecture.sentences.length} sentences ·{' '}
                      {formatTime(unpackedBundle.manifest.lecture.durationSec)}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--teal)', marginTop: 4, fontWeight: 500 }}>
                      {unpackedBundle.audioFile
                        ? `${isVideoBlob(unpackedBundle.audioFile) ? 'Video' : 'Audio'} included (${(
                            unpackedBundle.audioFile.size /
                            (1024 * 1024)
                          ).toFixed(1)} MB)`
                        : 'Transcript-only bundle (no media file included)'}
                      {unpackedBundle.manifest.threads.length > 0 &&
                        ` · ${unpackedBundle.manifest.threads.length} Q&A ${
                          unpackedBundle.manifest.threads.length === 1 ? 'marker' : 'markers'
                        }`}
                    </div>
                  </div>
                ) : (
                  <div>
                    <Package size={24} style={{ color: 'var(--accent)', marginBottom: 6 }} />
                    <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                      {isDraggingBundle ? 'Drop your .lectura.zip bundle here' : 'Click or drag & drop a .lectura.zip bundle'}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 2 }}>
                      Restores video/audio, synced transcript, and timeline Q&amp;A threads in one tap
                    </div>
                  </div>
                )}
              </label>
            </div>
          ) : (
            <>
              {/* Step 1: Pick or Drop Video / Audio */}
              <div>
                <span className="field-label">1. Video or Audio Recording (MP4, WebM, MOV, MP3, M4A, WAV)</span>
                <label
                  className={`dropzone ${audioFile ? 'has-file' : ''} ${isDraggingMedia ? 'drag-over' : ''}`}
                  style={{
                    display: 'block',
                    opacity: isTranscribing ? 0.72 : 1,
                    pointerEvents: isTranscribing ? 'none' : 'auto',
                  }}
                  onDragEnter={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!isTranscribing) setIsDraggingMedia(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!isTranscribing) {
                      e.dataTransfer.dropEffect = 'copy';
                      if (!isDraggingMedia) setIsDraggingMedia(true);
                    }
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setIsDraggingMedia(false);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDraggingMedia(false);
                    if (isTranscribing) return;
                    const droppedFiles = Array.from(e.dataTransfer.files || []);
                    if (droppedFiles.length === 0) return;

                    let pickedMedia: File | null = null;
                    let pickedTranscript: File | null = null;
                    for (const f of droppedFiles) {
                      if (/\.(srt|vtt|txt|json|md)$/i.test(f.name)) {
                        pickedTranscript = f;
                      } else if (!pickedMedia) {
                        pickedMedia = f;
                      }
                    }
                    if (pickedMedia) {
                      void handleAudioPick(pickedMedia);
                    }
                    if (pickedTranscript) {
                      setTranscriptTab('manual');
                      void handleTranscriptFilePick(pickedTranscript);
                    }
                  }}
                >
                  <input
                    id="input-upload-mp3"
                    type="file"
                    accept={UPLOAD_MEDIA_ACCEPT}
                    disabled={isTranscribing}
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      e.currentTarget.value = '';
                      void handleAudioPick(f);
                    }}
                  />
                  {isSelectedVideo ? (
                    <Film size={24} style={{ color: 'var(--accent)', marginBottom: 6 }} />
                  ) : (
                    <FileAudio size={24} style={{ color: 'var(--accent)', marginBottom: 6 }} />
                  )}
                  {audioFile ? (
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{audioFile.name}</div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                        {isSelectedVideo ? 'Video · ' : 'Audio · '}
                        {(audioFile.size / (1024 * 1024)).toFixed(1)} MB
                        {durationSec > 0 ? ` · ${formatTime(durationSec)}` : ''} · Stays local on device
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                        {isDraggingMedia
                          ? 'Drop your MP4 video or audio file here'
                          : 'Click or drag & drop an MP4 video or MP3 audio lecture'}
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 2 }}>
                        Long videos extract only their audio track locally for fast parallel transcription
                      </div>
                    </div>
                  )}
                </label>
              </div>

              {/* Step 2: Transcript Source */}
              <div>
                <span className="field-label">2. Timestamped Transcript</span>
                {!isTranscribing && (
                  <div className="segmented-control" style={{ marginBottom: 10 }}>
                    <button
                      type="button"
                      className={`seg-btn ${transcriptTab === 'auto' ? 'active' : ''}`}
                      onClick={() => setTranscriptTab('auto')}
                    >
                      <Sparkles size={13} />
                      <span>Auto-Transcribe</span>
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${transcriptTab === 'manual' ? 'active' : ''}`}
                      onClick={() => setTranscriptTab('manual')}
                    >
                      <FileText size={13} />
                      <span>Attach / Paste</span>
                    </button>
                  </div>
                )}

                {transcriptTab === 'auto' ? (
                  <div className="tx-progress-card">
                    {isTranscribing && txProgress ? (
                      <>
                        <div className="tx-progress-top">
                          <span style={{ fontWeight: 600, fontSize: '0.86rem', color: 'var(--text-primary)' }}>
                            {txProgress.stageLabel}
                          </span>
                          <span className="mono-badge">{txProgress.percent}%</span>
                        </div>

                        <div className="tx-progress-track" role="progressbar" aria-valuenow={txProgress.percent} aria-valuemin={0} aria-valuemax={100}>
                          <div className="tx-progress-fill" style={{ width: `${Math.max(4, txProgress.percent)}%` }} />
                        </div>

                        <div className="tx-progress-stats">
                          <span>
                            Segments: <strong>{txProgress.completedCount}/{txProgress.totalChunks}</strong>
                          </span>
                          <span>
                            Sentences: <strong>{txProgress.sentencesSoFar}</strong>
                          </span>
                          <span>
                            Elapsed: <strong>{formatTime(txProgress.elapsedSec)}</strong>
                            {txProgress.etaSec !== null ? ` · ~${formatTime(txProgress.etaSec)} left` : ''}
                          </span>
                        </div>

                        {txProgress.latestSentence && (
                          <p className="tx-latest-line">“{txProgress.latestSentence}”</p>
                        )}

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 10 }}>
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            Safe to refresh — completed segments auto-resume.
                          </span>
                          <button
                            id="btn-cancel-transcribe"
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ color: 'var(--danger)' }}
                            onClick={() => void handleCancelAndDiscard()}
                          >
                            <StopCircle size={14} />
                            <span>Cancel</span>
                          </button>
                        </div>
                      </>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                        {isOfflineMode && !hasLocalWhisper ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
                            <div style={{ fontSize: '0.83rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                              <strong>100% Offline Mode:</strong> Cloud auto-transcription is disabled. Attach an existing{' '}
                              <code>.srt</code>, <code>.vtt</code>, <code>.txt</code>, <code>.md</code>, or{' '}
                              <code>.json</code> transcript, or configure an optional local Whisper server in AI Settings.
                            </div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => setTranscriptTab('manual')}
                              >
                                <FileText size={14} />
                                <span>Attach / Paste Transcript</span>
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => {
                                  onClose();
                                  onOpenApiKey();
                                }}
                              >
                                <span>Configure Local Whisper</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', flex: 1 }}>
                              {autoSentences.length > 0
                                ? `Transcribed ${autoSentences.length} timestamped sentences.`
                                : hasResumableCheckpoint
                                  ? 'Saved partial transcription found — resume right where you left off.'
                                  : isOfflineMode
                                    ? `Offline transcription via local Whisper (${localLlmConfig.sttBaseUrl}).`
                                    : 'Parallel chunked AI transcription with live progress & auto-resume.'}
                            </div>
                            <div style={{ display: 'flex', gap: 6 }}>
                              {hasResumableCheckpoint && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  style={{ color: 'var(--danger)' }}
                                  onClick={() => void handleCancelAndDiscard()}
                                >
                                  Discard
                                </button>
                              )}
                              <button
                                id="btn-run-autotranscribe"
                                type="button"
                                className="btn btn-teal btn-sm"
                                disabled={!audioFile || isTranscribing}
                                onClick={() => void handleAutoTranscribe()}
                              >
                                {hasResumableCheckpoint ? <RotateCcw size={14} /> : <Sparkles size={14} />}
                                <span>
                                  {hasResumableCheckpoint
                                    ? 'Resume Transcription'
                                    : autoSentences.length > 0
                                      ? 'Re-Transcribe'
                                      : isOfflineMode
                                        ? 'Local Transcribe'
                                        : 'Auto-Transcribe'}
                                </span>
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <label className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start' }}>
                      <Upload size={14} />
                      <span>{manualFileName || 'Choose .json, .srt, .vtt, .txt, or .md file'}</span>
                      <input
                        type="file"
                        accept=".srt,.vtt,.txt,.json,.md,text/plain,text/markdown,application/json"
                        style={{ display: 'none' }}
                        onChange={(e) => void handleTranscriptFilePick(e.target.files?.[0] || null)}
                      />
                    </label>
                    <textarea
                      className="field-textarea"
                      placeholder="Or paste Lectura JSON, SRT, VTT, Markdown lecture script, or plain text..."
                      value={manualText}
                      onChange={(e) => setManualText(e.target.value)}
                    />
                  </div>
                )}
              </div>

              {/* Metadata fields */}
              <div className="form-grid-2">
                <div>
                  <label className="field-label" htmlFor="input-lecture-title">
                    Lecture Title
                  </label>
                  <input
                    id="input-lecture-title"
                    className="field-input"
                    type="text"
                    maxLength={200}
                    placeholder="e.g. Week 4 — Neural Attention"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="input-lecture-speaker">
                    Speaker / Course (optional)
                  </label>
                  <input
                    id="input-lecture-speaker"
                    className="field-input"
                    type="text"
                    maxLength={120}
                    placeholder="e.g. Prof. Elena Vance"
                    value={speaker}
                    onChange={(e) => setSpeaker(e.target.value)}
                  />
                </div>
              </div>

              {/* Parsed Preview */}
              {activeSentences.length > 0 && !isTranscribing && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--teal-soft)',
                    color: 'var(--teal)',
                    fontSize: '0.82rem',
                  }}
                >
                  <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                    <Check size={14} /> Ready: {activeSentences.length} synced sentences
                  </div>
                  <div style={{ opacity: 0.9, fontStyle: 'italic' }}>
                    [{formatTime(activeSentences[0].start)}] “{activeSentences[0].text.slice(0, 110)}”
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {modalMode === 'podcast' ? (
          !isLocked && (
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={handleRequestClose}>
                Done
              </button>
            </div>
          )
        ) : (
          <div className="modal-footer">
            {!isLocked && (
              <button type="button" className="btn btn-secondary" onClick={handleRequestClose}>
                Cancel
              </button>
            )}
            <button
              id="btn-save-lecture"
              type="button"
              className="btn btn-primary"
              disabled={!canSubmit}
              onClick={() => void handleSave()}
            >
              {isTranscribing
                ? `Transcribing (${txProgress?.percent ?? 0}%)...`
                : isSaving
                  ? modalMode === 'import'
                    ? 'Importing...'
                    : 'Saving...'
                  : modalMode === 'import'
                    ? isSignedIn || !isCloudSyncConfigured || isOfflineMode
                      ? 'Import & Open Lecture'
                      : 'Sign in with Google & Import'
                    : isSignedIn || !isCloudSyncConfigured || isOfflineMode
                      ? 'Save & Open Lecture'
                      : 'Sign in with Google & Save'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
