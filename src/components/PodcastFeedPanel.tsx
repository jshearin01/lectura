import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  BellOff,
  Check,
  Download,
  FileText,
  Loader2,
  Podcast,
  RefreshCw,
  Rss,
  Search,
  Sparkles,
  StopCircle,
  Trash2,
} from 'lucide-react';
import type {
  ParsedPodcastFeed,
  PodcastEpisode,
  PodcastFeedRecord,
  PodcastSearchResult,
  TranscriptSentence,
} from '../types';
import {
  downloadPodcastEpisodeAudio,
  fetchPodcastFeed,
  fetchPodcastTranscript,
  searchPodcasts,
  type DownloadProgress,
} from '../lib/podcastClient';
import { formatTime, parseTranscriptInput } from '../lib/transcriptParser';
import {
  clearPendingTranscribeJob,
  createOrResumePendingJob,
  runResumableTranscription,
  type TranscriptionProgress,
} from '../lib/chunkedTranscriber';

interface PodcastFeedPanelProps {
  subscribedFeeds: PodcastFeedRecord[];
  isSignedIn: boolean;
  serverAiConfigured: boolean;
  clientApiKey: string;
  onOpenApiKey: () => void;
  onSubscribeFeed: (feed: ParsedPodcastFeed) => Promise<void>;
  onToggleAutoCheck: (feedId: string, autoCheck: boolean) => Promise<void>;
  onUnsubscribeFeed: (feedId: string) => Promise<void>;
  onMarkEpisodeImported: (feedUrl: string, guid: string) => Promise<void>;
  onEpisodeReady: (payload: {
    audioFile: File;
    title: string;
    speaker: string;
    description: string;
    durationSec: number;
    sentences: TranscriptSentence[];
    autoSaveIfSignedIn: boolean;
  }) => Promise<void>;
  onBusyChange: (busy: boolean, label?: string) => void;
}

function measureAudioDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      URL.revokeObjectURL(url);
      resolve(dur);
    };
    audio.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(0);
    };
    audio.src = url;
  });
}

