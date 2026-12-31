import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Lock, MessageSquare, Search, Sparkles } from 'lucide-react';
import type { QaThreadRecord, SpoilerMode, TranscriptSentence } from '../types';
import { formatTime } from '../lib/transcriptParser';

export interface TranscriptViewHandle {
  focusSearch: () => void;
  setSearchQuery: (query: string) => void;
  setAutoFollow: (enabled: boolean) => void;
  toggleAutoFollow: () => boolean;
  getState: () => { searchQuery: string; autoFollow: boolean };
}

interface TranscriptViewProps {
  sentences: TranscriptSentence[];
  currentSentenceIndex: number;
  isPlaying: boolean;
  spoilerMode: SpoilerMode;
  threads: QaThreadRecord[];
  onSeekToSentence: (sentence: TranscriptSentence) => void;
  onAskAboutSentence: (sentence: TranscriptSentence) => void;
  onOpenSentenceThread: (thread: QaThreadRecord) => void;
}

export const TranscriptView = forwardRef<TranscriptViewHandle, TranscriptViewProps>(({
  sentences,
  currentSentenceIndex,
  isPlaying,
  spoilerMode,
  threads,
  onSeekToSentence,
  onAskAboutSentence,
  onOpenSentenceThread,
}, ref) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [autoFollow, setAutoFollow] = useState(true);
  const activeRowRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const stateRef = useRef({ searchQuery, autoFollow });
  stateRef.current = { searchQuery, autoFollow };

  useImperativeHandle(ref, () => ({
    focusSearch: () => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    },
    setSearchQuery: (q: string) => setSearchQuery(q),
    setAutoFollow: (enabled: boolean) => setAutoFollow(enabled),
    toggleAutoFollow: () => {
      const next = !stateRef.current.autoFollow;
      setAutoFollow(next);
      return next;
    },
    getState: () => ({ ...stateRef.current }),
  }), []);

  const threadsBySentence = useMemo(() => {
    const map = new Map<number, QaThreadRecord[]>();
    for (const t of threads) {
      const existing = map.get(t.anchorSentenceIndex) || [];
      existing.push(t);
      map.set(t.anchorSentenceIndex, existing);
    }
    return map;
  }, [threads]);

  const filteredSentences = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sentences;
    return sentences.filter(
      (s) => s.text.toLowerCase().includes(q) || String(s.index + 1) === q
    );
  }, [sentences, searchQuery]);

  useEffect(() => {
    if (!autoFollow || searchQuery.trim()) return;
    if (activeRowRef.current) {
      activeRowRef.current.scrollIntoView({
        behavior: isPlaying ? 'smooth' : 'auto',
        block: 'center',
      });
    }
  }, [currentSentenceIndex, autoFollow, isPlaying, searchQuery]);

  return (
    <>
      <div className="transcript-toolbar">
        <label className="search-box" aria-label="Search transcript">
          <Search size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          <input
            ref={searchInputRef}
            id="input-transcript-search"
            type="search"
            placeholder="Search transcript... (/)"
            aria-label="Search transcript"
            aria-keyshortcuts="/"
            data-action="transcript-search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </label>

        <button
          id="btn-toggle-autofollow"
          type="button"
          className={`btn btn-sm ${autoFollow ? 'btn-secondary' : 'btn-ghost'}`}
          onClick={() => setAutoFollow((v) => !v)}
          aria-pressed={autoFollow}
          aria-keyshortcuts="a"
          data-action="toggle-autofollow"
          title="Keep the playing sentence centered in view (A)"
        >
          <span>{autoFollow ? 'Auto-scroll: On' : 'Auto-scroll: Off'}</span>
        </button>
      </div>

      <div className="transcript-scroll" role="region" aria-label="Interactive lecture transcript">
        {filteredSentences.length === 0 ? (
          <div className="empty-tutor-state">
            <p className="empty-tutor-title">No matching sentences</p>
            <p className="empty-tutor-sub">Try clearing the transcript search filter.</p>
          </div>
        ) : (
          filteredSentences.map((sentence) => {
            const isActive = sentence.index === currentSentenceIndex;
            const isUpcoming = sentence.index > currentSentenceIndex;
            const sentenceThreads = threadsBySentence.get(sentence.index) || [];

            return (
              <div
                key={sentence.index}
                ref={isActive ? activeRowRef : null}
                className={`sentence-row ${isActive ? 'active' : ''} ${
                  isUpcoming && spoilerMode === 'no-spoilers' ? 'upcoming-spoiler-dim' : ''
                }`}
                onClick={() => onSeekToSentence(sentence)}
                role="button"
                tabIndex={0}
                data-action="seek-sentence"
                data-sentence-index={sentence.index}
                aria-current={isActive ? 'true' : undefined}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSeekToSentence(sentence);
                  }
                }}
              >
                <div className="sentence-meta">
                  <span className="sentence-num">#{String(sentence.index + 1).padStart(2, '0')}</span>
                  <span className="sentence-time">{formatTime(sentence.start)}</span>
                </div>

                <p className="sentence-text">
                  {sentence.text}
                  {isUpcoming && spoilerMode === 'no-spoilers' && sentence.index === currentSentenceIndex + 1 && (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        marginLeft: 8,
                        fontFamily: 'var(--font-sans)',
                        fontSize: '0.7rem',
                        color: 'var(--text-muted)',
                        verticalAlign: 'middle',
                      }}
                    >
                      <Lock size={11} /> Not played yet
                    </span>
                  )}
                </p>

                <div className="sentence-actions">
                  {sentenceThreads.length > 0 && (
                    <button
                      type="button"
                      className="qa-pill-badge"
                      data-action="open-sentence-thread"
                      data-sentence-index={sentence.index}
                      data-thread-id={sentenceThreads[0].id}
                      title="Open Q&A thread pinned to this sentence"
                      aria-label={`Open ${sentenceThreads.length} Q&A threads for sentence ${sentence.index + 1}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenSentenceThread(sentenceThreads[0]);
                      }}
                    >
                      <MessageSquare size={11} />
                      <span>{sentenceThreads.length}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="ask-line-btn"
                    data-action="ask-sentence"
                    data-sentence-index={sentence.index}
                    title={`Pause and ask about sentence #${sentence.index + 1}`}
                    aria-label={`Ask AI about sentence ${sentence.index + 1}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onAskAboutSentence(sentence);
                    }}
                  >
                    <Sparkles size={15} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </>
  );
});

TranscriptView.displayName = 'TranscriptView';
