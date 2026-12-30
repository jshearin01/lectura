import React, { useRef } from 'react';
import { MessageSquare, Mic, Pause, Play, RotateCcw, RotateCw } from 'lucide-react';
import type { QaThreadRecord } from '../types';
import { formatTime } from '../lib/transcriptParser';

interface AudioPlayerProps {
  isPlaying: boolean;
  hasAudio: boolean;
  currentTimeSec: number;
  durationSec: number;
  playbackRate: number;
  currentSentenceIndex: number;
  totalSentences: number;
  threads: QaThreadRecord[];
  activeThreadId: string | null;
  isLiveActive: boolean;
  isOfflineMode?: boolean;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onSkip: (deltaSec: number) => void;
  onCycleRate: () => void;
  onPauseAndAsk: () => void;
  onSelectThreadPin: (thread: QaThreadRecord) => void;
}

export const AudioPlayer: React.FC<AudioPlayerProps> = ({
  isPlaying,
  hasAudio,
  currentTimeSec,
  durationSec,
  playbackRate,
  currentSentenceIndex,
  totalSentences,
  threads,
  activeThreadId,
  isLiveActive,
  isOfflineMode = false,
  onTogglePlay,
  onSeek,
  onSkip,
  onCycleRate,
  onPauseAndAsk,
  onSelectThreadPin,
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
    // Ignore direct clicks on Q&A pin buttons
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
    <section className="player-card" aria-label="Lecture audio player">
      <div className="player-controls-row">
        <div className="transport-group">
          <button
            id="btn-play-pause"
            type="button"
            className="play-btn"
            onClick={onTogglePlay}
            disabled={!hasAudio}
            aria-label={isPlaying ? 'Pause lecture' : 'Play lecture'}
            title="Play / Pause (Space)"
          >
            {isPlaying ? <Pause size={20} /> : <Play size={20} style={{ marginLeft: 2 }} />}
          </button>

          <button
            id="btn-skip-back"
            type="button"
            className="skip-btn"
            onClick={() => onSkip(-10)}
            disabled={!hasAudio}
            aria-label="Rewind 10 seconds"
            title="Rewind 10s (Left Arrow)"
          >
            <RotateCcw size={17} />
          </button>

          <button
            id="btn-skip-forward"
            type="button"
            className="skip-btn"
            onClick={() => onSkip(10)}
            disabled={!hasAudio}
            aria-label="Forward 10 seconds"
            title="Forward 10s (Right Arrow)"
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

          <span className="time-readout">
            <strong>{formatTime(currentTimeSec)}</strong> / {formatTime(durationSec)}
          </span>
        </div>

        <button
          id="btn-pause-and-ask"
          type="button"
          className={`btn ${isLiveActive ? 'btn-teal' : 'btn-primary'} interrupt-cta`}
          onClick={onPauseAndAsk}
          title="Pause recording and ask the AI tutor (Shortcut: I)"
        >
          {isOfflineMode ? <MessageSquare size={16} /> : <Mic size={16} />}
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
        aria-label="Audio playback timeline"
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
        </span>
        <span>
          {threads.length > 0
            ? `${threads.length} Q&A ${threads.length === 1 ? 'marker' : 'markers'} on timeline`
            : 'Space play · ←/→ 10s · I to interrupt'}
        </span>
      </div>
    </section>
  );
};
