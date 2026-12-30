import type { LocalLlmConfig, TranscriptSentence } from '../types';
import { deleteAudioBlob, getAudioBlob, saveAudioBlob } from './audioCache';
import { transcribeChunkLocally } from './localLlmClient';
import { inferMediaMimeType, isVideoBlob } from './mediaUtils';
import { extractVideoAudioForTranscription } from './mp4AudioExtractor';

const JOB_STORAGE_KEY = 'lectura_pending_transcribe_job_v1';
const PENDING_AUDIO_ID = '__pending_transcribe_audio__';
const PENDING_SOURCE_MEDIA_ID = '__pending_transcribe_source_media__';

export interface ChunkSpec {
  chunkIndex: number;
  byteStart: number;
  byteEnd: number;
  startSec: number;
  durationSec: number;
}

export interface PendingTranscribeJob {
  jobId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  sourceMimeType?: string;
  chunkExtension?: string;
  isVideoSource?: boolean;
  durationSec: number;
  title: string;
  speaker: string;
  description: string;
  chunks: ChunkSpec[];
  completedChunks: Record<string, TranscriptSentence[]>;
  status: 'running' | 'completed';
  startedAt: number;
  updatedAt: number;
}

export interface TranscriptionProgress {
  completedCount: number;
  totalChunks: number;
  percent: number;
  sentencesSoFar: number;
  elapsedSec: number;
  etaSec: number | null;
  latestSentence: string;
  stageLabel: string;
}

