import type { LectureRecord } from '../types';

export const VIDEO_EXTENSIONS_RE = /\.(mp4|m4v|webm|mov|ogv)$/i;

export const UPLOAD_MEDIA_ACCEPT =
  'audio/*,video/mp4,video/webm,video/quicktime,.mp3,.wav,.m4a,.ogg,.mp4,.m4v,.webm,.mov,.zip';

export const ATTACH_MEDIA_ACCEPT =
  'audio/*,video/mp4,video/webm,video/quicktime,.mp3,.wav,.m4a,.ogg,.mp4,.m4v,.webm,.mov';

export interface CapturedVideoFrame {
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  capturedAtSec: number;
}

export function isVideoFileName(fileName?: string | null): boolean {
  if (!fileName) return false;
  return VIDEO_EXTENSIONS_RE.test(fileName.trim());
}

export function isVideoMimeType(mimeType?: string | null): boolean {
  if (!mimeType) return false;
  return mimeType.toLowerCase().startsWith('video/');
}

export function isVideoBlob(blob?: Blob | null): boolean {
  if (!blob) return false;
  if (isVideoMimeType(blob.type)) return true;
  if (typeof File !== 'undefined' && blob instanceof File) {
    return isVideoFileName(blob.name);
  }
  return false;
}

export function isVideoLecture(
  lecture: Pick<LectureRecord, 'audioFileName' | 'isDemo'> | null | undefined,
  cachedBlobType?: string | null
): boolean {
  if (!lecture || lecture.isDemo) return false;
  if (isVideoMimeType(cachedBlobType)) return true;
  return isVideoFileName(lecture.audioFileName);
}

export function getMediaKindLabel(isVideo: boolean): 'Video' | 'Audio' {
  return isVideo ? 'Video' : 'Audio';
}

export function inferMediaMimeType(fileName: string, fallbackType?: string): string {
  if (fallbackType && fallbackType !== 'application/octet-stream') {
    return fallbackType;
  }
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.ogv')) return 'video/ogg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.aac')) return 'audio/aac';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  return 'audio/mpeg';
}

export function measureMediaDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const isVideo = isVideoBlob(file);
    const el: HTMLMediaElement = isVideo ? document.createElement('video') : new Audio();
    let settled = false;

    const finish = (dur: number) => {
      if (settled) return;
      settled = true;
      el.onloadedmetadata = null;
      el.onerror = null;
      try {
        el.removeAttribute('src');
        el.load();
      } catch {
        // ignore
      }
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(dur) && dur > 0 ? dur : 0);
    };

    const timer = window.setTimeout(() => finish(0), 12_000);

    el.preload = 'metadata';
    if (isVideo) {
      (el as HTMLVideoElement).muted = true;
      (el as HTMLVideoElement).playsInline = true;
    }
    el.onloadedmetadata = () => {
      window.clearTimeout(timer);
      finish(el.duration);
    };
    el.onerror = () => {
      window.clearTimeout(timer);
      finish(0);
    };
    el.src = url;
  });
}

/**
 * Capture the currently displayed video frame as a compact JPEG for Gemini vision context.
 */
export function captureVideoFrame(
  video: HTMLVideoElement | null,
  maxWidth = 1024,
  quality = 0.82
): CapturedVideoFrame | null {
  if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }

  const scale = Math.min(1, maxWidth / video.videoWidth);
  const width = Math.max(1, Math.round(video.videoWidth * scale));
  const height = Math.max(1, Math.round(video.videoHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  try {
    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const base64 = dataUrl.slice(commaIdx + 1);
    if (!base64) return null;

    return {
      dataUrl,
      base64,
      mimeType: 'image/jpeg',
      width,
      height,
      capturedAtSec: Number.isFinite(video.currentTime) ? Number(video.currentTime.toFixed(2)) : 0,
    };
  } catch {
    return null;
  }
}
