import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Type } from '@google/genai';
import { buildTutorSystemPrompt, buildTranscriptionPrompt } from './lib/prompts.js';
import { safeFetch, readBoundedText, parsePodcastRss } from './lib/podcast.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';

const CHAT_MODELS = [
  process.env.GEMINI_CHAT_MODEL || 'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-flash-latest',
];
const TRANSCRIBE_MODELS = [
  process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
];
const CHAT_MODEL = CHAT_MODELS[0];
const TRANSCRIBE_MODEL = TRANSCRIBE_MODELS[0];
const TTS_MODELS = [
  process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts',
  'gemini-3.8-flash-lite-tts',
];
const LIVE_MODELS = [
  process.env.GEMINI_LIVE_MODEL || 'gemini-4-live',
  'gemini-2.5-flash-native-audio-latest',
];

const serverAi = GEMINI_API_KEY ? new GoogleGenAI({ apiKey: GEMINI_API_KEY }) : null;

function getRequestAi(req) {
  if (serverAi) return serverAi;
  const headerKey = String(req.headers['x-gemini-api-key'] || '').trim();
  if (!headerKey || headerKey.length < 10 || headerKey.length > 256) return null;
  return new GoogleGenAI({ apiKey: headerKey });
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '4mb' }));

// Simple per-IP sliding window rate limiter for AI endpoints
const rateBuckets = new Map();
function rateLimit(maxPerMinute) {
  return (req, res, next) => {
    const ip = req.headers['x-forwarded-for']?.toString().split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
    const key = `${req.path}:${ip}`;
    const now = Date.now();
    const bucket = (rateBuckets.get(key) || []).filter((ts) => now - ts < 60_000);
    if (bucket.length >= maxPerMinute) {
      return res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
    }
    bucket.push(now);
    rateBuckets.set(key, bucket);
    next();
  };
}

// Periodically prune stale rate-limit buckets
setInterval(() => {
  const now = Date.now();
  for (const [k, list] of rateBuckets.entries()) {
    const active = list.filter((ts) => now - ts < 60_000);
    if (active.length === 0) rateBuckets.delete(k);
    else rateBuckets.set(k, active);
  }
}, 120_000).unref();

const uploadAudio = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 },
});

const uploadQuestionAudio = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

function pcm16ToWavBuffer(pcmBuffer, sampleRate = 24000, numChannels = 1, bitsPerSample = 16) {
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, pcmBuffer]);
}

function normalizeSentences(rawSentences, fallbackDuration = 0) {
  if (!Array.isArray(rawSentences)) return [];
  const cleaned = [];
  let prevEnd = 0;
  for (const item of rawSentences) {
    const text = String(item?.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    let start = Number(item?.start);
    let end = Number(item?.end);
    if (!Number.isFinite(start) || start < 0) start = prevEnd;
    if (start < prevEnd && prevEnd - start > 0.5) start = prevEnd;
    if (!Number.isFinite(end) || end <= start) end = start + Math.max(2.0, Math.min(10, text.split(/\s+/).length * 0.38));
    cleaned.push({
      index: cleaned.length,
      start: Number(start.toFixed(2)),
      end: Number(end.toFixed(2)),
      text,
    });
    prevEnd = end;
  }
  if (fallbackDuration > 0 && cleaned.length > 0 && cleaned[cleaned.length - 1].end > fallbackDuration + 2) {
    const scale = fallbackDuration / cleaned[cleaned.length - 1].end;
    for (const s of cleaned) {
      s.start = Number((s.start * scale).toFixed(2));
      s.end = Number((s.end * scale).toFixed(2));
    }
  }
  return cleaned;
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    serverAiConfigured: Boolean(serverAi),
    liveModel: LIVE_MODELS[0],
    chatModel: CHAT_MODEL,
  });
});

async function generateWithFallback(client, models, payload) {
  let lastErr = null;
  for (const model of models) {
    try {
      const response = await client.models.generateContent({ model, ...payload });
      return { response, model };
    } catch (err) {
      lastErr = err;
      console.warn(`[Gemini] model ${model} failed:`, err?.message || err);
    }
  }
  throw lastErr || new Error('All Gemini models failed.');
}

function extractGroundingSources(groundingMetadata) {
  const chunks = groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set();
  const sources = [];
  for (const chunk of chunks) {
    const uri = String(chunk?.web?.uri || '').trim();
    if (!uri || (!uri.startsWith('https://') && !uri.startsWith('http://')) || seen.has(uri)) {
      continue;
    }
    seen.add(uri);
    const title = String(chunk?.web?.title || '').trim() || new URL(uri).hostname;
    sources.push({ title: title.slice(0, 120), uri: uri.slice(0, 500) });
    if (sources.length >= 5) break;
  }
  return sources;
}

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_FRAME_BASE64_CHARS = 2_400_000; // ~1.8 MB decoded JPEG/WebP

