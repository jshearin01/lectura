import type { TranscriptSentence } from '../types';

export function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function parseTimestampToken(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function parseSrtOrVtt(content: string): TranscriptSentence[] {
  const normalized = content
    .replace(/^\uFEFF/, '')
    .replace(/^WEBVTT[^\n]*\n*/i, '')
    .replace(/\r\n/g, '\n');

  const blocks = normalized.split(/\n{2,}/);
  const result: TranscriptSentence[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;

    const timeLine = lines[timeIdx];
    const [startRaw, endRaw] = timeLine.split('-->').map((s) => s.trim().split(/\s+/)[0]);
    const text = lines
      .slice(timeIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!text) continue;
    const start = parseTimestampToken(startRaw);
    const end = Math.max(start + 0.5, parseTimestampToken(endRaw));

    result.push({
      index: result.length,
      start: Number(start.toFixed(2)),
      end: Number(end.toFixed(2)),
      text,
    });
  }

  return result;
}

function parseJsonTranscript(content: string, audioDurationSec: number): TranscriptSentence[] {
  const parsed = JSON.parse(content);
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.sentences)
      ? parsed.sentences
      : Array.isArray(parsed?.segments)
        ? parsed.segments
        : [];

  const result: TranscriptSentence[] = [];
  let prevEnd = 0;

  for (const item of list) {
    const text = String(item?.text || item?.content || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const rawStart = item?.start ?? item?.startTime ?? item?.start_time ?? prevEnd;
    const rawEnd = item?.end ?? item?.endTime ?? item?.end_time ?? rawStart + 4;
    const start = typeof rawStart === 'string' ? parseTimestampToken(rawStart) : Number(rawStart);
    const end = typeof rawEnd === 'string' ? parseTimestampToken(rawEnd) : Number(rawEnd);
    const safeStart = Number.isFinite(start) && start >= 0 ? start : prevEnd;
    const safeEnd = Number.isFinite(end) && end > safeStart ? end : safeStart + 3;
    result.push({
      index: result.length,
      start: Number(safeStart.toFixed(2)),
      end: Number(safeEnd.toFixed(2)),
      text,
    });
    prevEnd = safeEnd;
  }

  // If marked scaleToAudioDuration (e.g. converted from a Markdown lecture script), stretch cleanly to the actual MP3 length
  if (
    parsed &&
    !Array.isArray(parsed) &&
    parsed.scaleToAudioDuration === true &&
    audioDurationSec > 1 &&
    result.length > 0
  ) {
    const maxEnd = result[result.length - 1].end || 1;
    const factor = audioDurationSec / maxEnd;
    for (let i = 0; i < result.length; i++) {
      result[i].start = Number((result[i].start * factor).toFixed(2));
      result[i].end =
        i === result.length - 1
          ? Number(audioDurationSec.toFixed(2))
          : Number((result[i].end * factor).toFixed(2));
    }
  }

  return result;
}

export function cleanMarkdownForSpeech(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const kept: string[] = [];
  let skippingTakeaways = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (skippingTakeaways) skippingTakeaways = false;
      continue;
    }
    if (/^#{1,6}\s+/.test(trimmed)) {
      skippingTakeaways = false;
      continue;
    }
    if (/^\*\*key takeaways:?\*\*/i.test(trimmed) || /^key takeaways:?$/i.test(trimmed)) {
      skippingTakeaways = true;
      continue;
    }
    if (/^series:\s+/i.test(trimmed)) {
      continue;
    }
    if (skippingTakeaways && /^[-*•]\s+/.test(trimmed)) {
      continue;
    }
    if (/^[-*•]\s+/.test(trimmed)) {
      // Skip bullet notes under takeaway blocks
      continue;
    }

    skippingTakeaways = false;
    const cleaned = trimmed
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned) kept.push(cleaned);
  }

  return kept.join('\n\n');
}

