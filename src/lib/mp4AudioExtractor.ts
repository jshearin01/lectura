/**
 * Client-side audio extraction for MP4 / M4V / MOV / WebM videos so large
 * 1–2+ hour video lectures (hundreds of MB to GBs) can be transcribed in fast,
 * parallel ~2-minute audio chunks without uploading video frames or requiring ffmpeg.
 *
 * Strategy:
 * 1. Streaming ISO BMFF parser (File.slice()-based): reads only box headers & the `moov`
 *    atom, locates the audio track (`soun`), and reads ONLY the audio samples from `mdat`.
 *    Wraps AAC frames with 7-byte ADTS headers (or copies raw MP3 frames) into a compact
 *    standalone audio Blob with exact chunk byte/time boundaries.
 * 2. Web Audio fallback (for WebM / Opus / Vorbis / PCM): decodes via AudioContext,
 *    downsamples to 16 kHz mono 16-bit WAV chunks.
 */

import type { ChunkSpec } from './chunkedTranscriber';

export interface ExtractedAudioPlan {
  audioBlob: Blob;
  mimeType: string;
  extension: string;
  durationSec: number;
  chunks: ChunkSpec[];
  method: 'mp4-demux-aac' | 'mp4-demux-mp3' | 'webaudio-wav';
}

interface Mp4Box {
  type: string;
  offset: number;
  size: number;
  headerSize: number;
}

interface AacConfig {
  codec: 'aac';
  audioObjectType: number;
  samplingFrequencyIndex: number;
  channelConfiguration: number;
}

interface Mp3Config {
  codec: 'mp3';
}

type AudioCodecConfig = AacConfig | Mp3Config;

interface SampleEntry {
  offset: number;
  size: number;
  startSec: number;
  durationSec: number;
}

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] || 0,
    bytes[offset + 1] || 0,
    bytes[offset + 2] || 0,
    bytes[offset + 3] || 0
  );
}

function readUint64(view: DataView, offset: number): number {
  const hi = view.getUint32(offset, false);
  const lo = view.getUint32(offset + 4, false);
  return hi * 0x100000000 + lo;
}

