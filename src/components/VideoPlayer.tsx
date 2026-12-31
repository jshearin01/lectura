import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Maximize2,
  MessageSquare,
  Mic,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { QaThreadRecord } from '../types';
import { formatTime } from '../lib/transcriptParser';

const FS_SPEED_KEYS = [
  { key: '1', rate: 1 },
  { key: '2', rate: 1.25 },
  { key: '3', rate: 1.5 },
  { key: '4', rate: 1.75 },
  { key: '5', rate: 2 },
];

interface VideoPlayerProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  src: string;
  isPlaying: boolean;
  hasMedia: boolean;
  isFullscreen: boolean;
  isFullscreenTutorOpen: boolean;
  currentTimeSec: number;
  durationSec: number;
  playbackRate: number;
  currentSentenceIndex: number;
  totalSentences: number;
  currentSentenceText: string;
  threads: QaThreadRecord[];
  activeThreadId: string | null;
  isLiveActive: boolean;
  isOfflineMode?: boolean;
  transcriptCollapsed: boolean;
  osdFeedback?: { label: string; nonce: number } | null;
  onToggleTranscriptCollapsed: () => void;
  onToggleFullscreen: () => void;
  onToggleFullscreenTutor: () => void;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onSkip: (deltaSec: number) => void;
  onCycleRate: () => void;
  onSetRate: (rate: number) => void;
  onPauseAndAsk: () => void;
  onSelectThreadPin: (thread: QaThreadRecord) => void;
  onLoadedMetadata: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
  onTimeUpdate: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
  onPlay: () => void;
  onPause: () => void;
  onEnded: () => void;
  onSeeked: () => void;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  videoRef,
  src,
  isPlaying,
  hasMedia,
  isFullscreen,
  isFullscreenTutorOpen,
  currentTimeSec,
  durationSec,
  playbackRate,
  currentSentenceIndex,
  totalSentences,
  currentSentenceText,
  threads,
  activeThreadId,
  isLiveActive,
  isOfflineMode = false,
  transcriptCollapsed,
  osdFeedback,
  onToggleTranscriptCollapsed,
  onToggleFullscreen,
  onToggleFullscreenTutor,
  onTogglePlay,
  onSeek,
  onSkip,
  onCycleRate,
  onSetRate,
  onPauseAndAsk,
  onSelectThreadPin,
  onLoadedMetadata,
  onTimeUpdate,
  onPlay,
  onPause,
  onEnded,
  onSeeked,
}) => {
  const draggingTrackRef = useRef<HTMLDivElement | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const osdTimerRef = useRef<number | null>(null);

  const [isMuted, setIsMuted] = useState(false);
  const [isPipActive, setIsPipActive] = useState(false);
  const [showFsHud, setShowFsHud] = useState(true);
  const [visibleOsd, setVisibleOsd] = useState<string | null>(null);

  const safeDuration = Math.max(1, durationSec || 1);
  const pct = Math.max(0, Math.min(100, (currentTimeSec / safeDuration) * 100));

  const supportsPip =
    typeof document !== 'undefined' &&
    'pictureInPictureEnabled' in document &&
    Boolean(document.pictureInPictureEnabled);

  const pokeFsHud = useCallback(() => {
    setShowFsHud(true);
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
    if (isFullscreen && isPlaying && !isFullscreenTutorOpen && !draggingTrackRef.current) {
      hudTimerRef.current = window.setTimeout(() => {
        setShowFsHud(false);
      }, 2800);
    }
  }, [isFullscreen, isPlaying, isFullscreenTutorOpen]);

  useEffect(() => {
    if (!isFullscreen) {
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
      setShowFsHud(true);
      return;
    }
    if (!isPlaying || isFullscreenTutorOpen) {
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
      setShowFsHud(true);
    } else {
      pokeFsHud();
    }
    return () => {
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
      }
    };
  }, [isFullscreen, isPlaying, isFullscreenTutorOpen, pokeFsHud]);

  // Flash transient OSD pill on keyboard seek/speed shortcuts and wake fullscreen HUD
  useEffect(() => {
    if (!osdFeedback?.label) return;
    setVisibleOsd(osdFeedback.label);
    if (isFullscreen) {
      pokeFsHud();
    }
    if (osdTimerRef.current !== null) {
      window.clearTimeout(osdTimerRef.current);
    }
    osdTimerRef.current = window.setTimeout(() => {
      setVisibleOsd(null);
    }, 950);
    return () => {
      if (osdTimerRef.current !== null) {
        window.clearTimeout(osdTimerRef.current);
      }
    };
  }, [osdFeedback?.nonce]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onEnterPip = () => setIsPipActive(true);
    const onLeavePip = () => setIsPipActive(false);
    const onVolumeChange = () => setIsMuted(video.muted || video.volume === 0);
    setIsMuted(video.muted || video.volume === 0);
    video.addEventListener('enterpictureinpicture', onEnterPip);
    video.addEventListener('leavepictureinpicture', onLeavePip);
    video.addEventListener('volumechange', onVolumeChange);
    return () => {
      video.removeEventListener('enterpictureinpicture', onEnterPip);
      video.removeEventListener('leavepictureinpicture', onLeavePip);
      video.removeEventListener('volumechange', onVolumeChange);
    };
  }, [videoRef, src]);

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  };

  const togglePip = async () => {
    const video = videoRef.current;
    if (!video || !supportsPip) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (typeof video.requestPictureInPicture === 'function') {
        await video.requestPictureInPicture();
      }
    } catch {
      // ignore PiP errors
    }
  };

  const seekFromClientX = (el: HTMLDivElement | null, clientX: number) => {
    if (!el || !hasMedia) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * safeDuration);
  };

  const handleTimelinePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!hasMedia) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.stopPropagation();
    draggingTrackRef.current = e.currentTarget;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (isFullscreen) {
      setShowFsHud(true);
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
    }
    seekFromClientX(e.currentTarget, e.clientX);
  };

  const handleTimelinePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingTrackRef.current) return;
    e.stopPropagation();
    seekFromClientX(draggingTrackRef.current, e.clientX);
  };

  const handleTimelinePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingTrackRef.current) return;
    e.stopPropagation();
    draggingTrackRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (isFullscreen) {
      pokeFsHud();
    }
  };

  const renderTimelinePins = () =>
    threads.map((thread) => {
      const leftPct = Math.max(1, Math.min(99, (thread.anchorTimeSec / safeDuration) * 100));
      return (
        <button
          key={thread.id}
          type="button"
          className={`timeline-pin ${activeThreadId === thread.id ? 'active' : ''}`}
          style={{ left: `${leftPct}%` }}
          title={`Q&A at ${formatTime(thread.anchorTimeSec)} (Sentence #${thread.anchorSentenceIndex + 1}): ${thread.title}`}
          aria-label={`Jump to Q&A marker at ${formatTime(thread.anchorTimeSec)}`}
          onClick={(e) => {
            e.stopPropagation();
            onSelectThreadPin(thread);
          }}
        />
      );
    });

  return (
    <section
      className={`video-player-card ${transcriptCollapsed ? 'expanded' : ''}`}
      aria-label="Lecture video player"
    >
      {/* Video Cinema Stage (visible on both desktop and mobile) */}
      <div
        className={`video-stage ${transcriptCollapsed ? 'expanded' : ''} ${!hasMedia ? 'no-media' : ''} ${
          isFullscreen && !showFsHud ? 'fs-hud-hidden' : ''
        }`}
        onMouseMove={() => {
          if (isFullscreen) pokeFsHud();
        }}
        onPointerDown={() => {
          if (isFullscreen) pokeFsHud();
        }}
      >
        <video
          ref={videoRef}
          className="video-element"
          src={src || undefined}
          playsInline
          preload="metadata"
          onClick={() => {
            if (hasMedia) onTogglePlay();
          }}
          onDoubleClick={() => {
            if (hasMedia) onToggleFullscreen();
          }}
          onLoadedMetadata={onLoadedMetadata}
          onTimeUpdate={onTimeUpdate}
          onPlay={onPlay}
          onPause={onPause}
          onEnded={onEnded}
          onSeeked={onSeeked}
        />

        {!hasMedia && (
          <div className="video-empty-overlay">
            <span>Attach your local video file above to watch with synced transcript &amp; AI vision.</span>
          </div>
        )}

        {/* Transient OSD feedback pill for keyboard shortcuts (←/→ 10s, 1-5 speed) */}
        {visibleOsd && (
          <div className="video-osd-pill" aria-live="polite">
            {visibleOsd}
          </div>
        )}

        {/* Quick corner tools when NOT in fullscreen (in fullscreen, full HUD bar takes over) */}
        {hasMedia && !isFullscreen && (
          <div className="video-stage-corner-actions">
            {supportsPip && (
              <button
                type="button"
                className={`video-overlay-icon-btn ${isPipActive ? 'active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  void togglePip();
                }}
                aria-label="Toggle Picture-in-Picture"
                data-action="toggle-pip"
                title="Picture-in-Picture"
              >
                <PictureInPicture2 size={15} />
              </button>
            )}
            <button
              type="button"
              className="video-overlay-icon-btn"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFullscreen();
              }}
              aria-label="Fullscreen"
              aria-keyshortcuts="f"
              data-action="toggle-fullscreen"
              title="Fullscreen (F)"
            >
              <Maximize2 size={15} />
            </button>
          </div>
        )}

        {/* Optional subtle live subtitle strip when transcript is collapsed or in fullscreen */}
        {hasMedia && (transcriptCollapsed || isFullscreen) && currentSentenceText && (
          <div
            className={`video-caption-bar ${isFullscreen && showFsHud ? 'above-fs-hud' : ''}`}
            aria-live="polite"
          >
            <span>{currentSentenceText}</span>
          </div>
        )}

        {/* Fullscreen Bottom HUD with Scrubbable Timeline, Q&A Pins, Speed 1-5, and Pause & Ask */}
        {hasMedia && isFullscreen && (
          <div
            className={`video-fs-hud ${showFsHud ? 'visible' : 'hidden'}`}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <div
              className="timeline-wrap fs-timeline-wrap"
              onPointerDown={handleTimelinePointerDown}
              onPointerMove={handleTimelinePointerMove}
              onPointerUp={handleTimelinePointerUp}
              role="slider"
              aria-label="Fullscreen video playback timeline"
              aria-valuemin={0}
              aria-valuemax={Math.round(safeDuration)}
              aria-valuenow={Math.round(currentTimeSec)}
            >
              <div className="timeline-track fs-timeline-track">
                <div className="timeline-fill" style={{ width: `${pct}%` }} />
                <div className="timeline-thumb" style={{ left: `${pct}%` }} />
                {renderTimelinePins()}
              </div>
            </div>

            <div className="video-fs-controls-row">
              <div className="video-fs-left">
                <button
                  type="button"
                  className="fs-icon-btn fs-play-btn"
                  onClick={onTogglePlay}
                  aria-label={isPlaying ? 'Pause video' : 'Play video'}
                  title="Play / Pause (Space)"
                >
                  {isPlaying ? <Pause size={18} /> : <Play size={18} style={{ marginLeft: 2 }} />}
                </button>

                <button
                  type="button"
                  className="fs-icon-btn"
                  onClick={() => onSkip(-10)}
                  aria-label="Rewind 10 seconds"
                  title="Rewind 10s (Left Arrow)"
                >
                  <RotateCcw size={16} />
                </button>

                <button
                  type="button"
                  className="fs-icon-btn"
                  onClick={() => onSkip(10)}
                  aria-label="Forward 10 seconds"
                  title="Forward 10s (Right Arrow)"
                >
                  <RotateCw size={16} />
                </button>

                <button
                  type="button"
                  className="fs-icon-btn"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                  title={isMuted ? 'Unmute' : 'Mute'}
                >
                  {isMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                </button>

                <span className="fs-time-readout">
                  <strong>{formatTime(currentTimeSec)}</strong> / {formatTime(durationSec)}
                  <span className="fs-sentence-pill">
                    S#{totalSentences > 0 ? currentSentenceIndex + 1 : 0}/{totalSentences}
                  </span>
                </span>
              </div>

              <div className="video-fs-right">
                <div className="fs-speed-group" role="group" aria-label="Playback speed (keys 1 to 5)">
                  {FS_SPEED_KEYS.map(({ key, rate }) => (
                    <button
                      key={key}
                      type="button"
                      className={`fs-speed-chip ${playbackRate === rate ? 'active' : ''}`}
                      onClick={() => onSetRate(rate)}
                      title={`Set speed to ${rate}x (Key: ${key})`}
                    >
                      {rate}x
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className={`video-overlay-cta ${isLiveActive ? 'live' : ''}`}
                  onClick={() => {
                    if (isFullscreenTutorOpen) {
                      onToggleFullscreenTutor();
                    } else {
                      onPauseAndAsk();
                    }
                  }}
                  title={
                    isFullscreenTutorOpen
                      ? 'Hide AI Tutor panel'
                      : 'Pause video and ask AI tutor in fullscreen (Shortcut: I)'
                  }
                >
                  {isOfflineMode ? <MessageSquare size={14} /> : <Mic size={14} />}
                  <span>
                    {isFullscreenTutorOpen
                      ? isLiveActive
                        ? 'Live Tutor (Hide)'
                        : 'Hide AI Tutor'
                      : isPlaying
                        ? 'Pause & Ask AI'
                        : 'Ask AI'}
                  </span>
                </button>

                {supportsPip && (
                  <button
                    type="button"
                    className={`fs-icon-btn ${isPipActive ? 'active' : ''}`}
                    onClick={() => void togglePip()}
                    aria-label="Toggle Picture-in-Picture"
                    title="Picture-in-Picture"
                  >
                    <PictureInPicture2 size={15} />
                  </button>
                )}

                <button
                  type="button"
                  className="fs-icon-btn"
                  onClick={onToggleFullscreen}
                  aria-label="Exit fullscreen"
                  title="Exit fullscreen (F / Esc)"
                >
                  <Minimize2 size={16} />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Desktop Video Transport & Timeline Controls (hidden on mobile where MobilePlayerDock takes over) */}
      <div className="video-controls-body desktop-player-wrap">
        <div className="player-controls-row">
          <div className="transport-group">
            <button
              id="btn-play-pause"
              type="button"
              className="play-btn"
              onClick={onTogglePlay}
              disabled={!hasMedia}
              aria-label={isPlaying ? 'Pause video' : 'Play video'}
              aria-keyshortcuts="Space k"
              data-action="toggle-play"
              title="Play / Pause (Space / K)"
            >
              {isPlaying ? <Pause size={20} /> : <Play size={20} style={{ marginLeft: 2 }} />}
            </button>

            <button
              id="btn-skip-back"
              type="button"
              className="skip-btn"
              onClick={() => onSkip(-10)}
              disabled={!hasMedia}
              aria-label="Rewind 10 seconds"
              aria-keyshortcuts="ArrowLeft j"
              data-action="skip-back"
              title="Rewind 10s (Left Arrow / J)"
            >
              <RotateCcw size={17} />
            </button>

            <button
              id="btn-skip-forward"
              type="button"
              className="skip-btn"
              onClick={() => onSkip(10)}
              disabled={!hasMedia}
              aria-label="Forward 10 seconds"
              aria-keyshortcuts="ArrowRight l"
              data-action="skip-forward"
              title="Forward 10s (Right Arrow / L)"
            >
              <RotateCw size={17} />
            </button>

            <button
              id="btn-speed"
              type="button"
              className="speed-btn"
              onClick={onCycleRate}
              aria-label={`Playback speed ${playbackRate}x`}
              aria-keyshortcuts="r"
              data-action="cycle-speed"
              title="Cycle playback speed (R or keys 0–5)"
            >
              {playbackRate}x
            </button>

            <button
              id="btn-video-mute"
              type="button"
              className="skip-btn"
              onClick={toggleMute}
              disabled={!hasMedia}
              aria-label={isMuted ? 'Unmute video' : 'Mute video'}
              aria-pressed={isMuted}
              aria-keyshortcuts="m"
              data-action="toggle-mute"
              title={isMuted ? 'Unmute (M)' : 'Mute (M)'}
            >
              {isMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
            </button>

            <span className="time-readout">
              <strong>{formatTime(currentTimeSec)}</strong> / {formatTime(durationSec)}
            </span>
          </div>

          <button
            id="btn-pause-and-ask"
            type="button"
            className={`btn ${isLiveActive ? 'btn-teal' : 'btn-primary'} interrupt-cta`}
            onClick={onPauseAndAsk}
            aria-keyshortcuts="i"
            data-action="pause-and-ask"
            title="Pause video and ask the AI tutor with the current frame (Shortcut: I)"
          >
            {isOfflineMode ? <MessageSquare size={16} /> : <Mic size={16} />}
            <span>{isPlaying ? 'Pause & Ask AI' : isLiveActive ? 'Live Tutor Active' : 'Ask AI at This Moment'}</span>
          </button>
        </div>

        <div
          className="timeline-wrap"
          onPointerDown={handleTimelinePointerDown}
          onPointerMove={handleTimelinePointerMove}
          onPointerUp={handleTimelinePointerUp}
          onKeyDown={(e) => {
            if (!hasMedia) return;
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              onSkip(-5);
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              onSkip(5);
            } else if (e.key === 'Home') {
              e.preventDefault();
              onSeek(0);
            } else if (e.key === 'End') {
              e.preventDefault();
              onSeek(safeDuration);
            }
          }}
          role="slider"
          tabIndex={0}
          data-action="seek-timeline"
          aria-label="Video playback timeline"
          aria-valuemin={0}
          aria-valuemax={Math.round(safeDuration)}
          aria-valuenow={Math.round(currentTimeSec)}
        >
          <div className="timeline-track">
            <div className="timeline-fill" style={{ width: `${pct}%` }} />
            <div className="timeline-thumb" style={{ left: `${pct}%` }} />
            {renderTimelinePins()}
          </div>
        </div>

        <div className="timeline-footer">
          <span>
            Sentence <strong>#{totalSentences > 0 ? currentSentenceIndex + 1 : 0}</strong> of {totalSentences}
            {threads.length > 0 && ` · ${threads.length} Q&A ${threads.length === 1 ? 'marker' : 'markers'}`}
          </span>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="hide-mobile" style={{ color: 'var(--text-dim)' }}>
              Space play · ←/→ 10s · I ask · F fullscreen · ? shortcuts
            </span>
            <button
              id="btn-toggle-transcript-collapse"
              type="button"
              className="transcript-collapse-btn"
              onClick={onToggleTranscriptCollapsed}
              aria-expanded={!transcriptCollapsed}
              aria-keyshortcuts="h"
              data-action="toggle-transcript"
              title={transcriptCollapsed ? 'Show transcript (H)' : 'Hide transcript (H)'}
            >
              {transcriptCollapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
              <span>{transcriptCollapsed ? 'Show Transcript' : 'Hide Transcript'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Compact mobile transcript toggle right under video stage */}
      <div className="video-mobile-strip">
        <span>
          S#{totalSentences > 0 ? currentSentenceIndex + 1 : 0}/{totalSentences}
        </span>
        <button
          type="button"
          className="transcript-collapse-btn"
          onClick={onToggleTranscriptCollapsed}
          aria-expanded={!transcriptCollapsed}
        >
          {transcriptCollapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
          <span>{transcriptCollapsed ? 'Show Transcript' : 'Hide Transcript'}</span>
        </button>
      </div>
    </section>
  );
};
