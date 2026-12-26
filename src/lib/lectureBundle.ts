import type { LectureRecord, QaThreadRecord, TranscriptSentence } from '../types';

export interface BundleManifest {
  format: 'lectura-bundle';
  version: 1;
  exportedAt: string;
  lecture: {
    id: string;
    title: string;
    speaker: string;
    description: string;
    audioFileName: string;
    audioMimeType: string;
    durationSec: number;
    lastPositionSec: number;
    lastSentenceIndex: number;
    sentences: TranscriptSentence[];
  };
  threads: Array<{
    id: string;
    anchorTimeSec: number;
    anchorSentenceIndex: number;
    anchorSentenceText: string;
    title: string;
    spoilerMode: 'no-spoilers' | 'full-context';
    tutorStyle: 'concise' | 'socratic' | 'deep-dive';
    interactionMode: 'live' | 'chat';
    messages: QaThreadRecord['messages'];
  }>;
}

export interface UnpackedBundle {
  manifest: BundleManifest;
  audioFile: File | null;
}

// ---------- Minimal Standards-Compliant ZIP (Store method 0) ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipInputEntry {
  name: string;
  data: Uint8Array;
}

export function createStoreZip(entries: ZipInputEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const checksum = crc32(data);
    const size = data.byteLength;

    // Local file header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // compression: 0 (store)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    // Central directory header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.byteLength + data.byteLength;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.byteLength;
  const output = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of localParts) {
    output.set(part, cursor);
    cursor += part.byteLength;
  }
  for (const part of centralParts) {
    output.set(part, cursor);
    cursor += part.byteLength;
  }
  output.set(eocd, cursor);
  return output;
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decompress deflated ZIP entries. Export directly from Lectura.');
  }
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  await writer.write(copy);
  await writer.close();
  const buf = await new Response(stream.readable).arrayBuffer();
  return new Uint8Array(buf);
}

