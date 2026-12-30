import React, { useRef } from 'react';
import { CheckCircle2, Film, HardDrive, Package, Plus, Rss, Share2, Sparkles, Trash2, Upload, X } from 'lucide-react';
import type { LectureRecord } from '../types';
import { ATTACH_MEDIA_ACCEPT, isVideoLecture } from '../lib/mediaUtils';
import { formatTime } from '../lib/transcriptParser';

interface LibraryModalProps {
  isOpen: boolean;
  demoLecture: LectureRecord | null;
  userLectures: LectureRecord[];
  activeLectureId: string;
  cachedAudioIds: Set<string>;
  isSignedIn: boolean;
  isOfflineMode?: boolean;
  isLocalLibraryMode?: boolean;
  onClose: () => void;
  onSelectLecture: (lecture: LectureRecord) => void;
  onExportLecture: (lecture: LectureRecord) => void;
  onDeleteLecture: (lectureId: string) => Promise<void>;
  onAttachLocalAudio: (lectureId: string, file: File) => Promise<void>;
  onOpenUpload: (mode?: 'create' | 'podcast' | 'import') => void;
  onSignIn: () => void;
}

export const LibraryModal: React.FC<LibraryModalProps> = ({
  isOpen,
  demoLecture,
  userLectures,
  activeLectureId,
  cachedAudioIds,
  isSignedIn,
  isOfflineMode = false,
  isLocalLibraryMode = false,
  onClose,
  onSelectLecture,
  onExportLecture,
  onDeleteLecture,
  onAttachLocalAudio,
  onOpenUpload,
  onSignIn,
}) => {
  const attachTargetIdRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Lecture library">
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Your Lectures</h2>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close library">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          <input
            ref={fileInputRef}
            type="file"
            accept={ATTACH_MEDIA_ACCEPT}
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              const targetId = attachTargetIdRef.current;
              e.target.value = '';
              if (file && targetId) {
                void onAttachLocalAudio(targetId, file);
              }
            }}
          />

          {demoLecture && (
            <div>
              <div className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={13} style={{ color: 'var(--accent)' }} />
                <span>Featured Demo Lecture</span>
              </div>
              <div
                className={`library-item ${activeLectureId === demoLecture.id ? 'active' : ''}`}
                onClick={() => {
                  onSelectLecture(demoLecture);
                  onClose();
                }}
                role="button"
                tabIndex={0}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: '0.93rem' }}>{demoLecture.title}</div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                    {demoLecture.speaker} · {demoLecture.sentenceCount} sentences · {formatTime(demoLecture.durationSec)}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost"
                    style={{ width: 34, height: 34 }}
                    title="Export lecture bundle"
                    aria-label={`Export ${demoLecture.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onClose();
                      onExportLecture(demoLecture);
                    }}
                  >
                    <Share2 size={15} />
                  </button>
                  <span className="mono-badge">Demo</span>
                </div>
              </div>
            </div>
          )}

          <div>
            <div
              className="field-label"
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}
            >
              <span>
                {isLocalLibraryMode ? 'On-Device Library' : 'Synced Library'} ({userLectures.length})
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {!isOfflineMode && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      onClose();
                      onOpenUpload('podcast');
                    }}
                  >
                    <Rss size={14} />
                    <span>Podcasts</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    onClose();
                    onOpenUpload('import');
                  }}
                >
                  <Package size={14} />
                  <span>Import</span>
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    onClose();
                    onOpenUpload('create');
                  }}
                >
                  <Plus size={14} />
                  <span>Add Media</span>
                </button>
              </div>
            </div>

            {!isLocalLibraryMode && !isSignedIn && userLectures.length === 0 ? (
              <div
                style={{
                  padding: '16px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border)',
                  background: 'var(--bg-canvas)',
                  textAlign: 'center',
                }}
              >
                <p style={{ margin: '0 0 10px', fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
                  Sign in with Google to sync your transcripts, playback bookmarks, and timeline Q&amp;A threads across devices.
                </p>
                <button type="button" className="btn btn-primary btn-sm" onClick={onSignIn}>
                  Sign in with Google
                </button>
              </div>
            ) : userLectures.length === 0 ? (
              <p style={{ margin: '8px 0', fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                {isOfflineMode
                  ? 'No local lectures saved yet. Click Add Media to load a video/audio file with a transcript (.srt, .vtt, .txt, .json), or import a .lectura.zip bundle.'
                  : 'No uploaded lectures yet. Upload an MP4 video, MP3 audio, or import a .lectura.zip bundle transferred from another device.'}
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {userLectures.map((lec) => {
                  const hasCachedAudio = cachedAudioIds.has(lec.id);
                  const isVid = isVideoLecture(lec);
                  return (
                    <div
                      key={lec.id}
                      className={`library-item ${activeLectureId === lec.id ? 'active' : ''}`}
                      onClick={() => {
                        onSelectLecture(lec);
                        onClose();
                      }}
                      role="button"
                      tabIndex={0}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 600, fontSize: '0.92rem' }}>{lec.title}</span>
                          {isVid && (
                            <span className="media-kind-badge">
                              <Film size={11} />
                              <span>Video</span>
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                          {lec.sentenceCount} sentences · {formatTime(lec.durationSec)}
                          {lec.lastPositionSec > 2 && ` · Resumed at ${formatTime(lec.lastPositionSec)}`}
                        </div>
                        <div style={{ marginTop: 5, display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.74rem' }}>
                          {hasCachedAudio ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--teal)' }}>
                              <CheckCircle2 size={12} /> {isVid ? 'Video cached on this device' : 'Audio cached on this device'}
                            </span>
                          ) : (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--amber)' }}>
                              <HardDrive size={12} /> Transcript synced · attach {isVid ? 'video' : 'audio'} or import bundle
                            </span>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        {!hasCachedAudio && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              attachTargetIdRef.current = lec.id;
                              fileInputRef.current?.click();
                            }}
                          >
                            <Upload size={13} />
                            <span>Attach</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          style={{ width: 34, height: 34 }}
                          title="Export lecture bundle"
                          aria-label={`Export ${lec.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onClose();
                            onExportLecture(lec);
                          }}
                        >
                          <Share2 size={15} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-icon btn-ghost"
                          style={{ width: 34, height: 34 }}
                          title="Delete lecture"
                          aria-label={`Delete ${lec.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void onDeleteLecture(lec.id);
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