function formatPubDate(iso: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso.slice(0, 16);
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export const PodcastFeedPanel: React.FC<PodcastFeedPanelProps> = ({
  subscribedFeeds,
  isSignedIn,
  serverAiConfigured,
  clientApiKey,
  onOpenApiKey,
  onSubscribeFeed,
  onToggleAutoCheck,
  onUnsubscribeFeed,
  onMarkEpisodeImported,
  onEpisodeReady,
  onBusyChange,
}) => {
  const [queryInput, setQueryInput] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<PodcastSearchResult[]>([]);
  const [isLoadingFeed, setIsLoadingFeed] = useState(false);
  const [loadedFeed, setLoadedFeed] = useState<ParsedPodcastFeed | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Auto-check latest episode status per feed
  const [newEpisodeByFeedUrl, setNewEpisodeByFeedUrl] = useState<Record<string, { feed: ParsedPodcastFeed; latest: PodcastEpisode }>>({});
  const [isCheckingFeeds, setIsCheckingFeeds] = useState(false);
  const checkedOnOpenRef = useRef(false);

  // Active episode download + transcription progress
  const [activeEpisode, setActiveEpisode] = useState<PodcastEpisode | null>(null);
  const [pipelineStage, setPipelineStage] = useState<'idle' | 'downloading' | 'transcript' | 'transcribing' | 'saving'>('idle');
  const [dlProgress, setDlProgress] = useState<DownloadProgress | null>(null);
  const [txProgress, setTxProgress] = useState<TranscriptionProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const isBusy = pipelineStage !== 'idle';

  useEffect(() => {
    const label =
      pipelineStage === 'downloading'
        ? `Downloading Episode (${dlProgress?.percent ?? 0}%)...`
        : pipelineStage === 'transcript'
          ? 'Importing Episode Transcript...'
          : pipelineStage === 'transcribing'
            ? `Transcribing Episode (${txProgress?.percent ?? 0}%)...`
            : pipelineStage === 'saving'
              ? 'Saving Episode...'
              : undefined;
    onBusyChange(isBusy, label);
  }, [isBusy, pipelineStage, dlProgress?.percent, txProgress?.percent, onBusyChange]);

  // Automatically check autoCheck feeds for new un-imported episodes when opening Podcasts
  useEffect(() => {
    if (checkedOnOpenRef.current || subscribedFeeds.length === 0) return;
    const autoFeeds = subscribedFeeds.filter((f) => f.autoCheck).slice(0, 5);
    if (autoFeeds.length === 0) return;
    checkedOnOpenRef.current = true;

    let cancelled = false;
    setIsCheckingFeeds(true);
    void Promise.allSettled(
      autoFeeds.map(async (sub) => {
        const parsed = await fetchPodcastFeed(sub.feedUrl);
        if (cancelled) return;
        const imported = new Set(sub.importedGuids);
        const newestUnimported = parsed.episodes.find((ep) => !imported.has(ep.guid));
        if (newestUnimported) {
          setNewEpisodeByFeedUrl((prev) => ({
            ...prev,
            [sub.feedUrl]: { feed: parsed, latest: newestUnimported },
          }));
        }
      })
    ).finally(() => {
      if (!cancelled) setIsCheckingFeeds(false);
    });

    return () => {
      cancelled = true;
    };
  }, [subscribedFeeds]);

  const handleOpenFeedUrl = async (url: string) => {
    const trimmed = url.trim();
    if (!trimmed) return;
    setError(null);
    setIsLoadingFeed(true);
    try {
      const parsed = await fetchPodcastFeed(trimmed);
      setLoadedFeed(parsed);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load podcast RSS feed.');
    } finally {
      setIsLoadingFeed(false);
    }
  };

  const handleSearchOrLoad = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = queryInput.trim();
    if (!val || isBusy) return;
    setError(null);

    if (/^https?:\/\//i.test(val)) {
      await handleOpenFeedUrl(val);
      return;
    }

    setIsSearching(true);
    setLoadedFeed(null);
    try {
      const results = await searchPodcasts(val);
      setSearchResults(results);
      if (results.length === 0) {
        setError('No podcasts matched that search. You can also paste any podcast RSS feed URL directly.');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Podcast search failed.');
    } finally {
      setIsSearching(false);
    }
  };

  const handleImportEpisode = async (feed: ParsedPodcastFeed, episode: PodcastEpisode) => {
    if (isBusy) return;
    const needsAi = !episode.transcriptUrl;
    if (needsAi && !serverAiConfigured && !clientApiKey) {
      onOpenApiKey();
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setActiveEpisode(episode);
    setDlProgress(null);
    setTxProgress(null);
    setPipelineStage('downloading');

    try {
      // Stage 1: Download MP3 cleanly in range chunks into browser memory/File
      const audioFile = await downloadPodcastEpisodeAudio(
        episode,
        (prog) => setDlProgress(prog),
        controller.signal
      );

      const measuredDur = await measureAudioDuration(audioFile);
      const effectiveDur = Number((measuredDur > 1 ? measuredDur : episode.durationSec || 0).toFixed(2));

      let sentences: TranscriptSentence[] = [];

      // Stage 2A: Instant import if RSS ships a <podcast:transcript> file
      if (episode.transcriptUrl) {
        setPipelineStage('transcript');
        try {
          const tx = await fetchPodcastTranscript(episode.transcriptUrl, controller.signal);
          sentences = parseTranscriptInput(tx.text, tx.fileName, effectiveDur);
        } catch {
          sentences = [];
        }
      }

      // Stage 2B: Fall back to Lectura's fast parallel resumable AI transcription
      if (sentences.length === 0) {
        if (!serverAiConfigured && !clientApiKey) {
          onOpenApiKey();
          throw new Error('Add your Gemini API key to auto-transcribe this episode.');
        }
        setPipelineStage('transcribing');
        const { job, transcribeBlob } = await createOrResumePendingJob(audioFile, effectiveDur, {
          title: episode.title,
          speaker: feed.title,
          description: episode.description,
        });
        const { sentences: aiSentences } = await runResumableTranscription({
          job,
          file: transcribeBlob,
          clientApiKey,
          signal: controller.signal,
          onNeedsApiKey: onOpenApiKey,
          onProgress: (prog) => setTxProgress(prog),
        });
        sentences = aiSentences;
      }

      if (sentences.length === 0) {
        throw new Error('Could not generate a transcript for this episode.');
      }

      setPipelineStage('saving');
      await onEpisodeReady({
        audioFile,
        title: episode.title,
        speaker: feed.title,
        description: episode.description,
        durationSec: effectiveDur > 0 ? effectiveDur : sentences[sentences.length - 1].end || 60,
        sentences,
        autoSaveIfSignedIn: isSignedIn,
      });

      await clearPendingTranscribeJob();
      await onMarkEpisodeImported(feed.feedUrl, episode.guid);
      setNewEpisodeByFeedUrl((prev) => {
        const next = { ...prev };
        if (next[feed.feedUrl]?.latest.guid === episode.guid) {
          delete next[feed.feedUrl];
        }
        return next;
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        setError(null);
      } else {
        setError(err instanceof Error ? err.message : 'Could not download and transcribe episode.');
      }
    } finally {
      setPipelineStage('idle');
      setActiveEpisode(null);
      abortRef.current = null;
    }
  };

  const handleCancelPipeline = async () => {
    abortRef.current?.abort();
    setPipelineStage('idle');
    setActiveEpisode(null);
    setDlProgress(null);
    setTxProgress(null);
    await clearPendingTranscribeJob();
  };

  const currentSubscription = loadedFeed
    ? subscribedFeeds.find((f) => f.feedUrl === loadedFeed.feedUrl) || null
    : null;
  const importedGuidSet = new Set(currentSubscription?.importedGuids || []);

  // Active download / transcribe progress view (locks modal)
  if (isBusy && activeEpisode) {
    const pct =
      pipelineStage === 'downloading'
        ? dlProgress?.percent ?? 5
        : pipelineStage === 'transcript'
          ? 70
          : pipelineStage === 'transcribing'
            ? txProgress?.percent ?? 5
            : 98;

    return (
      <div className="tx-progress-card">
        <div style={{ fontWeight: 600, fontSize: '0.92rem', marginBottom: 4 }}>{activeEpisode.title}</div>
        <div className="tx-progress-top">
          <span style={{ fontWeight: 500, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            {pipelineStage === 'downloading' && (dlProgress?.stageLabel || 'Downloading episode audio...')}
            {pipelineStage === 'transcript' && 'Importing feed transcript...'}
            {pipelineStage === 'transcribing' && (txProgress?.stageLabel || 'Transcribing audio chunks...')}
            {pipelineStage === 'saving' && 'Saving episode to your library...'}
          </span>
          <span className="mono-badge">{pct}%</span>
        </div>

        <div className="tx-progress-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="tx-progress-fill" style={{ width: `${Math.max(4, pct)}%` }} />
        </div>

        {pipelineStage === 'transcribing' && txProgress && (
          <>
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
          </>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 12 }}>
          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            {pipelineStage === 'downloading'
              ? 'Streaming episode MP3 directly to your device...'
              : 'Safe to refresh during transcription — completed chunks auto-resume.'}
          </span>
          <button
            id="btn-cancel-podcast-job"
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ color: 'var(--danger)' }}
            onClick={() => void handleCancelPipeline()}
          >
            <StopCircle size={14} />
            <span>Cancel</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="podcast-panel">
      {/* Search by Podcast Name OR Paste RSS Feed URL */}
      <form className="podcast-search-row" onSubmit={(e) => void handleSearchOrLoad(e)}>
        <label className="search-box" style={{ flex: 1 }} aria-label="Search podcast or paste RSS URL">
          <Rss size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          <input
            id="input-podcast-query"
            type="text"
            placeholder="Search podcast name or paste RSS feed URL..."
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
          />
        </label>
        <button
          id="btn-podcast-search"
          type="submit"
          className="btn btn-primary btn-sm"
          disabled={!queryInput.trim() || isSearching || isLoadingFeed}
        >
          {isSearching || isLoadingFeed ? <Loader2 size={14} className="spin" /> : <Search size={14} />}
          <span>{/^https?:\/\//i.test(queryInput.trim()) ? 'Load RSS' : 'Find'}</span>
        </button>
      </form>

      {error && <div className="error-inline">{error}</div>}

      {/* Loaded Podcast Feed & Episode Picker */}
      {loadedFeed ? (
        <div className="podcast-feed-detail">
          <div className="podcast-feed-header">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ padding: '0 8px', minHeight: 30 }}
              onClick={() => setLoadedFeed(null)}
            >
              <ArrowLeft size={14} />
              <span>Back</span>
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {currentSubscription ? (
                <>
                  <button
                    type="button"
                    className={`btn btn-sm ${currentSubscription.autoCheck ? 'btn-teal' : 'btn-secondary'}`}
                    style={{ minHeight: 30, fontSize: '0.76rem' }}
                    onClick={() => void onToggleAutoCheck(currentSubscription.id, !currentSubscription.autoCheck)}
                    title="Automatically check for new episodes when opening Podcasts"
                  >
                    {currentSubscription.autoCheck ? <Bell size={13} /> : <BellOff size={13} />}
                    <span>Auto-check: {currentSubscription.autoCheck ? 'On' : 'Off'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ minHeight: 30, fontSize: '0.76rem' }}
                    onClick={() => void onUnsubscribeFeed(currentSubscription.id)}
                  >
                    <Check size={13} />
                    <span>Subscribed</span>
                  </button>
                </>
              ) : (
                <button
                  id="btn-subscribe-feed"
                  type="button"
                  className="btn btn-teal btn-sm"
                  style={{ minHeight: 30, fontSize: '0.78rem' }}
                  onClick={() => void onSubscribeFeed(loadedFeed)}
                >
                  <Rss size={13} />
                  <span>Subscribe</span>
                </button>
              )}
            </div>
          </div>

          <div className="podcast-show-banner">
            {loadedFeed.artworkUrl ? (
              <img src={loadedFeed.artworkUrl} alt="" className="podcast-art-lg" loading="lazy" />
            ) : (
              <div className="podcast-art-lg podcast-art-fallback">
                <Podcast size={22} />
              </div>
            )}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="podcast-show-title">{loadedFeed.title}</div>
              {loadedFeed.author && <div className="podcast-show-author">{loadedFeed.author}</div>}
              <div className="podcast-show-meta">{loadedFeed.episodes.length} recent episodes</div>
            </div>
          </div>

          <div className="podcast-episode-list">
            {loadedFeed.episodes.map((ep) => {
              const isImported = importedGuidSet.has(ep.guid);
              const mb = ep.audioBytes > 0 ? `${(ep.audioBytes / (1024 * 1024)).toFixed(0)} MB` : '';
              return (
                <div key={ep.guid} className="podcast-episode-card">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="podcast-ep-title">{ep.title}</div>
                    <div className="podcast-ep-meta">
                      {ep.pubDate && <span>{formatPubDate(ep.pubDate)}</span>}
                      {ep.durationSec > 0 && <span>· {formatTime(ep.durationSec)}</span>}
                      {mb && <span>· {mb}</span>}
                    </div>
                    <div className="podcast-ep-badges">
                      {ep.transcriptUrl && (
                        <span className="podcast-badge teal">
                          <FileText size={11} /> Transcript included
                        </span>
                      )}
                      {isImported && (
                        <span className="podcast-badge muted">
                          <Check size={11} /> Imported
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${ep.transcriptUrl ? 'btn-teal' : 'btn-primary'}`}
                    style={{ flexShrink: 0, minHeight: 34 }}
                    onClick={() => void handleImportEpisode(loadedFeed, ep)}
                  >
                    {ep.transcriptUrl ? <Download size={13} /> : <Sparkles size={13} />}
                    <span>{ep.transcriptUrl ? 'Import' : 'Get & Transcribe'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <>
          {/* Subscribed Feeds Section */}
          {subscribedFeeds.length > 0 && (
            <div>
              <div className="field-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span>Subscribed Feeds ({subscribedFeeds.length})</span>
                {isCheckingFeeds && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.73rem', color: 'var(--teal)' }}>
                    <RefreshCw size={11} className="spin" /> Checking for new episodes...
                  </span>
                )}
              </div>
              <div className="podcast-sub-list">
                {subscribedFeeds.map((sub) => {
                  const newInfo = newEpisodeByFeedUrl[sub.feedUrl];
                  return (
                    <div key={sub.id} className="podcast-sub-card">
                      <div
                        className="podcast-sub-main"
                        role="button"
                        tabIndex={0}
                        onClick={() => void handleOpenFeedUrl(sub.feedUrl)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void handleOpenFeedUrl(sub.feedUrl);
                          }
                        }}
                      >
                        {sub.artworkUrl ? (
                          <img src={sub.artworkUrl} alt="" className="podcast-art-sm" loading="lazy" />
                        ) : (
                          <div className="podcast-art-sm podcast-art-fallback">
                            <Podcast size={16} />
                          </div>
                        )}
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="podcast-sub-title">{sub.title}</div>
                          <div className="podcast-sub-meta">
                            {sub.author || 'RSS Feed'}
                            {newInfo ? ' · New episode available' : ''}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        {newInfo && (
                          <button
                            type="button"
                            className="btn btn-teal btn-sm"
                            style={{ minHeight: 30, fontSize: '0.74rem', padding: '0 10px' }}
                            title={`Download & transcribe "${newInfo.latest.title}"`}
                            onClick={() => void handleImportEpisode(newInfo.feed, newInfo.latest)}
                          >
                            <Download size={12} />
                            <span>Latest</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          style={{ width: 32, height: 32 }}
                          title="Unsubscribe"
                          aria-label={`Unsubscribe from ${sub.title}`}
                          onClick={() => void onUnsubscribeFeed(sub.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Podcast Search Results */}
          {searchResults.length > 0 && (
            <div>
              <span className="field-label">Search Results</span>
              <div className="podcast-sub-list">
                {searchResults.map((show) => (
                  <div
                    key={show.feedUrl}
                    className="podcast-sub-card"
                    role="button"
                    tabIndex={0}
                    onClick={() => void handleOpenFeedUrl(show.feedUrl)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void handleOpenFeedUrl(show.feedUrl);
                      }
                    }}
                  >
                    <div className="podcast-sub-main">
                      {show.artworkUrl ? (
                        <img src={show.artworkUrl} alt="" className="podcast-art-sm" loading="lazy" />
                      ) : (
                        <div className="podcast-art-sm podcast-art-fallback">
                          <Podcast size={16} />
                        </div>
                      )}
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="podcast-sub-title">{show.title}</div>
                        <div className="podcast-sub-meta">
                          {show.author}
                          {show.episodeCount > 0 ? ` · ${show.episodeCount} eps` : ''}
                        </div>
                      </div>
                    </div>
                    <span className="btn btn-secondary btn-sm" style={{ minHeight: 30, pointerEvents: 'none' }}>
                      Episodes
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Friendly empty guidance */}
          {subscribedFeeds.length === 0 && searchResults.length === 0 && !isSearching && !isLoadingFeed && (
            <div className="podcast-empty-box">
              <Podcast size={24} style={{ color: 'var(--accent)', marginBottom: 6 }} />
              <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>Subscribe to any podcast RSS feed</div>
              <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                Search by show name above or paste any public or private RSS link. Episodes with published transcripts import instantly; others auto-transcribe in parallel with live progress.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
};