export function loadPendingTranscribeJob(): PendingTranscribeJob | null {
  try {
    const raw = window.localStorage.getItem(JOB_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingTranscribeJob;
    if (!parsed?.jobId || !Array.isArray(parsed.chunks) || parsed.chunks.length === 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function savePendingTranscribeJob(job: PendingTranscribeJob): void {
  try {
    window.localStorage.setItem(
      JOB_STORAGE_KEY,
      JSON.stringify({
        ...job,
        updatedAt: Date.now(),
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

export async function clearPendingTranscribeJob(): Promise<void> {
  try {
    window.localStorage.removeItem(JOB_STORAGE_KEY);
  } catch {
    // ignore
  }
  await deleteAudioBlob(PENDING_AUDIO_ID);
  await deleteAudioBlob(PENDING_SOURCE_MEDIA_ID);
}

/**
 * Load both the transcription audio stream (compact AAC/WAV/MP3) and original media file (if cached)
 * when resuming an interrupted transcription after a page reload.
 */
export async function loadPendingTranscribeMedia(): Promise<{
  transcribeBlob: Blob;
  originalFile: File | null;
} | null> {
  const job = loadPendingTranscribeJob();
  if (!job) return null;
  const txBlob = await getAudioBlob(PENDING_AUDIO_ID);
  if (!txBlob) return null;

  if (job.isVideoSource) {
    const sourceBlob = await getAudioBlob(PENDING_SOURCE_MEDIA_ID);
    const originalFile = sourceBlob
      ? new File([sourceBlob], job.fileName, {
          type: job.sourceMimeType || inferMediaMimeType(job.fileName),
        })
      : null;
    return { transcribeBlob: txBlob, originalFile };
  }

  const originalFile = new File([txBlob], job.fileName, {
    type: job.mimeType || inferMediaMimeType(job.fileName),
  });
  return { transcribeBlob: txBlob, originalFile };
}

export async function loadPendingTranscribeAudio(): Promise<File | null> {
  const media = await loadPendingTranscribeMedia();
  return media?.originalFile || null;
}

/**
 * Locate the nearest valid MPEG audio frame sync header (0xFF followed by 0xE0 mask)
 * near a target byte offset so sliced MP3 chunks remain valid standalone MP3 clips.
 */
function findMp3FrameSync(bytes: Uint8Array, targetOffset: number, minOffset: number, maxOffset: number): number {
  const clamped = Math.max(minOffset, Math.min(maxOffset - 2, targetOffset));
  const searchRadius = 65536;
  const end = Math.min(maxOffset - 2, clamped + searchRadius);
  for (let i = clamped; i < end; i++) {
    if (bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0 && (bytes[i + 1] & 0x06) !== 0x00) {
      return i;
    }
  }
  return clamped;
}

function skipId3v2Header(bytes: Uint8Array): number {
  if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    // Syncsafe 28-bit integer size
    const size =
      ((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f);
    return Math.min(bytes.length, 10 + size);
  }
  return 0;
}

function extensionForMime(mimeType: string, fallbackFileName?: string): string {
  const m = mimeType.toLowerCase();
  if (m.includes('aac')) return 'aac';
  if (m.includes('wav')) return 'wav';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('webm')) return 'webm';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('quicktime')) return 'mov';
  const match = /\.([a-z0-9]{2,5})$/i.exec(fallbackFileName || '');
  return match ? match[1].toLowerCase() : 'mp3';
}

export async function buildChunkPlan(file: File, durationSec: number): Promise<ChunkSpec[]> {
  const isMp3 =
    file.name.toLowerCase().endsWith('.mp3') ||
    file.type === 'audio/mpeg' ||
    file.type === 'audio/mp3';

  const safeDuration = durationSec > 0 ? durationSec : Math.max(30, file.size / 16000);

  // Small files or non-MP3 containers (< 2.5 min or < 2.4 MB) go in a single fast request
  if (!isMp3 || (safeDuration <= 150 && file.size <= 2.4 * 1024 * 1024)) {
    return [
      {
        chunkIndex: 0,
        byteStart: 0,
        byteEnd: file.size,
        startSec: 0,
        durationSec: Number(safeDuration.toFixed(2)),
      },
    ];
  }

  // Target ~120s per chunk (capped at <= 3.2 MB per chunk for snappy parallel uploads)
  const targetByTime = Math.ceil(safeDuration / 120);
  const targetBySize = Math.ceil(file.size / (3.2 * 1024 * 1024));
  const chunkCount = Math.max(2, Math.min(60, Math.max(targetByTime, targetBySize)));

  const bytes = new Uint8Array(await file.arrayBuffer());
  const audioStart = skipId3v2Header(bytes);
  const audioSpan = Math.max(1, bytes.length - audioStart);

  const boundaries: number[] = [audioStart];
  for (let i = 1; i < chunkCount; i++) {
    const approx = audioStart + Math.floor((audioSpan * i) / chunkCount);
    const aligned = findMp3FrameSync(bytes, approx, boundaries[boundaries.length - 1] + 4096, bytes.length);
    if (aligned > boundaries[boundaries.length - 1] && aligned < bytes.length - 1024) {
      boundaries.push(aligned);
    }
  }
  boundaries.push(bytes.length);

  const chunks: ChunkSpec[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const byteStart = boundaries[i];
    const byteEnd = boundaries[i + 1];
    const startFrac = (byteStart - audioStart) / audioSpan;
    const endFrac = (byteEnd - audioStart) / audioSpan;
    const startSec = Number((startFrac * safeDuration).toFixed(2));
    const endSec = Number((endFrac * safeDuration).toFixed(2));
    chunks.push({
      chunkIndex: i,
      byteStart,
      byteEnd,
      startSec,
      durationSec: Number(Math.max(1, endSec - startSec).toFixed(2)),
    });
  }

  return chunks;
}

export function mergeCompletedChunkSentences(job: PendingTranscribeJob): TranscriptSentence[] {
  const merged: TranscriptSentence[] = [];
  for (let i = 0; i < job.chunks.length; i++) {
    const list = job.completedChunks[String(i)] || [];
    for (const s of list) {
      const text = String(s.text || '').trim();
      if (!text) continue;
      const prevEnd = merged.length > 0 ? merged[merged.length - 1].end : 0;
      const start = Math.max(prevEnd, Number(s.start) || prevEnd);
      const end = Math.max(start + 0.4, Number(s.end) || start + 2);
      merged.push({
        index: merged.length,
        start: Number(start.toFixed(2)),
        end: Number(end.toFixed(2)),
        text,
      });
    }
  }
  return merged;
}

export async function createOrResumePendingJob(
  file: File,
  durationSec: number,
  initialMeta: { title: string; speaker: string; description: string },
  onStage?: (label: string) => void
): Promise<{ job: PendingTranscribeJob; transcribeBlob: Blob }> {
  const existing = loadPendingTranscribeJob();
  if (
    existing &&
    existing.fileName === file.name &&
    existing.fileSize === file.size &&
    existing.chunks.length > 0
  ) {
    const cached = await getAudioBlob(PENDING_AUDIO_ID);
    if (cached) {
      return { job: existing, transcribeBlob: cached };
    }
    if (!existing.isVideoSource) {
      await saveAudioBlob(PENDING_AUDIO_ID, file);
      return { job: existing, transcribeBlob: file };
    }
  }

  const isVideo = isVideoBlob(file);
  const sourceMimeType = inferMediaMimeType(file.name, file.type);

  if (isVideo) {
    // Extract compact audio track from MP4/MOV/WebM so even multi-hundred-MB videos
    // transcribe in fast ~2-minute parallel chunks with minimal memory & upload bandwidth.
    const extracted = await extractVideoAudioForTranscription(file, onStage);

    if (extracted && extracted.chunks.length > 0) {
      await saveAudioBlob(PENDING_AUDIO_ID, extracted.audioBlob);
      // Best-effort cache of original video for reload recovery if within comfortable size
      if (file.size <= 350 * 1024 * 1024) {
        await saveAudioBlob(PENDING_SOURCE_MEDIA_ID, file);
      }
      const effectiveDuration = durationSec > 0 ? durationSec : extracted.durationSec;
      const job: PendingTranscribeJob = {
        jobId: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        fileName: file.name,
        fileSize: file.size,
        mimeType: extracted.mimeType,
        sourceMimeType,
        chunkExtension: extracted.extension,
        isVideoSource: true,
        durationSec: effectiveDuration,
        title: initialMeta.title,
        speaker: initialMeta.speaker,
        description: initialMeta.description,
        chunks: extracted.chunks,
        completedChunks: {},
        status: 'running',
        startedAt: Date.now(),
        updatedAt: Date.now(),
      };
      savePendingTranscribeJob(job);
      return { job, transcribeBlob: extracted.audioBlob };
    }

    // Fallback for small videos whose audio codec couldn't be demuxed/decoded client-side
    if (file.size <= 25 * 1024 * 1024) {
      await saveAudioBlob(PENDING_AUDIO_ID, file);
      await saveAudioBlob(PENDING_SOURCE_MEDIA_ID, file);
      const safeDuration = durationSec > 0 ? durationSec : 60;
      const job: PendingTranscribeJob = {
        jobId: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        fileName: file.name,
        fileSize: file.size,
        mimeType: sourceMimeType,
        sourceMimeType,
        chunkExtension: extensionForMime(sourceMimeType, file.name),
        isVideoSource: true,
        durationSec: safeDuration,
        title: initialMeta.title,
        speaker: initialMeta.speaker,
        description: initialMeta.description,
        chunks: [
          {
            chunkIndex: 0,
            byteStart: 0,
            byteEnd: file.size,
            startSec: 0,
            durationSec: Number(safeDuration.toFixed(2)),
          },
        ],
        completedChunks: {},
        status: 'running',
        startedAt: Date.now(),
        updatedAt: Date.now(),
      };
      savePendingTranscribeJob(job);
      return { job, transcribeBlob: file };
    }

    throw new Error(
      'Could not extract the audio track from this large video file. Try an MP4 with AAC audio, or attach an SRT/VTT subtitle file instead.'
    );
  }

  // Also allow M4A (AAC in MP4 container) to benefit from streaming demux when large!
  if (
    (file.name.toLowerCase().endsWith('.m4a') || file.type === 'audio/mp4' || file.type === 'audio/x-m4a') &&
    file.size > 4 * 1024 * 1024
  ) {
    const extracted = await extractVideoAudioForTranscription(file, onStage);
    if (extracted && extracted.chunks.length > 0) {
      await saveAudioBlob(PENDING_AUDIO_ID, extracted.audioBlob);
      const job: PendingTranscribeJob = {
        jobId: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        fileName: file.name,
        fileSize: file.size,
        mimeType: extracted.mimeType,
        sourceMimeType,
        chunkExtension: extracted.extension,
        isVideoSource: false,
        durationSec: durationSec > 0 ? durationSec : extracted.durationSec,
        title: initialMeta.title,
        speaker: initialMeta.speaker,
        description: initialMeta.description,
        chunks: extracted.chunks,
        completedChunks: {},
        status: 'running',
        startedAt: Date.now(),
        updatedAt: Date.now(),
      };
      savePendingTranscribeJob(job);
      return { job, transcribeBlob: extracted.audioBlob };
    }
  }

  await saveAudioBlob(PENDING_AUDIO_ID, file);
  const chunks = await buildChunkPlan(file, durationSec);
  const job: PendingTranscribeJob = {
    jobId: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    fileName: file.name,
    fileSize: file.size,
    mimeType: sourceMimeType,
    sourceMimeType,
    chunkExtension: extensionForMime(sourceMimeType, file.name),
    isVideoSource: false,
    durationSec: durationSec > 0 ? durationSec : chunks.reduce((a, c) => a + c.durationSec, 0),
    title: initialMeta.title,
    speaker: initialMeta.speaker,
    description: initialMeta.description,
    chunks,
    completedChunks: {},
    status: 'running',
    startedAt: Date.now(),
    updatedAt: Date.now(),
  };
  savePendingTranscribeJob(job);
  return { job, transcribeBlob: file };
}

export async function runResumableTranscription(params: {
  job: PendingTranscribeJob;
  file: Blob;
  clientApiKey: string;
  localWhisper?: {
    config: LocalLlmConfig;
    useLocalProxy: boolean;
  } | null;
  signal: AbortSignal;
  onProgress: (progress: TranscriptionProgress, job: PendingTranscribeJob) => void;
  onNeedsApiKey: () => void;
}): Promise<{
  job: PendingTranscribeJob;
  sentences: TranscriptSentence[];
}> {
  const { file, clientApiKey, localWhisper, signal, onProgress, onNeedsApiKey } = params;
  const job: PendingTranscribeJob = {
    ...params.job,
    completedChunks: { ...params.job.completedChunks },
    status: 'running',
  };

  const totalChunks = job.chunks.length;
  const pendingIndices = job.chunks
    .map((c) => c.chunkIndex)
    .filter((idx) => !Array.isArray(job.completedChunks[String(idx)]));

  const sessionStartMs = Date.now();
  const initialDoneCount = totalChunks - pendingIndices.length;
  let sessionCompletedCount = 0;
  let latestSentence = '';
  const chunkExt = job.chunkExtension || extensionForMime(job.mimeType || 'audio/mpeg', job.fileName);

  const emitProgress = (stageLabel: string) => {
    const completedCount = Object.keys(job.completedChunks).length;
    const sentencesSoFar = Object.values(job.completedChunks).reduce(
      (sum, arr) => sum + arr.length,
      0
    );
    const elapsedSec = Math.max(1, Math.round((Date.now() - sessionStartMs) / 1000));
    const remaining = totalChunks - completedCount;
    let etaSec: number | null = null;
    if (sessionCompletedCount > 0 && remaining > 0) {
      const secPerChunk = elapsedSec / sessionCompletedCount;
      etaSec = Math.max(2, Math.round(secPerChunk * remaining));
    }
    const percent = Math.min(99, Math.round((completedCount / totalChunks) * 100));
    onProgress(
      {
        completedCount,
        totalChunks,
        percent: completedCount >= totalChunks ? 100 : percent,
        sentencesSoFar,
        elapsedSec,
        etaSec,
        latestSentence,
        stageLabel,
      },
      job
    );
  };

  emitProgress(
    initialDoneCount > 0
      ? `Resuming from segment ${initialDoneCount + 1} of ${totalChunks}...`
      : localWhisper
        ? `Transcribing offline via local Whisper (${totalChunks} ${totalChunks === 1 ? 'segment' : 'segments'})...`
        : totalChunks > 1
          ? job.isVideoSource
            ? `Audio track extracted into ${totalChunks} parallel segments — transcribing...`
            : `Split into ${totalChunks} parallel segments — transcribing...`
          : 'Transcribing audio track with timestamps...'
  );

  let nextQueuePos = 0;
  let fatalError: Error | null = null;

  const transcribeOneChunk = async (chunk: ChunkSpec): Promise<void> => {
    const slice = file.slice(chunk.byteStart, chunk.byteEnd, job.mimeType || 'audio/mpeg');
    const includeMetadata = chunk.chunkIndex === 0 && !job.title.trim();

    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      try {
        let chunkSentences: TranscriptSentence[] = [];
        if (localWhisper) {
          chunkSentences = await transcribeChunkLocally({
            slice,
            fileName: `chunk-${chunk.chunkIndex}.${chunkExt}`,
            chunkStartSec: chunk.startSec,
            chunkDurationSec: chunk.durationSec,
            config: localWhisper.config,
            useLocalProxy: localWhisper.useLocalProxy,
            signal,
          });
        } else {
          const fd = new FormData();
          fd.append('audio', slice, `chunk-${chunk.chunkIndex}.${chunkExt}`);
          fd.append('chunkStartSec', String(chunk.startSec));
          fd.append('chunkDurationSec', String(chunk.durationSec));
          if (includeMetadata) fd.append('includeMetadata', 'true');

          const headers: Record<string, string> = {};
          if (clientApiKey) headers['x-gemini-api-key'] = clientApiKey;

          const resp = await fetch('/api/transcribe-chunk', {
            method: 'POST',
            headers,
            body: fd,
            signal,
          });
          const data = await resp.json();

          if (!resp.ok) {
            if (data?.needsApiKey) {
              onNeedsApiKey();
              throw new Error(data.error || 'Gemini API key required.');
            }
            throw new Error(data?.error || `Segment ${chunk.chunkIndex + 1} failed.`);
          }

          chunkSentences = Array.isArray(data.sentences) ? data.sentences : [];
          if (includeMetadata) {
            if (data.title && !job.title.trim()) job.title = data.title;
            if (data.speaker && !job.speaker.trim()) job.speaker = data.speaker;
            if (data.description && !job.description.trim()) job.description = data.description;
          }
        }

        job.completedChunks[String(chunk.chunkIndex)] = chunkSentences;
        if (chunkSentences.length > 0) {
          latestSentence = chunkSentences[chunkSentences.length - 1].text;
        }
        sessionCompletedCount++;
        savePendingTranscribeJob(job);
        emitProgress(
          `Transcribed ${Object.keys(job.completedChunks).length} of ${totalChunks} segments`
        );
        return;
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') throw err;
        lastErr = err instanceof Error ? err : new Error('Segment transcription error');
        if (lastErr.message.toLowerCase().includes('api key')) throw lastErr;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
        }
      }
    }
    throw lastErr || new Error(`Failed to transcribe segment ${chunk.chunkIndex + 1}.`);
  };

  // Run sequentially on local Whisper to avoid overloading local CPU/GPU; 3 parallel chunks on Gemini
  const concurrency = localWhisper ? 1 : Math.min(3, Math.max(1, pendingIndices.length));
  const workers = Array.from({ length: concurrency }, async () => {
    while (!fatalError && !signal.aborted) {
      const pos = nextQueuePos++;
      if (pos >= pendingIndices.length) return;
      const chunkIdx = pendingIndices[pos];
      const chunk = job.chunks[chunkIdx];
      try {
        await transcribeOneChunk(chunk);
      } catch (err: unknown) {
        fatalError = err instanceof Error ? err : new Error('Transcription interrupted.');
        return;
      }
    }
  });

  await Promise.all(workers);

  if (signal.aborted) {
    throw new DOMException('Transcription cancelled.', 'AbortError');
  }
  if (fatalError) {
    throw fatalError;
  }

  const merged = mergeCompletedChunkSentences(job);
  if (merged.length === 0) {
    throw new Error('No spoken sentences were detected in this recording.');
  }

  job.status = 'completed';
  savePendingTranscribeJob(job);

  onProgress(
    {
      completedCount: totalChunks,
      totalChunks,
      percent: 100,
      sentencesSoFar: merged.length,
      elapsedSec: Math.max(1, Math.round((Date.now() - sessionStartMs) / 1000)),
      etaSec: 0,
      latestSentence: merged[merged.length - 1]?.text || '',
      stageLabel: `Finished! ${merged.length} timestamped sentences ready.`,
    },
    job
  );

  return { job, sentences: merged };
}