export async function readZipEntries(buffer: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const decoder = new TextDecoder('utf-8');

  // Locate End of Central Directory (EOCD) scanning from the end
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid lecture bundle: not a valid ZIP archive.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  const result = new Map<string, Uint8Array>();
  let ptr = centralDirOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) {
      throw new Error('Corrupted ZIP central directory in lecture bundle.');
    }
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);

    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;

    if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Invalid local header for entry "${name}".`);
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compSize);

    if (method === 0) {
      result.set(name, rawSlice);
    } else if (method === 8) {
      result.set(name, await inflateRawBytes(rawSlice));
    } else {
      throw new Error(`Unsupported ZIP compression method (${method}) for "${name}".`);
    }
  }

  return result;
}

// ---------- Formatting & Bundle Helpers ----------

export function slugifyFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'lecture';
}

function formatSrtTime(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const hrs = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function sentencesToSrt(sentences: TranscriptSentence[]): string {
  return sentences
    .map(
      (s, i) =>
        `${i + 1}\n${formatSrtTime(s.start)} --> ${formatSrtTime(s.end)}\n${s.text}\n`
    )
    .join('\n');
}

export async function buildLectureBundleFile(
  lecture: LectureRecord,
  threads: QaThreadRecord[],
  audioBlob: Blob | null
): Promise<File> {
  const encoder = new TextEncoder();
  const baseSlug = slugifyFilename(lecture.title);
  const extMatch = /\.([a-z0-9]{2,5})$/i.exec(lecture.audioFileName || '');
  const audioExt = extMatch ? extMatch[1].toLowerCase() : 'mp3';
  const isVideoExt = /^(mp4|m4v|webm|mov|ogv)$/.test(audioExt);
  const audioEntryName = `${isVideoExt ? 'video' : 'audio'}.${audioExt}`;
  const defaultMime =
    audioExt === 'mp4' || audioExt === 'm4v'
      ? 'video/mp4'
      : audioExt === 'webm'
        ? 'video/webm'
        : audioExt === 'mov'
          ? 'video/quicktime'
          : audioExt === 'wav'
            ? 'audio/wav'
            : 'audio/mpeg';
  const audioMimeType = audioBlob?.type || defaultMime;

  const manifest: BundleManifest = {
    format: 'lectura-bundle',
    version: 1,
    exportedAt: new Date().toISOString(),
    lecture: {
      id: lecture.id,
      title: lecture.title,
      speaker: lecture.speaker,
      description: lecture.description,
      audioFileName: lecture.audioFileName || `${baseSlug}.${audioExt}`,
      audioMimeType,
      durationSec: lecture.durationSec,
      lastPositionSec: lecture.lastPositionSec,
      lastSentenceIndex: lecture.lastSentenceIndex,
      sentences: lecture.sentences,
    },
    threads: threads.map((t) => ({
      id: t.id,
      anchorTimeSec: t.anchorTimeSec,
      anchorSentenceIndex: t.anchorSentenceIndex,
      anchorSentenceText: t.anchorSentenceText,
      title: t.title,
      spoilerMode: t.spoilerMode,
      tutorStyle: t.tutorStyle,
      interactionMode: t.interactionMode,
      messages: t.messages,
    })),
  };

  const entries: ZipInputEntry[] = [
    {
      name: 'manifest.json',
      data: encoder.encode(JSON.stringify(manifest, null, 2)),
    },
    {
      name: 'transcript.srt',
      data: encoder.encode(sentencesToSrt(lecture.sentences)),
    },
  ];

  if (audioBlob) {
    const audioBytes = new Uint8Array(await audioBlob.arrayBuffer());
    entries.push({
      name: audioEntryName,
      data: audioBytes,
    });
  }

  const zipBytes = createStoreZip(entries);
  const zipBuffer = new ArrayBuffer(zipBytes.byteLength);
  new Uint8Array(zipBuffer).set(zipBytes);
  return new File([zipBuffer], `${baseSlug}.lectura.zip`, {
    type: 'application/zip',
  });
}

export async function unpackLectureBundleFile(file: File): Promise<UnpackedBundle> {
  const buf = await file.arrayBuffer();
  const entries = await readZipEntries(buf);
  const decoder = new TextDecoder('utf-8');

  // Support nested folder if a user re-zipped an extracted folder on macOS/Windows
  let manifestBytes: Uint8Array | undefined = entries.get('manifest.json');
  if (!manifestBytes) {
    for (const [key, val] of entries.entries()) {
      if (key.endsWith('/manifest.json') && !key.startsWith('__MACOSX/')) {
        manifestBytes = val;
        break;
      }
    }
  }
  if (!manifestBytes) {
    throw new Error('This ZIP file does not contain a Lectura manifest.json.');
  }

  const parsed = JSON.parse(decoder.decode(manifestBytes)) as BundleManifest;
  if (parsed?.format !== 'lectura-bundle' || !parsed?.lecture || !Array.isArray(parsed.lecture.sentences)) {
    throw new Error('Unrecognized Lectura bundle format.');
  }

  // Locate audio or video entry inside the archive
  let audioBytes: Uint8Array | null = null;
  let audioEntryName = '';
  for (const [key, val] of entries.entries()) {
    if (key.startsWith('__MACOSX/')) continue;
    const base = key.split('/').pop() || key;
    if (
      /^(audio|video)\.[a-z0-9]{2,5}$/i.test(base) ||
      /\.(mp3|m4a|wav|ogg|webm|mp4|m4v|mov|ogv)$/i.test(base)
    ) {
      audioBytes = val;
      audioEntryName = base;
      break;
    }
  }

  let audioFile: File | null = null;
  if (audioBytes && audioBytes.byteLength > 0) {
    const audioBuf = new ArrayBuffer(audioBytes.byteLength);
    new Uint8Array(audioBuf).set(audioBytes);
    audioFile = new File(
      [audioBuf],
      parsed.lecture.audioFileName || audioEntryName || 'lecture.mp3',
      { type: parsed.lecture.audioMimeType || 'audio/mpeg' }
    );
  }

  return { manifest: parsed, audioFile };
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function canUseNativeFileShare(file: File): boolean {
  try {
    return (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    );
  } catch {
    return false;
  }
}

export async function shareOrDownloadFile(
  file: File,
  title: string,
  text: string
): Promise<'shared' | 'downloaded'> {
  if (canUseNativeFileShare(file)) {
    try {
      await navigator.share({ title, text, files: [file] });
      return 'shared';
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      // Fall through to standard download if share sheet fails
    }
  }
  triggerFileDownload(file, file.name);
  return 'downloaded';
}