function sanitizeFrameImage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const data = typeof raw.data === 'string' ? raw.data.trim() : '';
  const mimeType = typeof raw.mimeType === 'string' ? raw.mimeType.trim().toLowerCase() : 'image/jpeg';
  if (!data || data.length > MAX_FRAME_BASE64_CHARS || !ALLOWED_IMAGE_MIMES.has(mimeType)) {
    return null;
  }
  return { data, mimeType };
}

// Turn-based context-aware Q&A chat (with optional paused video frame vision)
app.post('/api/chat', rateLimit(40), async (req, res) => {
  try {
    const client = getRequestAi(req);
    if (!client) {
      return res.status(401).json({ error: 'Add your Gemini API key to activate the AI tutor.', needsApiKey: true });
    }
    const {
      lectureTitle,
      speaker,
      sentences,
      currentSentenceIndex,
      currentTimeSec,
      spoilerMode,
      tutorStyle,
      webSearchEnabled,
      isVideo,
      frameImage,
      priorThreadsSummary,
      messages,
      userMessage,
    } = req.body || {};

    const cleanQuestion = String(userMessage || '').trim();
    if (!cleanQuestion) {
      return res.status(400).json({ error: 'Please provide a question.' });
    }

    const useWebSearch = Boolean(webSearchEnabled);
    const cleanFrame = sanitizeFrameImage(frameImage);

    const systemInstruction = buildTutorSystemPrompt({
      lectureTitle,
      speaker,
      sentences,
      currentSentenceIndex,
      currentTimeSec,
      spoilerMode,
      tutorStyle,
      webSearchEnabled: useWebSearch,
      priorThreadsSummary,
      isVoice: false,
      isVideo: Boolean(isVideo),
      hasVisualFrame: Boolean(cleanFrame),
    });

    const history = Array.isArray(messages) ? messages.slice(-20) : [];
    const contents = history
      .filter((m) => m && typeof m.text === 'string' && m.text.trim())
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.text.trim() }],
      }));

    const userParts = [];
    if (cleanFrame) {
      userParts.push({
        inlineData: {
          mimeType: cleanFrame.mimeType,
          data: cleanFrame.data,
        },
      });
    }
    userParts.push({ text: cleanQuestion });

    contents.push({
      role: 'user',
      parts: userParts,
    });

    const { response, model } = await generateWithFallback(client, CHAT_MODELS, {
      contents,
      config: {
        systemInstruction,
        temperature: 0.5,
        ...(useWebSearch ? { tools: [{ googleSearch: {} }] } : {}),
      },
    });

    const reply = (response.text || '').trim();
    if (!reply) {
      return res.status(502).json({ error: 'Received an empty response from the tutor model.' });
    }

    const sources = useWebSearch
      ? extractGroundingSources(response.candidates?.[0]?.groundingMetadata)
      : [];

    res.json({ reply, model, sources });
  } catch (err) {
    console.error('[POST /api/chat] error:', err?.message || err);
    res.status(500).json({ error: 'Unable to reach the AI tutor right now. Verify your API key and try again.' });
  }
});

