import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Maximize2,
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

interface VideoPlayerProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  src: string;
  isPlaying: boolean;
  hasMedia: boolean;
  currentTimeSec: number;
  durationSec: number;
  playbackRate: number;
  currentSentenceIndex: number;
  totalSentences: number;
  currentSentenceText: string;
  threads: QaThreadRecord[];
  activeThreadId: string | null;
  isLiveActive: boolean;
  transcriptCollapsed: boolean;
  onToggleTranscriptCollapsed: () => void;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onSkip: (deltaSec: number) => void;
  onCycleRate: () => void;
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
  currentTimeSec,
  durationSec,
  playbackRate,
  currentSentenceIndex,
  totalSentences,
  currentSentenceText,
  threads,
  activeThreadId,
  isLiveActive,
  transcriptCollapsed,
  onToggleTranscriptCollapsed,
  onTogglePlay,
  onSeek,
  onSkip,
  onCycleRate,
  onPauseAndAsk,
  onSelectThreadPin,
  onLoadedMetadata,
  onTimeUpdate,
  onPlay,
  onPause,
  onEnded,
  onSeeked,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPipActive, setIsPipActive] = useState(false);

  const safeDuration = Math.max(1, durationSec || 1);
  const pct = Math.max(0, Math.min(100, (currentTimeSec / safeDuration) * 100));

  const supportsPip =
    typeof document !== 'undefined' &&
    'pictureInPictureEnabled' in document &&
    Boolean(document.pictureInPictureEnabled);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onEnterPip = () => setIsPipActive(true);
    const onLeavePip = () => setIsPipActive(false);
    video.addEventListener('enterpictureinpicture', onEnterPip);
    video.addEventListener('leavepictureinpicture', onLeavePip);
    return () => {
      video.removeEventListener('enterpictureinpicture', onEnterPip);
      video.removeEventListener('leavepictureinpicture', onLeavePip);
    };
  }, [videoRef, src]);

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      const target = stageRef.current || videoRef.current;
      if (target?.requestFullscreen) {
        await target.requestFullscreen();
      } else {
        const webkitVideo = videoRef.current as unknown as { webkitEnterFullscreen?: () => void } | null;
        webkitVideo?.webkitEnterFullscreen?.();
      }
    } catch {
      // ignore unsupported fullscreen errors
    }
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

  const seekFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || !hasMedia) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * safeDuration);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!hasMedia) return;
    if ((e.target as HTMLElement).closest('button')) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    seekFromClientX(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  return (
    <section
      className={`video-player-card ${transcriptCollapsed ? 'expanded' : ''}`}
      aria-label="Lecture video player"
    >
      {/* Video Cinema Stage (visible on both desktop and mobile) */}
      <div
        ref={stageRef}
        className={`video-stage ${transcriptCollapsed ? 'expanded' : ''} ${!hasMedia ? 'no-media' : ''}`}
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
            if (hasMedia) void toggleFullscreen();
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

        {/* Quick corner tools on the video surface (great for mobile + fullscreen) */}
        {hasMedia && (
          <div className="video-stage-corner-actions">
            {isFullscreen && (
              <button
                type="button"
                className="video-overlay-cta"
                onClick={(e) => {
                  e.stopPropagation();
                  void document.exitFullscreen().catch(() => {});
                  onPauseAndAsk();
                }}
                title="Pause video and ask AI tutor (Shortcut: I)"
              >
                <Mic size={14} />
                <span>Pause &amp; Ask AI</span>
              </button>
            )}
            {supportsPip && (
              <button
                type="button"
                className={`video-overlay-icon-btn ${isPipActive ? 'active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  void togglePip();
                }}
                aria-label="Toggle Picture-in-Picture"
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
                void toggleFullscreen();
              }}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              title={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'}
            >
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          </div>
        )}

        {/* Optional subtle live subtitle strip when transcript is collapsed or in fullscreen */}
        {hasMedia && (transcriptCollapsed || isFullscreen) && currentSentenceText && (
          <div className="video-caption-bar" aria-live="polite">
            <span>{currentSentenceText}</span>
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
              title="Play / Pause (Space)"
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
              title="Rewind 10s"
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
              title="Forward 10s"
            >
              <RotateCw size={17} />
            </button>

            <button
              id="btn-speed"
              type="button"
              className="speed-btn"
              onClick={onCycleRate}
              title="Playback speed"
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
              title={isMuted ? 'Unmute' : 'Mute'}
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
            title="Pause video and ask the AI tutor with the current frame (Shortcut: I)"
          >
            <Mic size={16} />
            <span>{isPlaying ? 'Pause & Ask AI' : isLiveActive ? 'Live Tutor Active' : 'Ask AI at This Moment'}</span>
          </button>
        </div>

        <div
          ref={trackRef}
          className="timeline-wrap"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          role="slider"
          aria-label="Video playback timeline"
          aria-valuemin={0}
          aria-valuemax={Math.round(safeDuration)}
          aria-valuenow={Math.round(currentTimeSec)}
        >
          <div className="timeline-track">
            <div className="timeline-fill" style={{ width: `${pct}%` }} />
            <div className="timeline-thumb" style={{ left: `${pct}%` }} />

            {threads.map((thread) => {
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
            })}
          </div>
        </div>

        <div className="timeline-footer">
          <span>
            Sentence <strong>#{totalSentences > 0 ? currentSentenceIndex + 1 : 0}</strong> of {totalSentences}
            {threads.length > 0 && ` · ${threads.length} Q&A ${threads.length === 1 ? 'marker' : 'markers'}`}
          </span>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="hide-mobile" style={{ color: 'var(--text-dim)' }}>
              Space play · I ask · F fullscreen
            </span>
            <button
              id="btn-toggle-transcript-collapse"
              type="button"
              className="transcript-collapse-btn"
              onClick={onToggleTranscriptCollapsed}
              aria-expanded={!transcriptCollapsed}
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
