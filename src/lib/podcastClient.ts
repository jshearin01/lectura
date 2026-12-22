import type {
  ParsedPodcastFeed,
  PodcastEpisode,
  PodcastFeedRecord,
  PodcastSearchResult,
} from '../types';

const LOCAL_FEEDS_KEY = 'lectura_local_podcast_feeds_v1';
const DOWNLOAD_CHUNK_BYTES = 6 * 1024 * 1024; // 6 MiB chunks stay well under Cloud Run's 32 MiB limit
const MAX_EPISODE_BYTES = 120 * 1024 * 1024; // Matches Lectura's local audio cap

export interface DownloadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  stageLabel: string;
}

export function loadLocalPodcastFeeds(): PodcastFeedRecord[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_FEEDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((f) => f && typeof f.feedUrl === 'string' && typeof f.id === 'string');
  } catch {
    return [];
  }
}

export function saveLocalPodcastFeeds(feeds: PodcastFeedRecord[]): void {
  try {
    window.localStorage.setItem(LOCAL_FEEDS_KEY, JSON.stringify(feeds.slice(0, 60)));
  } catch {
    // ignore storage quota errors
  }
}

export async function searchPodcasts(query: string, signal?: AbortSignal): Promise<PodcastSearchResult[]> {
  const resp = await fetch(`/api/podcast/search?q=${encodeURIComponent(query.trim())}`, { signal });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || 'Could not search podcasts.');
  }
  return Array.isArray(data.results) ? data.results : [];
}

export async function fetchPodcastFeed(feedUrl: string, signal?: AbortSignal): Promise<ParsedPodcastFeed> {
  const resp = await fetch(`/api/podcast/feed?url=${encodeURIComponent(feedUrl.trim())}`, { signal });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || 'Could not load podcast RSS feed.');
  }
  return data as ParsedPodcastFeed;
}

export async function fetchPodcastTranscript(
  transcriptUrl: string,
  signal?: AbortSignal
): Promise<{ text: string; contentType: string; fileName: string }> {
  const resp = await fetch(`/api/podcast/transcript?url=${encodeURIComponent(transcriptUrl)}`, { signal });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error || 'Could not fetch episode transcript.');
  }
  return {
    text: String(data.text || ''),
    contentType: String(data.contentType || 'text/plain'),
    fileName: String(data.fileName || 'transcript.txt'),
  };
}

function sanitizeEpisodeFilename(title: string, mimeType: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'podcast-episode';
  const ext = mimeType.includes('mp4') || mimeType.includes('m4a')
    ? 'm4a'
    : mimeType.includes('ogg')
      ? 'ogg'
      : mimeType.includes('wav')
        ? 'wav'
        : 'mp3';
  return `${base}.${ext}`;
}

function parseContentRangeTotal(contentRange: string | null): number {
  if (!contentRange) return 0;
  const m = contentRange.match(/\/(\d+)$/);
  return m ? Number(m[1]) : 0;
}

export async function downloadPodcastEpisodeAudio(
  episode: PodcastEpisode,
  onProgress: (p: DownloadProgress) => void,
  signal?: AbortSignal
): Promise<File> {
  const proxyUrl = `/api/podcast/audio?url=${encodeURIComponent(episode.audioUrl)}`;
  let totalBytes = episode.audioBytes || 0;
  let mimeType = episode.audioType || 'audio/mpeg';

  onProgress({
    loadedBytes: 0,
    totalBytes,
    percent: 2,
    stageLabel: 'Connecting to podcast host...',
  });

  // First chunk request uses Range so even huge 100+ MB episodes download cleanly under Cloud Run's 32 MiB response limit
  const firstEnd = DOWNLOAD_CHUNK_BYTES - 1;
  const firstResp = await fetch(proxyUrl, {
    headers: { Range: `bytes=0-${firstEnd}` },
    signal,
  });

  if (!firstResp.ok && firstResp.status !== 206) {
    const errBody = await firstResp.json().catch(() => ({}));
    throw new Error(errBody?.error || `Failed to download episode audio (HTTP ${firstResp.status}).`);
  }

  const respMime = firstResp.headers.get('content-type');
  if (respMime && respMime.startsWith('audio/')) {
    mimeType = respMime.split(';')[0].trim();
  }

  const chunks: ArrayBuffer[] = [];

  if (firstResp.status === 200) {
    // Upstream returned the full file directly (small episode or server ignored Range)
    const buf = await firstResp.arrayBuffer();
    if (buf.byteLength === 0) throw new Error('Downloaded audio file was empty.');
    chunks.push(buf);
    onProgress({
      loadedBytes: buf.byteLength,
      totalBytes: buf.byteLength,
      percent: 100,
      stageLabel: `Downloaded ${(buf.byteLength / (1024 * 1024)).toFixed(1)} MB`,
    });
  } else {
    // 206 Partial Content — download remaining 6 MiB chunks sequentially with live progress
    const firstBuf = await firstResp.arrayBuffer();
    chunks.push(firstBuf);
    const rangeTotal = parseContentRangeTotal(firstResp.headers.get('content-range'));
    if (rangeTotal > 0) totalBytes = rangeTotal;
    if (totalBytes > MAX_EPISODE_BYTES) {
      throw new Error(
        `Episode is ${(totalBytes / (1024 * 1024)).toFixed(0)} MB, exceeding Lectura's 120 MB on-device limit.`
      );
    }

    let offset = firstBuf.byteLength;
    const report = () => {
      const pct = totalBytes > 0 ? Math.min(99, Math.round((offset / totalBytes) * 100)) : 50;
      const loadedMb = (offset / (1024 * 1024)).toFixed(1);
      const totalMb = totalBytes > 0 ? ` / ${(totalBytes / (1024 * 1024)).toFixed(1)} MB` : ' MB';
      onProgress({
        loadedBytes: offset,
        totalBytes,
        percent: pct,
        stageLabel: `Downloading audio (${loadedMb}${totalMb})...`,
      });
    };
    report();

    while (totalBytes === 0 || offset < totalBytes) {
      const end = totalBytes > 0
        ? Math.min(offset + DOWNLOAD_CHUNK_BYTES - 1, totalBytes - 1)
        : offset + DOWNLOAD_CHUNK_BYTES - 1;
      const resp = await fetch(proxyUrl, {
        headers: { Range: `bytes=${offset}-${end}` },
        signal,
      });
      if (resp.status === 416) {
        break; // Reached end of file cleanly
      }
      if (!resp.ok && resp.status !== 206) {
        const errBody = await resp.json().catch(() => ({}));
        throw new Error(errBody?.error || `Audio download interrupted (HTTP ${resp.status}).`);
      }
      const partBuf = await resp.arrayBuffer();
      if (partBuf.byteLength === 0) break;
      chunks.push(partBuf);
      offset += partBuf.byteLength;
      if (offset > MAX_EPISODE_BYTES) {
        throw new Error("Episode exceeded Lectura's 120 MB on-device limit.");
      }
      report();
      if (resp.status === 200) break;
    }

    onProgress({
      loadedBytes: offset,
      totalBytes: totalBytes || offset,
      percent: 100,
      stageLabel: `Downloaded ${(offset / (1024 * 1024)).toFixed(1)} MB`,
    });
  }

  const filename = sanitizeEpisodeFilename(episode.title, mimeType);
  return new File(chunks, filename, { type: mimeType });
}