// Natural Text-to-Speech via Gemini TTS (returns audio/wav)
app.post('/api/tts', rateLimit(30), async (req, res) => {
  try {
    const client = getRequestAi(req);
    if (!client) {
      return res.status(401).json({ error: 'Gemini API key required for neural voice.', needsApiKey: true });
    }
    const rawText = String(req.body?.text || '').trim();
    const voiceName = String(req.body?.voiceName || 'Kore').trim();
    if (!rawText) {
      return res.status(400).json({ error: 'Text is required for speech synthesis.' });
    }
    const spokenText = rawText
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[*_#`~>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 1800);

    let lastErr = null;
    for (const modelName of TTS_MODELS) {
      try {
        const response = await client.models.generateContent({
          model: modelName,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Speak the following tutoring reply warmly, clearly, and naturally:\n\n${spokenText}`,
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        });

        const parts = response?.candidates?.[0]?.content?.parts || [];
        const audioPart = parts.find((p) => p?.inlineData?.data);
        if (audioPart?.inlineData?.data) {
          const mimeType = audioPart.inlineData.mimeType || 'audio/L16;rate=24000';
          const rawBuf = Buffer.from(audioPart.inlineData.data, 'base64');
          if (mimeType.includes('wav')) {
            res.setHeader('Content-Type', 'audio/wav');
            return res.send(rawBuf);
          }
          const rateMatch = /rate=(\d+)/i.exec(mimeType);
          const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
          const wav = pcm16ToWavBuffer(rawBuf, sampleRate, 1, 16);
          res.setHeader('Content-Type', 'audio/wav');
          return res.send(wav);
        }
      } catch (err) {
        lastErr = err;
        console.warn(`[POST /api/tts] model ${modelName} failed:`, err?.message || err);
      }
    }

    console.error('[POST /api/tts] all models failed:', lastErr?.message || lastErr);
    res.status(502).json({ error: 'Voice synthesis unavailable; falling back to browser voice.' });
  } catch (err) {
    console.error('[POST /api/tts] error:', err?.message || err);
    res.status(500).json({ error: 'Speech synthesis failed.' });
  }
});

// Auto-transcribe an uploaded MP3 / audio lecture into timestamped sentences
app.post('/api/transcribe', rateLimit(10), uploadAudio.single('audio'), async (req, res) => {
  let uploadedFileRef = null;
  let client = null;
  try {
    client = getRequestAi(req);
    if (!client) {
      return res.status(401).json({ error: 'Add your Gemini API key to auto-transcribe MP3 files.', needsApiKey: true });
    }
    if (!req.file || !req.file.buffer?.length) {
      return res.status(400).json({ error: 'Please attach an MP3 or audio file.' });
    }

    const mimeType =
      req.file.mimetype && req.file.mimetype !== 'application/octet-stream'
        ? req.file.mimetype
        : 'audio/mpeg';
    const durationHint = Number(req.body?.durationSec || 0);

    let audioPart;
    if (req.file.size > 12 * 1024 * 1024) {
      const blob = new Blob([req.file.buffer], { type: mimeType });
      uploadedFileRef = await client.files.upload({
        file: blob,
        config: { mimeType, displayName: req.file.originalname || 'lecture.mp3' },
      });
      audioPart = {
        fileData: {
          fileUri: uploadedFileRef.uri,
          mimeType: uploadedFileRef.mimeType || mimeType,
        },
      };
    } else {
      audioPart = {
        inlineData: {
          mimeType,
          data: req.file.buffer.toString('base64'),
        },
      };
    }

    const { response } = await generateWithFallback(client, TRANSCRIBE_MODELS, {
      contents: [
        {
          role: 'user',
          parts: [
            audioPart,
            {
              text:
                buildTranscriptionPrompt() +
                (durationHint > 0
                  ? `\nNote: The audio file duration is approximately ${durationHint.toFixed(1)} seconds.`
                  : ''),
            },
          ],
        },
      ],
      config: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            speaker: { type: Type.STRING },
            description: { type: Type.STRING },
            sentences: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  start: { type: Type.NUMBER },
                  end: { type: Type.NUMBER },
                  text: { type: Type.STRING },
                },
                required: ['start', 'end', 'text'],
              },
            },
          },
          required: ['title', 'sentences'],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{}');
    const sentences = normalizeSentences(parsed.sentences, durationHint);
    if (sentences.length === 0) {
      return res.status(422).json({ error: 'Could not detect spoken sentences in this audio file.' });
    }

    const estimatedDuration =
      durationHint > 0 ? durationHint : sentences[sentences.length - 1].end;

    res.json({
      title: String(parsed.title || req.file.originalname.replace(/\.[^.]+$/, '') || 'Uploaded Lecture').slice(0, 200),
      speaker: String(parsed.speaker || '').slice(0, 120),
      description: String(parsed.description || '').slice(0, 1000),
      durationSec: Number(estimatedDuration.toFixed(2)),
      sentences,
    });
  } catch (err) {
    console.error('[POST /api/transcribe] error:', err?.message || err);
    res.status(500).json({ error: 'Auto-transcription failed. Verify your API key or attach an SRT/VTT transcript.' });
  } finally {
    if (uploadedFileRef?.name && client) {
      client.files.delete({ name: uploadedFileRef.name }).catch(() => {});
    }
  }
});

// Fast single-chunk transcription for parallel + resumable long audio/video processing
app.post('/api/transcribe-chunk', rateLimit(120), uploadAudio.single('audio'), async (req, res) => {
  let uploadedFileRef = null;
  let client = null;
  try {
    client = getRequestAi(req);
    if (!client) {
      return res.status(401).json({ error: 'Add your Gemini API key to auto-transcribe recordings.', needsApiKey: true });
    }
    if (!req.file || !req.file.buffer?.length) {
      return res.status(400).json({ error: 'Missing audio segment.' });
    }

    const mimeType =
      req.file.mimetype && req.file.mimetype !== 'application/octet-stream'
        ? req.file.mimetype
        : 'audio/mpeg';
    const chunkStartSec = Math.max(0, Number(req.body?.chunkStartSec || 0));
    const chunkDurationSec = Math.max(1, Number(req.body?.chunkDurationSec || 120));
    const includeMetadata = String(req.body?.includeMetadata || '') === 'true';

    const fastChunkModels = [
      process.env.GEMINI_FAST_TRANSCRIBE_MODEL || 'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
    ];

    const chunkPrompt = `Transcribe this ${chunkDurationSec.toFixed(1)}-second audio segment verbatim into clean, complete sentences with accurate relative start and end timestamps in seconds (from 0.0 to ${chunkDurationSec.toFixed(1)}).
Rules:
- Break into natural sentences (3 to 12 seconds each).
- Preserve technical terms and punctuation accurately.
- Return ONLY JSON matching the schema.${
      includeMetadata
        ? '\n- Also provide a concise lecture "title", optional "speaker" (empty string if unknown), and 1-sentence "description".'
        : ''
    }`;

    const schemaProps = {
      sentences: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            start: { type: Type.NUMBER },
            end: { type: Type.NUMBER },
            text: { type: Type.STRING },
          },
          required: ['start', 'end', 'text'],
        },
      },
    };
    if (includeMetadata) {
      schemaProps.title = { type: Type.STRING };
      schemaProps.speaker = { type: Type.STRING };
      schemaProps.description = { type: Type.STRING };
    }

    let mediaPart;
    if (req.file.size > 12 * 1024 * 1024) {
      const blob = new Blob([req.file.buffer], { type: mimeType });
      uploadedFileRef = await client.files.upload({
        file: blob,
        config: { mimeType, displayName: req.file.originalname || 'segment' },
      });
      mediaPart = {
        fileData: {
          fileUri: uploadedFileRef.uri,
          mimeType: uploadedFileRef.mimeType || mimeType,
        },
      };
    } else {
      mediaPart = {
        inlineData: {
          mimeType,
          data: req.file.buffer.toString('base64'),
        },
      };
    }

    let parsed = null;
    let lastParseErr = null;
    for (const model of fastChunkModels) {
      try {
        const response = await client.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [mediaPart, { text: chunkPrompt }],
            },
          ],
          config: {
            temperature: 0.1,
            maxOutputTokens: 8192,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: schemaProps,
              required: ['sentences'],
            },
          },
        });
        parsed = JSON.parse(response.text || '{}');
        break;
      } catch (err) {
        lastParseErr = err;
        console.warn(`[POST /api/transcribe-chunk] model ${model} failed:`, err?.message || err);
      }
    }
    if (!parsed) {
      throw lastParseErr || new Error('All transcription models failed for this segment.');
    }

    const localSentences = normalizeSentences(parsed.sentences, chunkDurationSec);
    const offsetSentences = localSentences.map((s) => ({
      index: s.index,
      start: Number((chunkStartSec + s.start).toFixed(2)),
      end: Number((chunkStartSec + Math.min(chunkDurationSec, s.end)).toFixed(2)),
      text: s.text,
    }));

    res.json({
      sentences: offsetSentences,
      title: includeMetadata ? String(parsed.title || '').slice(0, 200) : undefined,
      speaker: includeMetadata ? String(parsed.speaker || '').slice(0, 120) : undefined,
      description: includeMetadata ? String(parsed.description || '').slice(0, 1000) : undefined,
    });
  } catch (err) {
    console.error('[POST /api/transcribe-chunk] error:', err?.message || err);
    res.status(500).json({ error: 'Chunk transcription failed. Retrying automatically...' });
  } finally {
    if (uploadedFileRef?.name && client) {
      client.files.delete({ name: uploadedFileRef.name }).catch(() => {});
    }
  }
});

// Fallback Speech-to-Text for short recorded user questions (works on any browser)
app.post('/api/transcribe-question', rateLimit(30), uploadQuestionAudio.single('audio'), async (req, res) => {
  try {
    const client = getRequestAi(req);
    if (!client) {
      return res.status(401).json({ error: 'Add your Gemini API key for voice transcription.', needsApiKey: true });
    }
    if (!req.file || !req.file.buffer?.length) {
      return res.status(400).json({ error: 'No audio recording received.' });
    }
    const mimeType = req.file.mimetype || 'audio/webm';
    const { response } = await generateWithFallback(client, TRANSCRIBE_MODELS, {
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType,
                data: req.file.buffer.toString('base64'),
              },
            },
            {
              text: 'Transcribe the user’s spoken question verbatim as plain text. Return only the transcript with no commentary.',
            },
          ],
        },
      ],
      config: { temperature: 0 },
    });

    const text = (response.text || '').trim();
    res.json({ text });
  } catch (err) {
    console.error('[POST /api/transcribe-question] error:', err?.message || err);
    res.status(500).json({ error: 'Could not transcribe voice question.' });
  }
});

// Podcast discovery via public iTunes Search API
app.get('/api/podcast/search', rateLimit(30), async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 140);
    if (!q) {
      return res.status(400).json({ error: 'Enter a podcast name or topic to search.' });
    }
    const url = `https://itunes.apple.com/search?media=podcast&entity=podcast&limit=12&term=${encodeURIComponent(q)}`;
    const { response } = await safeFetch(url, {
      headers: { Accept: 'application/json' },
      timeoutMs: 12000,
    });
    if (!response.ok) {
      return res.status(502).json({ error: 'Podcast directory search is temporarily unavailable.' });
    }
    const raw = await readBoundedText(response, 1024 * 1024);
    const data = JSON.parse(raw);
    const results = (Array.isArray(data.results) ? data.results : [])
      .filter((item) => typeof item?.feedUrl === 'string' && item.feedUrl.startsWith('http'))
      .map((item) => ({
        title: String(item.collectionName || item.trackName || 'Untitled Podcast').slice(0, 200),
        author: String(item.artistName || '').slice(0, 120),
        feedUrl: String(item.feedUrl).slice(0, 1000),
        artworkUrl: String(item.artworkUrl600 || item.artworkUrl100 || '').slice(0, 1000),
        episodeCount: Number(item.trackCount) || 0,
        genre: String(item.primaryGenreName || '').slice(0, 60),
      }));
    res.json({ results });
  } catch (err) {
    console.error('[GET /api/podcast/search] error:', err?.message || err);
    res.status(500).json({ error: err?.message || 'Podcast search failed.' });
  }
});

// Fetch & parse a podcast RSS / Atom feed safely
app.get('/api/podcast/feed', rateLimit(30), async (req, res) => {
  try {
    const feedUrl = String(req.query.url || '').trim();
    if (!feedUrl) {
      return res.status(400).json({ error: 'Missing podcast RSS feed URL.' });
    }
    const { response, finalUrl } = await safeFetch(feedUrl, {
      headers: { Accept: 'application/rss+xml, application/xml, text/xml, application/atom+xml, */*' },
      timeoutMs: 18000,
    });
    if (!response.ok) {
      return res.status(502).json({ error: `Feed server responded with HTTP ${response.status}.` });
    }
    const xmlText = await readBoundedText(response, 8 * 1024 * 1024);
    if (!/<(rss|feed|channel)\b/i.test(xmlText)) {
      return res.status(400).json({ error: 'That URL does not appear to be a valid podcast RSS/Atom XML feed.' });
    }
    const parsed = parsePodcastRss(xmlText, finalUrl);
    if (parsed.episodes.length === 0) {
      return res.status(404).json({ error: 'No playable audio episodes were found in that feed.' });
    }
    res.json(parsed);
  } catch (err) {
    console.error('[GET /api/podcast/feed] error:', err?.message || err);
    const status = /Invalid URL|Only http|not allowed|restricted/i.test(err?.message || '') ? 400 : 502;
    res.status(status).json({ error: err?.message || 'Could not load podcast feed.' });
  }
});

// Fetch Podcasting 2.0 <podcast:transcript> file (SRT, VTT, JSON, TXT)
app.get('/api/podcast/transcript', rateLimit(30), async (req, res) => {
  try {
    const transcriptUrl = String(req.query.url || '').trim();
    if (!transcriptUrl) {
      return res.status(400).json({ error: 'Missing transcript URL.' });
    }
    const { response, finalUrl } = await safeFetch(transcriptUrl, {
      headers: { Accept: 'text/vtt, application/srt, application/json, text/plain, */*' },
      timeoutMs: 15000,
    });
    if (!response.ok) {
      return res.status(502).json({ error: `Transcript server responded with HTTP ${response.status}.` });
    }
    const text = await readBoundedText(response, 4 * 1024 * 1024);
    const contentType = response.headers.get('content-type') || 'text/plain';
    let fileName = 'transcript.txt';
    try {
      const base = path.basename(new URL(finalUrl).pathname);
      if (base && base.includes('.')) fileName = base;
    } catch {
      // ignore
    }
    if (contentType.includes('vtt') && !fileName.endsWith('.vtt')) fileName = 'transcript.vtt';
    else if ((contentType.includes('srt') || contentType.includes('subrip')) && !fileName.endsWith('.srt')) fileName = 'transcript.srt';
    else if (contentType.includes('json') && !fileName.endsWith('.json')) fileName = 'transcript.json';

    res.json({ text, contentType, fileName });
  } catch (err) {
    console.error('[GET /api/podcast/transcript] error:', err?.message || err);
    const status = /Invalid URL|Only http|not allowed|restricted/i.test(err?.message || '') ? 400 : 502;
    res.status(status).json({ error: err?.message || 'Could not fetch episode transcript.' });
  }
});

const MAX_AUDIO_CHUNK_BYTES = 8 * 1024 * 1024; // Keep well below Cloud Run 32 MiB HTTP/1.1 response limit
const MAX_SINGLE_AUDIO_BYTES = 24 * 1024 * 1024;

// Probe podcast audio length & Range support
app.head('/api/podcast/audio', rateLimit(120), async (req, res) => {
  try {
    const audioUrl = String(req.query.url || '').trim();
    if (!audioUrl) return res.status(400).end();
    let { response } = await safeFetch(audioUrl, { method: 'HEAD', timeoutMs: 15000 });
    if (response.status === 405 || response.status === 403 || !response.ok) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore
      }
      ({ response } = await safeFetch(audioUrl, {
        method: 'GET',
        headers: { Range: 'bytes=0-0' },
        timeoutMs: 15000,
      }));
      try {
        await response.body?.cancel();
      } catch {
        // ignore
      }
    }
    if (!response.ok && response.status !== 206) {
      return res.status(502).end();
    }
    let totalBytes = Number(response.headers.get('content-length') || 0);
    const contentRange = response.headers.get('content-range') || '';
    const m = contentRange.match(/\/(\d+)$/);
    if (m) totalBytes = Number(m[1]);
    const contentType = response.headers.get('content-type') || 'audio/mpeg';
    const acceptRanges = response.headers.get('accept-ranges') || (response.status === 206 ? 'bytes' : 'none');

    if (totalBytes > 0) res.setHeader('Content-Length', String(totalBytes));
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', acceptRanges);
    res.setHeader('X-Lectura-Audio-Bytes', String(totalBytes));
    res.status(200).end();
  } catch {
    res.status(502).end();
  }
});

// Range-chunked audio streaming proxy for podcast episodes
app.get('/api/podcast/audio', rateLimit(180), async (req, res) => {
  try {
    const audioUrl = String(req.query.url || '').trim();
    if (!audioUrl) {
      return res.status(400).json({ error: 'Missing audio URL.' });
    }

    const reqRange = String(req.headers.range || '').trim();
    let upstreamHeaders = {};
    if (reqRange) {
      const m = reqRange.match(/^bytes=(\d+)-(\d*)$/);
      if (!m) {
        return res.status(416).json({ error: 'Invalid Range header.' });
      }
      const start = Number(m[1]);
      const requestedEnd = m[2] ? Number(m[2]) : start + MAX_AUDIO_CHUNK_BYTES - 1;
      const clampedEnd = Math.min(requestedEnd, start + MAX_AUDIO_CHUNK_BYTES - 1);
      if (clampedEnd < start) {
        return res.status(416).json({ error: 'Invalid byte range.' });
      }
      upstreamHeaders = { Range: `bytes=${start}-${clampedEnd}` };
    }

    const { response } = await safeFetch(audioUrl, {
      method: 'GET',
      headers: upstreamHeaders,
      timeoutMs: 30000,
    });

    if (!response.ok && response.status !== 206) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore
      }
      return res.status(502).json({ error: `Podcast host returned HTTP ${response.status}.` });
    }

    const contentType = (response.headers.get('content-type') || 'audio/mpeg').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/xml')) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore
      }
      return res.status(502).json({ error: 'Podcast host returned a web page instead of an audio file.' });
    }

    const contentLength = Number(response.headers.get('content-length') || 0);
    if (response.status === 200 && contentLength > MAX_SINGLE_AUDIO_BYTES) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore
      }
      return res.status(413).json({
        error: 'Episode host does not support chunked downloads for files over 24 MB. Download the MP3 directly and upload it instead.',
      });
    }

    res.status(response.status === 206 ? 206 : 200);
    res.setHeader('Content-Type', response.headers.get('content-type') || 'audio/mpeg');
    if (contentLength > 0) res.setHeader('Content-Length', String(contentLength));
    const contentRange = response.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);
    const acceptRanges = response.headers.get('accept-ranges');
    if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
    res.setHeader('Cache-Control', 'no-store');

    if (!response.body) {
      return res.end();
    }

    const nodeStream = Readable.fromWeb(response.body);
    let streamed = 0;
    const hardLimit = response.status === 206 ? MAX_AUDIO_CHUNK_BYTES + 1024 * 1024 : MAX_SINGLE_AUDIO_BYTES;
    nodeStream.on('data', (chunk) => {
      streamed += chunk.length;
      if (streamed > hardLimit) {
        nodeStream.destroy(new Error('Audio chunk exceeded streaming safety limit.'));
      }
    });
    nodeStream.on('error', (err) => {
      console.error('[GET /api/podcast/audio] stream error:', err?.message || err);
      if (!res.headersSent) res.status(502).json({ error: 'Interrupted while downloading episode audio.' });
      else res.end();
    });
    res.on('close', () => {
      if (!nodeStream.destroyed) nodeStream.destroy();
    });
    nodeStream.pipe(res);
  } catch (err) {
    console.error('[GET /api/podcast/audio] error:', err?.message || err);
    const status = /Invalid URL|Only http|not allowed|restricted/i.test(err?.message || '') ? 400 : 502;
    if (!res.headersSent) {
      res.status(status).json({ error: err?.message || 'Could not stream episode audio.' });
    }
  }
});

