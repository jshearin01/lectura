import React, { useState } from 'react';
import {
  Download,
  FileAudio,
  FileText,
  Film,
  Loader2,
  Package,
  Share2,
  X,
} from 'lucide-react';
import type { LectureRecord, QaThreadRecord } from '../types';
import { isVideoLecture } from '../lib/mediaUtils';
import {
  buildLectureBundleFile,
  sentencesToSrt,
  shareOrDownloadFile,
  slugifyFilename,
  triggerFileDownload,
} from '../lib/lectureBundle';
import { formatTime } from '../lib/transcriptParser';

interface ExportModalProps {
  isOpen: boolean;
  lecture: LectureRecord | null;
  threads: QaThreadRecord[];
  resolveAudioBlob: (lecture: LectureRecord) => Promise<Blob | null>;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  lecture,
  threads,
  resolveAudioBlob,
  onClose,
  onNotify,
}) => {
  const [busyAction, setBusyAction] = useState<'bundle-share' | 'bundle-dl' | 'mp3' | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen || !lecture) return null;

  const baseSlug = slugifyFilename(lecture.title);
  const isVideo = isVideoLecture(lecture);
  const mediaLabel = isVideo ? 'video' : 'MP3 audio';

  const handleExportBundle = async (preferShare: boolean) => {
    setError(null);
    setBusyAction(preferShare ? 'bundle-share' : 'bundle-dl');
    try {
      const audioBlob = await resolveAudioBlob(lecture);
      const bundleFile = await buildLectureBundleFile(lecture, threads, audioBlob);
      if (preferShare) {
        const outcome = await shareOrDownloadFile(
          bundleFile,
          `${lecture.title} (Lectura Bundle)`,
          'Import this .lectura.zip file in Lectura on your phone or laptop.'
        );
        onNotify(
          outcome === 'shared'
            ? 'Lecture bundle shared!'
            : `Downloaded ${bundleFile.name} — send it to your phone and tap Import.`
        );
      } else {
        triggerFileDownload(bundleFile, bundleFile.name);
        onNotify(
          audioBlob
            ? `Downloaded ${bundleFile.name} (${mediaLabel} + transcript + ${threads.length} Q&As).`
            : `Downloaded ${bundleFile.name} (transcript + ${threads.length} Q&As; no local ${isVideo ? 'video' : 'audio'} cached).`
        );
      }
      onClose();
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        // User canceled native share sheet
        return;
      }
      setError(err instanceof Error ? err.message : 'Could not export bundle.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadMp3 = async () => {
    setError(null);
    setBusyAction('mp3');
    try {
      const blob = await resolveAudioBlob(lecture);
      if (!blob) {
        setError(`No ${isVideo ? 'video file' : 'MP3'} is cached on this device for this lecture yet.`);
        return;
      }
      const filename = lecture.audioFileName || `${baseSlug}.${isVideo ? 'mp4' : 'mp3'}`;
      triggerFileDownload(blob, filename);
      onNotify(`Downloaded ${filename}`);
    } catch {
      setError(`Could not download ${isVideo ? 'video' : 'audio'} file.`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSrt = () => {
    const srt = sentencesToSrt(lecture.sentences);
    triggerFileDownload(new Blob([srt], { type: 'text/plain;charset=utf-8' }), `${baseSlug}.srt`);
    onNotify(`Downloaded ${baseSlug}.srt`);
  };

  const handleDownloadJson = () => {
    const payload = {
      title: lecture.title,
      speaker: lecture.speaker,
      description: lecture.description,
      durationSec: lecture.durationSec,
      sentences: lecture.sentences,
    };
    triggerFileDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
      `${baseSlug}.transcript.json`
    );
    onNotify(`Downloaded ${baseSlug}.transcript.json`);
  };

  const supportsNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Export lecture">
      <div className="modal-panel" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Export &amp; Transfer Lecture</h2>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close export dialog">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          {error && <div className="error-inline">{error}</div>}

          <div
            style={{
              padding: '14px 16px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--accent)',
              background: 'var(--accent-soft)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: '0.94rem', color: 'var(--text-primary)' }}>
              <Package size={18} style={{ color: 'var(--accent)' }} />
              <span>Portable Bundle (.lectura.zip)</span>
            </div>
            <p style={{ margin: '6px 0 12px', fontSize: '0.84rem', lineHeight: 1.5, color: 'var(--text-secondary)' }}>
              Packages the <strong>{mediaLabel}</strong>, all <strong>{lecture.sentenceCount} synced sentences</strong> ({formatTime(lecture.durationSec)}), and <strong>{threads.length} Q&amp;A markers</strong> into one standard ZIP file. AirDrop, message, or email it to another device and tap <strong>Upload / Import</strong> to restore everything in one tap.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                id="btn-export-bundle-download"
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busyAction !== null}
                onClick={() => void handleExportBundle(false)}
              >
                {busyAction === 'bundle-dl' ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
                <span>Download .lectura.zip</span>
              </button>

              {supportsNativeShare && (
                <button
                  id="btn-export-bundle-share"
                  type="button"
                  className="btn btn-teal btn-sm"
                  disabled={busyAction !== null}
                  onClick={() => void handleExportBundle(true)}
                >
                  {busyAction === 'bundle-share' ? <Loader2 size={14} className="spin" /> : <Share2 size={14} />}
                  <span>Share / Send to Phone</span>
                </button>
              )}
            </div>
          </div>

          <div>
            <span className="field-label">Or download individual files</span>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
              <button
                id="btn-export-mp3-only"
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busyAction !== null}
                onClick={() => void handleDownloadMp3()}
              >
                {busyAction === 'mp3' ? (
                  <Loader2 size={14} className="spin" />
                ) : isVideo ? (
                  <Film size={14} />
                ) : (
                  <FileAudio size={14} />
                )}
                <span>{isVideo ? 'Video File' : 'MP3 Audio'}</span>
              </button>

              <button
                id="btn-export-srt"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleDownloadSrt}
              >
                <FileText size={14} />
                <span>Transcript (.srt)</span>
              </button>

              <button
                id="btn-export-json"
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleDownloadJson}
              >
                <FileText size={14} />
                <span>Transcript (.json)</span>
              </button>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