function parseChildBoxes(bytes: Uint8Array, start: number, end: number): Mp4Box[] {
  const boxes: Mp4Box[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = start;
  while (pos + 8 <= end) {
    let size = view.getUint32(pos, false);
    const type = readFourCC(bytes, pos + 4);
    let headerSize = 8;
    if (size === 1) {
      if (pos + 16 > end) break;
      size = readUint64(view, pos + 8);
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end + 8) break;
    const clampedEnd = Math.min(end, pos + size);
    boxes.push({
      type,
      offset: pos,
      size: clampedEnd - pos,
      headerSize,
    });
    pos = clampedEnd;
  }
  return boxes;
}

function findBox(boxes: Mp4Box[], type: string): Mp4Box | undefined {
  return boxes.find((b) => b.type === type);
}

function readDescriptorLength(bytes: Uint8Array, pos: number, end: number): { length: number; nextPos: number } {
  let length = 0;
  let count = 0;
  while (pos < end && count < 4) {
    const b = bytes[pos++];
    length = (length << 7) | (b & 0x7f);
    count++;
    if ((b & 0x80) === 0) break;
  }
  return { length, nextPos: pos };
}

function parseEsds(bytes: Uint8Array, start: number, end: number): AudioCodecConfig | null {
  // FullBox: skip 4 bytes version/flags
  let pos = start + 4;
  if (pos >= end) return null;

  let objectTypeIndication = 0;
  let ascBytes: Uint8Array | null = null;

  const parseDescriptors = (from: number, to: number) => {
    let p = from;
    while (p + 2 <= to) {
      const tag = bytes[p++];
      const { length, nextPos } = readDescriptorLength(bytes, p, to);
      p = nextPos;
      const descEnd = Math.min(to, p + length);

      if (tag === 0x03) {
        // ES_DescrTag
        if (p + 3 > descEnd) break;
        const flags = bytes[p + 2];
        p += 3;
        if (flags & 0x80) p += 2; // streamDependenceFlag
        if (flags & 0x40) {
          // URL_Flag
          if (p < descEnd) p += 1 + bytes[p];
        }
        if (flags & 0x20) p += 2; // OCRstreamFlag
        parseDescriptors(p, descEnd);
      } else if (tag === 0x04) {
        // DecoderConfigDescrTag
        if (p + 13 > descEnd) break;
        objectTypeIndication = bytes[p];
        parseDescriptors(p + 13, descEnd);
      } else if (tag === 0x05) {
        // DecSpecificInfoTag (AudioSpecificConfig)
        if (p + 2 <= descEnd) {
          ascBytes = bytes.subarray(p, descEnd);
        }
      }
      p = descEnd;
    }
  };

  parseDescriptors(pos, end);

  if (objectTypeIndication === 0x69 || objectTypeIndication === 0x6b) {
    return { codec: 'mp3' };
  }

  if (
    ascBytes &&
    (ascBytes as Uint8Array).length >= 2 &&
    (objectTypeIndication === 0x40 ||
      objectTypeIndication === 0x66 ||
      objectTypeIndication === 0x67 ||
      objectTypeIndication === 0x68 ||
      objectTypeIndication === 0)
  ) {
    const b0 = (ascBytes as Uint8Array)[0];
    const b1 = (ascBytes as Uint8Array)[1];
    let audioObjectType = (b0 >> 3) & 0x1f;
    const samplingFrequencyIndex = ((b0 & 0x07) << 1) | ((b1 >> 7) & 0x01);
    const channelConfiguration = (b1 >> 3) & 0x0f;

    if (samplingFrequencyIndex > 12 || channelConfiguration === 0) {
      return null;
    }
    if (audioObjectType === 0) audioObjectType = 2; // fallback AAC-LC

    return {
      codec: 'aac',
      audioObjectType,
      samplingFrequencyIndex,
      channelConfiguration,
    };
  }

  return null;
}

function parseAudioCodecFromStsd(bytes: Uint8Array, stsd: Mp4Box): AudioCodecConfig | null {
  const payloadStart = stsd.offset + stsd.headerSize;
  const payloadEnd = stsd.offset + stsd.size;
  if (payloadStart + 8 > payloadEnd) return null;

  // FullBox version/flags (4) + entry_count (4)
  const entries = parseChildBoxes(bytes, payloadStart + 8, payloadEnd);
  for (const entry of entries) {
    if (entry.type === '.mp3' || entry.type === 'mp3 ') {
      return { codec: 'mp3' };
    }
    if (entry.type === 'mp4a') {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const entryStart = entry.offset + entry.headerSize;
      const entryEnd = entry.offset + entry.size;
      if (entryStart + 28 > entryEnd) continue;

      // AudioSampleEntry version is at offset +8 inside payload (after 6 reserved + 2 data_ref_idx)
      const version = view.getUint16(entryStart + 8, false);
      let childStart = entryStart + 28;
      if (version === 1) childStart = entryStart + 28 + 16;
      else if (version === 2) childStart = entryStart + 28 + 36;

      if (childStart >= entryEnd) continue;
      const children = parseChildBoxes(bytes, childStart, entryEnd);

      const esds = findBox(children, 'esds');
      if (esds) {
        const cfg = parseEsds(bytes, esds.offset + esds.headerSize, esds.offset + esds.size);
        if (cfg) return cfg;
      }

      // QuickTime MOV often wraps `esds` inside a `wave` box
      const wave = findBox(children, 'wave');
      if (wave) {
        const waveChildren = parseChildBoxes(
          bytes,
          wave.offset + wave.headerSize,
          wave.offset + wave.size
        );
        const waveEsds = findBox(waveChildren, 'esds');
        if (waveEsds) {
          const cfg = parseEsds(
            bytes,
            waveEsds.offset + waveEsds.headerSize,
            waveEsds.offset + waveEsds.size
          );
          if (cfg) return cfg;
        }
      }
    }
  }
  return null;
}

function buildAdtsHeader(aac: AacConfig, frameLength: number): Uint8Array {
  const adtsLen = frameLength + 7;
  // ADTS profile is 2 bits (audioObjectType - 1). For HE-AAC (5 or 29), signal AAC-LC (1).
  const profile =
    aac.audioObjectType === 5 || aac.audioObjectType === 29
      ? 1
      : Math.max(0, Math.min(3, aac.audioObjectType - 1));
  const freqIdx = aac.samplingFrequencyIndex & 0x0f;
  const chanCfg = aac.channelConfiguration & 0x07;

  const header = new Uint8Array(7);
  header[0] = 0xff;
  header[1] = 0xf1; // MPEG-4, layer 0, no CRC
  header[2] = ((profile & 0x03) << 6) | (freqIdx << 2) | ((chanCfg >> 2) & 0x01);
  header[3] = ((chanCfg & 0x03) << 6) | ((adtsLen >> 11) & 0x03);
  header[4] = (adtsLen >> 3) & 0xff;
  header[5] = ((adtsLen & 0x07) << 5) | 0x1f;
  header[6] = 0xfc;
  return header;
}

/**
 * Locate the `moov` atom in a File/Blob by scanning only top-level box headers
 * via tiny File.slice() calls (reads ~kilobytes even on a 2 GB MP4).
 */
async function locateAndReadMoov(file: Blob): Promise<Uint8Array | null> {
  let offset = 0;
  const fileSize = file.size;
  let guard = 0;

  while (offset + 8 <= fileSize && guard < 128) {
    guard++;
    const headerSlice = await file.slice(offset, Math.min(fileSize, offset + 16)).arrayBuffer();
    if (headerSlice.byteLength < 8) break;
    const hBytes = new Uint8Array(headerSlice);
    const view = new DataView(headerSlice);

    let size = view.getUint32(0, false);
    const type = readFourCC(hBytes, 4);
    let headerSize = 8;

    if (size === 1) {
      if (headerSlice.byteLength < 16) break;
      size = readUint64(view, 8);
      headerSize = 16;
    } else if (size === 0) {
      size = fileSize - offset;
    }

    if (size < headerSize || offset + size > fileSize + 8) break;

    if (type === 'moov') {
      // Sanity cap: moov shouldn't exceed 64 MB
      if (size > 64 * 1024 * 1024) return null;
      const buf = await file.slice(offset, Math.min(fileSize, offset + size)).arrayBuffer();
      return new Uint8Array(buf);
    }

    offset += size;
  }

  return null;
}

function parseAudioTrackSamples(
  moovBytes: Uint8Array
): { codec: AudioCodecConfig; samples: SampleEntry[]; totalDurationSec: number } | null {
  const view = new DataView(moovBytes.buffer, moovBytes.byteOffset, moovBytes.byteLength);
  // Skip moov header (8 or 16 bytes)
  const moovSize = view.getUint32(0, false);
  const moovHeaderSize = moovSize === 1 ? 16 : 8;
  const topChildren = parseChildBoxes(moovBytes, moovHeaderSize, moovBytes.byteLength);

  for (const trak of topChildren) {
    if (trak.type !== 'trak') continue;
    const trakChildren = parseChildBoxes(
      moovBytes,
      trak.offset + trak.headerSize,
      trak.offset + trak.size
    );
    const mdia = findBox(trakChildren, 'mdia');
    if (!mdia) continue;

    const mdiaChildren = parseChildBoxes(
      moovBytes,
      mdia.offset + mdia.headerSize,
      mdia.offset + mdia.size
    );
    const hdlr = findBox(mdiaChildren, 'hdlr');
    if (!hdlr) continue;
    const hdlrStart = hdlr.offset + hdlr.headerSize;
    if (hdlrStart + 12 > hdlr.offset + hdlr.size) continue;
    const handlerType = readFourCC(moovBytes, hdlrStart + 8);
    if (handlerType !== 'soun') continue;

    // Found audio track! Read timescale from mdhd.
    const mdhd = findBox(mdiaChildren, 'mdhd');
    if (!mdhd) continue;
    const mdhdStart = mdhd.offset + mdhd.headerSize;
    const mdhdVersion = moovBytes[mdhdStart];
    const timescale =
      mdhdVersion === 1
        ? view.getUint32(mdhdStart + 20, false)
        : view.getUint32(mdhdStart + 12, false);
    if (!timescale) continue;

    const minf = findBox(mdiaChildren, 'minf');
    if (!minf) continue;
    const minfChildren = parseChildBoxes(
      moovBytes,
      minf.offset + minf.headerSize,
      minf.offset + minf.size
    );
    const stbl = findBox(minfChildren, 'stbl');
    if (!stbl) continue;
    const stblChildren = parseChildBoxes(
      moovBytes,
      stbl.offset + stbl.headerSize,
      stbl.offset + stbl.size
    );

    const stsd = findBox(stblChildren, 'stsd');
    const stts = findBox(stblChildren, 'stts');
    const stsc = findBox(stblChildren, 'stsc');
    const stsz = findBox(stblChildren, 'stsz');
    const stco = findBox(stblChildren, 'stco');
    const co64 = findBox(stblChildren, 'co64');
    if (!stsd || !stts || !stsc || !stsz || (!stco && !co64)) continue;

    const codec = parseAudioCodecFromStsd(moovBytes, stsd);
    if (!codec) continue;

    // Parse stsz (sample sizes)
    const stszStart = stsz.offset + stsz.headerSize;
    const uniformSize = view.getUint32(stszStart + 4, false);
    const sampleCount = view.getUint32(stszStart + 8, false);
    if (sampleCount === 0) continue;

    const sampleSizes = new Uint32Array(sampleCount);
    if (uniformSize > 0) {
      sampleSizes.fill(uniformSize);
    } else {
      let p = stszStart + 12;
      const limit = stsz.offset + stsz.size;
      for (let i = 0; i < sampleCount && p + 4 <= limit; i++, p += 4) {
        sampleSizes[i] = view.getUint32(p, false);
      }
    }

    // Parse stts (sample durations)
    const sttsStart = stts.offset + stts.headerSize;
    const sttsEntryCount = view.getUint32(sttsStart + 4, false);
    const sampleDurations = new Uint32Array(sampleCount);
    let sIdx = 0;
    let sttsPtr = sttsStart + 8;
    const sttsLimit = stts.offset + stts.size;
    for (let i = 0; i < sttsEntryCount && sttsPtr + 8 <= sttsLimit; i++, sttsPtr += 8) {
      const count = view.getUint32(sttsPtr, false);
      const delta = view.getUint32(sttsPtr + 4, false);
      for (let k = 0; k < count && sIdx < sampleCount; k++) {
        sampleDurations[sIdx++] = delta;
      }
    }

    // Parse stco / co64 (chunk file offsets)
    const chunkOffsets: number[] = [];
    if (stco) {
      const stcoStart = stco.offset + stco.headerSize;
      const chunkCount = view.getUint32(stcoStart + 4, false);
      let p = stcoStart + 8;
      const limit = stco.offset + stco.size;
      for (let i = 0; i < chunkCount && p + 4 <= limit; i++, p += 4) {
        chunkOffsets.push(view.getUint32(p, false));
      }
    } else if (co64) {
      const co64Start = co64.offset + co64.headerSize;
      const chunkCount = view.getUint32(co64Start + 4, false);
      let p = co64Start + 8;
      const limit = co64.offset + co64.size;
      for (let i = 0; i < chunkCount && p + 8 <= limit; i++, p += 8) {
        chunkOffsets.push(readUint64(view, p));
      }
    }
    if (chunkOffsets.length === 0) continue;

    // Parse stsc (sample-to-chunk mapping)
    const stscStart = stsc.offset + stsc.headerSize;
    const stscCount = view.getUint32(stscStart + 4, false);
    const stscEntries: Array<{ firstChunk: number; samplesPerChunk: number }> = [];
    let stscPtr = stscStart + 8;
    const stscLimit = stsc.offset + stsc.size;
    for (let i = 0; i < stscCount && stscPtr + 12 <= stscLimit; i++, stscPtr += 12) {
      stscEntries.push({
        firstChunk: view.getUint32(stscPtr, false), // 1-based
        samplesPerChunk: view.getUint32(stscPtr + 4, false),
      });
    }
    if (stscEntries.length === 0) continue;

    // Assemble per-sample file offsets & timestamps
    const samples: SampleEntry[] = [];
    let sampleCursor = 0;
    let timeTicks = 0;

    for (let chunkIdx = 0; chunkIdx < chunkOffsets.length && sampleCursor < sampleCount; chunkIdx++) {
      const chunkNum1 = chunkIdx + 1;
      // Find active stsc entry
      let spc = stscEntries[0].samplesPerChunk;
      for (let e = 0; e < stscEntries.length; e++) {
        if (stscEntries[e].firstChunk <= chunkNum1) {
          spc = stscEntries[e].samplesPerChunk;
        } else {
          break;
        }
      }

      let bytePos = chunkOffsets[chunkIdx];
      for (let j = 0; j < spc && sampleCursor < sampleCount; j++) {
        const size = sampleSizes[sampleCursor];
        const durTicks = sampleDurations[sampleCursor] || 1024;
        const startSec = timeTicks / timescale;
        const durSec = durTicks / timescale;
        if (size > 0) {
          samples.push({
            offset: bytePos,
            size,
            startSec,
            durationSec: durSec,
          });
        }
        bytePos += size;
        timeTicks += durTicks;
        sampleCursor++;
      }
    }

    if (samples.length > 0) {
      const totalDurationSec = timeTicks / timescale;
      return { codec, samples, totalDurationSec };
    }
  }

  return null;
}

/**
 * Demux the audio track out of an MP4/M4V/MOV file using streaming File.slice()
 * into a standalone ADTS AAC (or MP3) Blob with exact ~120s chunk boundaries.
 */
export async function extractMp4AudioDemux(
  file: Blob,
  onStage?: (label: string) => void
): Promise<ExtractedAudioPlan | null> {
  onStage?.('Scanning MP4 container for audio track...');
  const moovBytes = await locateAndReadMoov(file);
  if (!moovBytes) return null;

  const track = parseAudioTrackSamples(moovBytes);
  if (!track || track.samples.length === 0) return null;

  const { codec, samples, totalDurationSec } = track;
  const isAac = codec.codec === 'aac';

  // Group samples into contiguous (or closely-spaced) file read ranges to minimize File.slice calls
  interface ReadGroup {
    fileStart: number;
    fileEnd: number;
    items: SampleEntry[];
  }

  const MAX_GAP_BYTES = 16 * 1024;
  const MAX_GROUP_BYTES = 512 * 1024;
  const groups: ReadGroup[] = [];

  for (const s of samples) {
    const last = groups[groups.length - 1];
    if (
      last &&
      s.offset >= last.fileEnd &&
      s.offset - last.fileEnd <= MAX_GAP_BYTES &&
      s.offset + s.size - last.fileStart <= MAX_GROUP_BYTES
    ) {
      last.fileEnd = s.offset + s.size;
      last.items.push(s);
    } else {
      groups.push({
        fileStart: s.offset,
        fileEnd: s.offset + s.size,
        items: [s],
      });
    }
  }

  onStage?.('Extracting audio track from video...');

  // Partition into ~120s chunks (capped at <= 3.2 MB per chunk for fast Gemini uploads)
  const TARGET_CHUNK_SEC = 120;
  const MAX_CHUNK_BYTES = 3.2 * 1024 * 1024;

  const outputParts: Uint8Array[] = [];
  const chunks: ChunkSpec[] = [];

  let totalBytesWritten = 0;
  let curChunkByteStart = 0;
  let curChunkStartSec = samples[0].startSec;
  let curChunkEndSec = samples[0].startSec;
  let curChunkBytes = 0;

  // Read groups in small concurrent batches (8 at a time) for speed with low RAM
  const BATCH_SIZE = 8;
  for (let b = 0; b < groups.length; b += BATCH_SIZE) {
    const batch = groups.slice(b, b + BATCH_SIZE);
    const buffers = await Promise.all(
      batch.map((g) => file.slice(g.fileStart, Math.min(file.size, g.fileEnd)).arrayBuffer())
    );

    for (let gi = 0; gi < batch.length; gi++) {
      const group = batch[gi];
      const raw = new Uint8Array(buffers[gi]);

      // Calculate exact output size for this group
      let outLen = 0;
      for (const item of group.items) {
        const rel = item.offset - group.fileStart;
        if (rel < 0 || rel + item.size > raw.byteLength) continue;
        outLen += isAac ? item.size + 7 : item.size;
      }
      if (outLen === 0) continue;

      const outBuf = new Uint8Array(outLen);
      let outPos = 0;

      for (const item of group.items) {
        const rel = item.offset - group.fileStart;
        if (rel < 0 || rel + item.size > raw.byteLength) continue;

        const frameBytes = isAac ? item.size + 7 : item.size;
        const itemEndSec = item.startSec + item.durationSec;

        // Close current chunk boundary before appending this sample if thresholds reached
        if (
          curChunkBytes > 0 &&
          (item.startSec - curChunkStartSec >= TARGET_CHUNK_SEC ||
            curChunkBytes + frameBytes > MAX_CHUNK_BYTES)
        ) {
          const byteEnd = totalBytesWritten + outPos;
          chunks.push({
            chunkIndex: chunks.length,
            byteStart: curChunkByteStart,
            byteEnd,
            startSec: Number(curChunkStartSec.toFixed(2)),
            durationSec: Number(Math.max(1, curChunkEndSec - curChunkStartSec).toFixed(2)),
          });
          curChunkByteStart = byteEnd;
          curChunkStartSec = item.startSec;
          curChunkBytes = 0;
        }

        if (isAac) {
          outBuf.set(buildAdtsHeader(codec, item.size), outPos);
          outPos += 7;
        }
        outBuf.set(raw.subarray(rel, rel + item.size), outPos);
        outPos += item.size;

        curChunkBytes += frameBytes;
        curChunkEndSec = itemEndSec;
      }

      if (outPos > 0) {
        outputParts.push(outPos === outBuf.byteLength ? outBuf : outBuf.subarray(0, outPos));
        totalBytesWritten += outPos;
      }
    }
  }

  if (totalBytesWritten === 0) return null;

  // Finalize last chunk
  if (totalBytesWritten > curChunkByteStart) {
    chunks.push({
      chunkIndex: chunks.length,
      byteStart: curChunkByteStart,
      byteEnd: totalBytesWritten,
      startSec: Number(curChunkStartSec.toFixed(2)),
      durationSec: Number(Math.max(1, curChunkEndSec - curChunkStartSec).toFixed(2)),
    });
  }

  const mimeType = isAac ? 'audio/aac' : 'audio/mpeg';
  const extension = isAac ? 'aac' : 'mp3';
  const audioBlob = new Blob(outputParts as BlobPart[], { type: mimeType });

  return {
    audioBlob,
    mimeType,
    extension,
    durationSec: Number(totalDurationSec.toFixed(2)),
    chunks,
    method: isAac ? 'mp4-demux-aac' : 'mp4-demux-mp3',
  };
}

function encodeMono16kWav(samples: Float32Array, sourceRate: number, startSample: number, endSample: number): Uint8Array {
  const targetRate = 16000;
  const ratio = sourceRate / targetRate;
  const srcLen = Math.max(0, endSample - startSample);
  const outSamples = Math.max(1, Math.floor(srcLen / ratio));
  const dataSize = outSamples * 2;

  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) bytes[off + i] = str.charCodeAt(i);
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM header size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let outOff = 44;
  for (let i = 0; i < outSamples; i++) {
    const pos = startSample + i * ratio;
    const idx = Math.min(endSample - 1, Math.floor(pos));
    const frac = pos - idx;
    const s0 = samples[idx] || 0;
    const s1 = samples[Math.min(endSample - 1, idx + 1)] || s0;
    const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    view.setInt16(outOff, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    outOff += 2;
  }

  return bytes;
}

/**
 * Fallback audio extraction via browser Web Audio API (handles WebM / Opus / Vorbis / PCM).
 * Produces compact 16 kHz mono WAV chunks (~2.8 MB per 90s segment) stored sequentially in one Blob
 * with exact per-chunk byte ranges so each slice is a standalone valid WAV file.
 */
export async function extractWebAudioWavChunks(
  file: Blob,
  onStage?: (label: string) => void
): Promise<ExtractedAudioPlan | null> {
  if (typeof window === 'undefined') return null;
  const AudioCtxCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtxCtor) return null;

  // Avoid exhausting browser RAM on huge non-MP4 files
  if (file.size > 250 * 1024 * 1024) {
    return null;
  }

  onStage?.('Decoding audio track in browser...');
  const ctx = new AudioCtxCtor();
  try {
    const arrBuf = await file.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrBuf);
    const totalDuration = audioBuf.duration;
    if (!Number.isFinite(totalDuration) || totalDuration <= 0) return null;

    // Mix down to mono Float32Array
    const len = audioBuf.length;
    const mono = new Float32Array(len);
    const numCh = audioBuf.numberOfChannels;
    if (numCh === 1) {
      mono.set(audioBuf.getChannelData(0));
    } else {
      const ch0 = audioBuf.getChannelData(0);
      const ch1 = audioBuf.getChannelData(1);
      for (let i = 0; i < len; i++) {
        mono[i] = (ch0[i] + ch1[i]) * 0.5;
      }
    }

    // 90s at 16kHz 16-bit mono = 2.88 MB per standalone WAV chunk
    const CHUNK_SEC = 90;
    const samplesPerChunk = Math.floor(audioBuf.sampleRate * CHUNK_SEC);
    const wavParts: Uint8Array[] = [];
    const chunks: ChunkSpec[] = [];
    let byteCursor = 0;

    for (let s = 0; s < len; s += samplesPerChunk) {
      const end = Math.min(len, s + samplesPerChunk);
      const wavBytes = encodeMono16kWav(mono, audioBuf.sampleRate, s, end);
      const startSec = s / audioBuf.sampleRate;
      const durSec = (end - s) / audioBuf.sampleRate;
      chunks.push({
        chunkIndex: chunks.length,
        byteStart: byteCursor,
        byteEnd: byteCursor + wavBytes.byteLength,
        startSec: Number(startSec.toFixed(2)),
        durationSec: Number(Math.max(1, durSec).toFixed(2)),
      });
      wavParts.push(wavBytes);
      byteCursor += wavBytes.byteLength;
    }

    return {
      audioBlob: new Blob(wavParts as BlobPart[], { type: 'audio/wav' }),
      mimeType: 'audio/wav',
      extension: 'wav',
      durationSec: Number(totalDuration.toFixed(2)),
      chunks,
      method: 'webaudio-wav',
    };
  } catch {
    return null;
  } finally {
    ctx.close().catch(() => {});
  }
}

/**
 * Extract a compact, chunked audio track from any video file (MP4, M4V, MOV, WebM).
 */
export async function extractVideoAudioForTranscription(
  file: File,
  onStage?: (label: string) => void
): Promise<ExtractedAudioPlan | null> {
  const lower = file.name.toLowerCase();
  const looksLikeMp4 =
    lower.endsWith('.mp4') ||
    lower.endsWith('.m4v') ||
    lower.endsWith('.mov') ||
    lower.endsWith('.m4a') ||
    file.type === 'video/mp4' ||
    file.type === 'video/quicktime';

  if (looksLikeMp4) {
    try {
      const demuxed = await extractMp4AudioDemux(file, onStage);
      if (demuxed && demuxed.chunks.length > 0) {
        return demuxed;
      }
    } catch {
      // fall through to Web Audio fallback
    }
  }

  return await extractWebAudioWavChunks(file, onStage);
}