export function splitIntoSpokenSentences(text: string): string[] {
  const out: string[] = [];
  const paragraphs = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  // Protect common abbreviations and ellipsis so we never split mid-sentence
  const abbrevRe = /\b(?:Dr|Prof|Mr|Ms|Mrs|St|vs|etc|e\.g|i\.e|No|Fig|Sec|Eq|Vol|Inc|Corp|Jr|Sr)\.$/i;

  for (const para of paragraphs) {
    let start = 0;
    for (let i = 0; i < para.length; i++) {
      const ch = para[i];
      if (ch !== '.' && ch !== '?' && ch !== '!') continue;

      // Skip ellipsis "..."
      if (ch === '.' && (para[i - 1] === '.' || para[i + 1] === '.')) continue;

      // Skip decimal numbers (0.02, 1.3) or code/domain dot tokens (httpx.post, Node.js, X.509)
      const prev = para[i - 1] || '';
      const next = para[i + 1] || '';
      if (ch === '.' && /\S/.test(next) && !/["”’')\]\s]/.test(next)) continue;
      if (ch === '.' && /\d/.test(prev) && /\d/.test(next)) continue;

      // Consume any closing quote or parenthesis right after sentence-ending punctuation
      let endIdx = i + 1;
      while (endIdx < para.length && /["”’')\]]/.test(para[endIdx])) {
        endIdx++;
      }

      // Must be end of paragraph or followed by whitespace + start of new sentence
      const rest = para.slice(endIdx);
      if (rest.length > 0 && !/^\s+/.test(rest)) continue;

      const candidate = para.slice(start, endIdx).trim();
      if (ch === '.' && abbrevRe.test(candidate.replace(/["”’')\]]+$/, ''))) {
        continue;
      }

      // Avoid breaking inside short parenthetical lowercase fragments
      const afterWs = rest.trimStart();
      if (afterWs.length > 0 && /^[a-z]/.test(afterWs) && ch === '.') {
        continue;
      }

      if (candidate) {
        out.push(candidate);
        start = endIdx;
        while (start < para.length && /\s/.test(para[start])) start++;
        i = start - 1;
      }
    }

    const tail = para.slice(start).trim();
    if (tail) out.push(tail);
  }

  return out;
}

function parsePlainTextTranscript(content: string, totalDurationSec: number, isMarkdown = false): TranscriptSentence[] {
  const cleaned = (isMarkdown ? cleanMarkdownForSpeech(content) : content).replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];

  // Check if lines begin with explicit [MM:SS] or MM:SS timestamps
  const lines = cleaned.split('\n').map((l) => l.trim()).filter(Boolean);
  const tsLineRegex = /^\[?(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?)\]?\s*[-–:]?\s*(.+)$/;
  const matchedTimedLines = lines.map((line) => tsLineRegex.exec(line)).filter(Boolean) as RegExpExecArray[];

  if (matchedTimedLines.length >= Math.max(2, Math.floor(lines.length * 0.6))) {
    const out: TranscriptSentence[] = [];
    for (let i = 0; i < matchedTimedLines.length; i++) {
      const start = parseTimestampToken(matchedTimedLines[i][1]);
      const nextStart =
        i + 1 < matchedTimedLines.length
          ? parseTimestampToken(matchedTimedLines[i + 1][1])
          : totalDurationSec > start
            ? totalDurationSec
            : start + 5;
      const text = matchedTimedLines[i][2].trim();
      if (!text) continue;
      out.push({
        index: out.length,
        start: Number(start.toFixed(2)),
        end: Number(Math.max(start + 0.5, nextStart).toFixed(2)),
        text,
      });
    }
    return out;
  }

  // If already one clean sentence per line (e.g. converted .txt script), preserve lines or split paragraphs cleanly
  const chunks =
    lines.length >= 10 && lines.every((l) => l.length < 420)
      ? lines
      : splitIntoSpokenSentences(cleaned);

  const safeChunks = chunks.length > 0 ? chunks : [cleaned];
  // Weight timestamps by word count + natural inter-sentence pause
  const weights = safeChunks.map((c) => Math.max(2.5, c.split(/\s+/).length + 1.2));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const duration = totalDurationSec > 1 ? totalDurationSec : Math.max(10, totalWeight * 0.39);

  let cursor = 0;
  return safeChunks.map((text, index) => {
    const span = (weights[index] / totalWeight) * duration;
    const start = cursor;
    const end = index === safeChunks.length - 1 ? duration : cursor + span;
    cursor = end;
    return {
      index,
      start: Number(start.toFixed(2)),
      end: Number(end.toFixed(2)),
      text,
    };
  });
}

export function extractTranscriptMetadata(
  rawText: string,
  fileName: string
): { title?: string; speaker?: string; description?: string } {
  const trimmed = rawText.trim();
  if (!trimmed) return {};
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.json') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && !Array.isArray(parsed)) {
        return {
          title: typeof parsed.title === 'string' ? parsed.title : undefined,
          speaker: typeof parsed.speaker === 'string' ? parsed.speaker : undefined,
          description: typeof parsed.description === 'string' ? parsed.description : undefined,
        };
      }
    } catch {
      // ignore
    }
  }

  if (lower.endsWith('.md') || /^#\s+/.test(trimmed)) {
    const h1 = /^#\s+(.+)$/m.exec(trimmed);
    if (h1) return { title: h1[1].trim() };
  }

  return {};
}

export function parseTranscriptInput(
  rawText: string,
  fileName: string,
  audioDurationSec: number
): TranscriptSentence[] {
  const lower = fileName.toLowerCase();
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  if (lower.endsWith('.json') || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = parseJsonTranscript(trimmed, audioDurationSec);
      if (parsed.length > 0) return parsed;
    } catch {
      // fall through
    }
  }

  if (lower.endsWith('.srt') || lower.endsWith('.vtt') || trimmed.includes('-->')) {
    const parsed = parseSrtOrVtt(trimmed);
    if (parsed.length > 0) return parsed;
  }

  const looksMarkdown = lower.endsWith('.md') || /^#{1,3}\s+/m.test(trimmed);
  return parsePlainTextTranscript(trimmed, audioDurationSec, looksMarkdown);
}

export function findActiveSentenceIndex(
  sentences: TranscriptSentence[],
  currentTimeSec: number
): number {
  if (!sentences.length) return 0;
  if (currentTimeSec <= sentences[0].start) return 0;

  let lo = 0;
  let hi = sentences.length - 1;
  let best = 0;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sentences[mid].start <= currentTimeSec + 0.05) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return best;
}
