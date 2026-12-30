import React, { useRef } from 'react';
import { MessageSquare, Mic, Pause, Play, RotateCcw, RotateCw } from 'lucide-react';
import type { QaThreadRecord } from '../types';
import { formatTime } from '../lib/transcriptParser';

interface MobilePlayerDockProps {
  isPlaying: boolean;
  hasAudio: boolean;
  currentTimeSec: number;
  durationSec: number;
  playbackRate: number;
  threads: QaThreadRecord[];
  activeThreadId: string | null;
  isLiveActive: boolean;
  isOfflineMode?: boolean;
  resumePromptSec: number | null;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onSkip: (deltaSec: number) => void;
  onCycleRate: () => void;
  onPauseAndAsk: () => void;
  onSelectThreadPin: (thread: QaThreadRecord) => void;
  onResumeFromSaved: () => void;
}

export const MobilePlayerDock: React.FC<MobilePlayerDockProps> = ({
  isPlaying,
  hasAudio,
  currentTimeSec,
  durationSec,
  playbackRate,
  threads,
  activeThreadId,
  isLiveActive,
  isOfflineMode = false,
  resumePromptSec,
  onTogglePlay,
  onSeek,
  onSkip,
  onCycleRate,
  onPauseAndAsk,
  onSelectThreadPin,
  onResumeFromSaved,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const safeDuration = Math.max(1, durationSec || 1);
  const pct = Math.max(0, Math.min(100, (currentTimeSec / safeDuration) * 100));

  const seekFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || !hasAudio) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * safeDuration);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!hasAudio) return;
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
    <div className="mobile-dock" role="region" aria-label="Mobile media player">
      {resumePromptSec !== null && !isPlaying && hasAudio && (
        <button
          type="button"
          className="mobile-resume-chip"
          onClick={onResumeFromSaved}
        >
          <Play size={13} />
          <span>Continue playing from {formatTime(resumePromptSec)}</span>
        </button>
      )}

      {/* Touch-scrubbable timeline with Q&A pins */}
      <div
        ref={trackRef}
        className="mobile-scrubber-wrap"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        role="slider"
        aria-label="Playback position"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        aria-valuenow={Math.round(currentTimeSec)}
      >
        <div className="timeline-track mobile-timeline-track">
          <div className="timeline-fill" style={{ width: `${pct}%` }} />
          <div className="timeline-thumb mobile-timeline-thumb" style={{ left: `${pct}%` }} />
          {threads.map((thread) => {
            const leftPct = Math.max(1, Math.min(99, (thread.anchorTimeSec / safeDuration) * 100));
            return (
              <button
                key={thread.id}
                type="button"
                className={`timeline-pin ${activeThreadId === thread.id ? 'active' : ''}`}
                style={{ left: `${leftPct}%` }}
                aria-label={`Q&A at ${formatTime(thread.anchorTimeSec)}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectThreadPin(thread);
                }}
              />
            );
          })}
        </div>
      </div>

      <div className="mobile-time-row">
        <span>{formatTime(currentTimeSec)}</span>
        <button
          type="button"
          className="mobile-speed-pill"
          onClick={onCycleRate}
          aria-label="Change playback speed"
        >
          {playbackRate}x
        </button>
        <span>{formatTime(durationSec)}</span>
      </div>

      <div className="mobile-dock-controls">
        <div className="mobile-transport-group">
          <button
            type="button"
            className="skip-btn"
            onClick={() => onSkip(-10)}
            disabled={!hasAudio}
            aria-label="Rewind 10 seconds"
          >
            <RotateCcw size={18} />
          </button>

          <button
            type="button"
            className="play-btn mobile-play-btn"
            onClick={onTogglePlay}
            disabled={!hasAudio}
            aria-label={isPlaying ? 'Pause lecture' : 'Play lecture'}
          >
            {isPlaying ? <Pause size={20} /> : <Play size={20} style={{ marginLeft: 2 }} />}
          </button>

          <button
            type="button"
            className="skip-btn"
            onClick={() => onSkip(10)}
            disabled={!hasAudio}
            aria-label="Forward 10 seconds"
          >
            <RotateCw size={18} />
          </button>
        </div>

        <button
          type="button"
          className={`btn ${isLiveActive ? 'btn-teal' : 'btn-primary'} mobile-ask-btn`}
          onClick={onPauseAndAsk}
        >
          {isOfflineMode ? <MessageSquare size={16} /> : <Mic size={16} />}
          <span>{isPlaying ? 'Pause & Ask' : isLiveActive ? 'Live Tutor' : 'Ask AI'}</span>
        </button>
      </div>
    </div>
  );
};