// Static assets & SPA fallback
const distDir = path.join(__dirname, 'dist');
const publicDir = path.join(__dirname, 'public');
app.get('/sw.js', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  next();
});
app.get('/manifest.webmanifest', (_req, res, next) => {
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  next();
});
if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir, { maxAge: '1h' }));
}
if (fs.existsSync(distDir)) {
  app.use(
    express.static(distDir, {
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      },
    })
  );
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/ws/')) return next();
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const server = http.createServer(app);

// Gemini Live API secure WebSocket proxy (/ws/live)
const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });

server.on('upgrade', (request, socket, head) => {
  const pathname = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`).pathname;
  if (pathname === '/ws/live') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (clientWs) => {
  let upstreamWs = null;
  let closed = false;
  let activeModelIndex = 0;
  let lastStartPayload = null;
  let setupDone = false;

  const safeSendClient = (payload) => {
    if (!closed && clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify(payload));
    }
  };

  const closeUpstream = (code = 1000, reason = 'Session ended') => {
    const prev = upstreamWs;
    upstreamWs = null;
    setupDone = false;
    if (prev) {
      try {
        if (prev.readyState === WebSocket.OPEN || prev.readyState === WebSocket.CONNECTING) {
          prev.close(code, reason);
        }
      } catch {
        // ignore
      }
    }
  };

  const connectUpstream = (startContext, modelIdx = 0, allowResumption = true) => {
    closeUpstream(1000, 'Reconnecting');
    const sessionApiKey = GEMINI_API_KEY || String(startContext?.apiKey || '').trim();
    if (!sessionApiKey) {
      safeSendClient({
        type: 'error',
        needsApiKey: true,
        message: 'Add your Gemini API key to start a Live Voice conversation.',
      });
      return;
    }

    const modelName = LIVE_MODELS[modelIdx] || LIVE_MODELS[0];
    activeModelIndex = modelIdx;
    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(sessionApiKey)}`;

    const webSearchEnabled = Boolean(startContext?.webSearchEnabled);
    const initialFrame = sanitizeFrameImage(startContext?.frameImage);
    const rawHandle =
      allowResumption && typeof startContext?.resumptionHandle === 'string'
        ? startContext.resumptionHandle.trim()
        : '';
    const resumptionHandle = rawHandle.length > 0 && rawHandle.length < 2048 ? rawHandle : '';
    const conversationHistory =
      !resumptionHandle && Array.isArray(startContext?.messages) ? startContext.messages : [];

    const systemPrompt = buildTutorSystemPrompt({
      ...startContext,
      webSearchEnabled,
      conversationHistory,
      isVoice: true,
      isVideo: Boolean(startContext?.isVideo),
      hasVisualFrame: Boolean(initialFrame),
    });

    const voiceName = startContext?.voiceName || 'Aoede';

    const thisUpstream = new WebSocket(wsUrl);
    upstreamWs = thisUpstream;

    thisUpstream.on('open', () => {
      if (closed || upstreamWs !== thisUpstream) return;
      const setupMsg = {
        setup: {
          model: `models/${modelName}`,
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
          ...(webSearchEnabled ? { tools: [{ googleSearch: {} }] } : {}),
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          contextWindowCompression: {
            slidingWindow: {},
          },
          sessionResumption: resumptionHandle ? { handle: resumptionHandle } : {},
          systemInstruction: {
            parts: [{ text: systemPrompt }],
          },
        },
      };
      thisUpstream.send(JSON.stringify(setupMsg));
    });

    thisUpstream.on('message', (raw) => {
      if (closed || upstreamWs !== thisUpstream) return;
      let msg;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }

      if (msg.setupComplete) {
        setupDone = true;
        // Send the paused video frame on fresh sessions (and fallback sessions);
        // resumed sessions already retain prior visual state, though sending the frame
        // only when !resumptionHandle avoids unnecessary duplicate image tokens.
        if (!resumptionHandle && initialFrame && thisUpstream.readyState === WebSocket.OPEN) {
          thisUpstream.send(
            JSON.stringify({
              realtimeInput: {
                video: {
                  data: initialFrame.data,
                  mimeType: initialFrame.mimeType,
                },
              },
            })
          );
        }
        safeSendClient({
          type: 'ready',
          model: modelName,
          resumed: Boolean(resumptionHandle),
          webSearchEnabled,
          hasVisualFrame: Boolean(initialFrame),
        });
        return;
      }

      if (msg.sessionResumptionUpdate) {
        const { newHandle, resumable } = msg.sessionResumptionUpdate;
        if (resumable && typeof newHandle === 'string' && newHandle) {
          safeSendClient({
            type: 'sessionResumption',
            handle: newHandle,
          });
        }
      }

      if (msg.goAway) {
        console.warn(`[WS /ws/live] upstream goAway (${modelName}):`, msg.goAway);
        safeSendClient({ type: 'goAway', detail: msg.goAway });
        return;
      }

      const sc = msg.serverContent;
      if (!sc) return;

      if (sc.interrupted) {
        safeSendClient({ type: 'interrupted' });
      }

      if (sc.groundingMetadata) {
        const sources = extractGroundingSources(sc.groundingMetadata);
        if (sources.length > 0) {
          safeSendClient({ type: 'groundingSources', sources });
        }
      }

      if (sc.inputTranscription?.text) {
        safeSendClient({
          type: 'inputTranscript',
          text: sc.inputTranscription.text,
          finished: Boolean(sc.inputTranscription.finished),
        });
      }

      if (sc.outputTranscription?.text) {
        safeSendClient({
          type: 'outputTranscript',
          text: sc.outputTranscription.text,
          finished: Boolean(sc.outputTranscription.finished),
        });
      }

      const parts = sc.modelTurn?.parts || [];
      for (const part of parts) {
        if (part?.inlineData?.data) {
          safeSendClient({
            type: 'audio',
            data: part.inlineData.data,
            mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
          });
        }
      }

      if (sc.turnComplete) {
        safeSendClient({ type: 'turnComplete' });
      }
    });

    thisUpstream.on('error', (err) => {
      if (upstreamWs !== thisUpstream) return;
      console.error(`[WS /ws/live] upstream error (${modelName}):`, err?.message || err);
    });

    thisUpstream.on('close', (code, reasonBuf) => {
      if (closed || upstreamWs !== thisUpstream) return;
      const reason = reasonBuf?.toString('utf8') || '';
      console.warn(`[WS /ws/live] upstream closed (${modelName}, setupDone=${setupDone}, code=${code}): ${reason}`);

      // If resuming with an expired/rejected handle failed before setup, transparently start
      // a fresh session on the same model with conversationHistory injected into systemPrompt.
      if (!setupDone && resumptionHandle && lastStartPayload) {
        console.warn(`[WS /ws/live] resumption handle rejected (${code}), falling back to fresh session with history`);
        safeSendClient({ type: 'resumptionReset' });
        connectUpstream({ ...lastStartPayload, resumptionHandle: '' }, activeModelIndex, false);
        return;
      }

      // If initial setup failed on the primary model, transparently fall back once
      if (!setupDone && activeModelIndex + 1 < LIVE_MODELS.length && lastStartPayload) {
        console.warn(`[WS /ws/live] ${modelName} closed before setup (${code}: ${reason}), falling back to ${LIVE_MODELS[activeModelIndex + 1]}`);
        connectUpstream({ ...lastStartPayload, resumptionHandle: '' }, activeModelIndex + 1, false);
        return;
      }

      if (code !== 1000 && code !== 1005) {
        safeSendClient({
          type: 'closed',
          code,
          reason: reason || 'Live voice connection closed.',
        });
      } else {
        safeSendClient({ type: 'closed', code: 1000, reason: 'Session ended' });
      }
    });
  };

  clientWs.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString('utf8'));
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      safeSendClient({ type: 'pong', ts: msg.ts || Date.now() });
      return;
    }

    if (msg.type === 'start') {
      lastStartPayload = msg.context || {};
      connectUpstream(lastStartPayload, 0, true);
      return;
    }

    if (msg.type === 'end') {
      closeUpstream(1000, 'User ended live voice');
      return;
    }

    if (!upstreamWs || upstreamWs.readyState !== WebSocket.OPEN || !setupDone) {
      return;
    }

    if (msg.type === 'audio' && typeof msg.data === 'string') {
      upstreamWs.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              data: msg.data,
              mimeType: msg.mimeType || 'audio/pcm;rate=16000',
            },
          },
        })
      );
      return;
    }

    if (msg.type === 'videoFrame') {
      const cleanFrame = sanitizeFrameImage({ data: msg.data, mimeType: msg.mimeType });
      if (cleanFrame) {
        upstreamWs.send(
          JSON.stringify({
            realtimeInput: {
              video: {
                data: cleanFrame.data,
                mimeType: cleanFrame.mimeType,
              },
            },
          })
        );
      }
      return;
    }

    if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
      upstreamWs.send(
        JSON.stringify({
          realtimeInput: {
            text: msg.text.trim(),
          },
        })
      );
      return;
    }

    if (msg.type === 'audioStreamEnd') {
      upstreamWs.send(
        JSON.stringify({
          realtimeInput: {
            audioStreamEnd: true,
          },
        })
      );
    }
  });

  clientWs.on('close', () => {
    closed = true;
    closeUpstream(1000, 'Client disconnected');
  });

  clientWs.on('error', () => {
    closed = true;
    closeUpstream(1000, 'Client error');
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Lectura server listening on http://localhost:${PORT}`);
});
