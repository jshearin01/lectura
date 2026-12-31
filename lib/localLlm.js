import net from 'node:net';
import { buildTutorSystemPrompt } from './prompts.js';

export const DEFAULT_LOCAL_LLM_BASE_URL = 'http://localhost:11434/v1';

export const CONTEXT_BUDGET_CHARS = {
  compact: 10000,
  balanced: 24000,
  large: 64000,
  full: 0,
};

function isLoopbackIpv4(ip) {
  const parts = ip.split('.').map(Number);
  return (
    parts.length === 4 &&
    parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) &&
    parts[0] === 127
  );
}

function isPrivateLanIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isLoopbackHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') return true;
  if (net.isIP(host) === 4) return isLoopbackIpv4(host);
  if (host.startsWith('::ffff:')) {
    const mapped = host.slice(7);
    if (net.isIP(mapped) === 4) return isLoopbackIpv4(mapped);
  }
  return false;
}

function isAllowedLanHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  if (host === 'host.docker.internal' || host.endsWith('.local')) return true;
  if (net.isIP(host) === 4) return isPrivateLanIpv4(host);
  if (host.startsWith('fc') || host.startsWith('fd')) return true;
  return false;
}

export function normalizeLocalEndpoints(rawUrl, options = {}) {
  const { allowLan = false, allowedExplicitBaseUrl = '' } = options;
  const trimmed = String(rawUrl || '').trim() || DEFAULT_LOCAL_LLM_BASE_URL;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid local LLM server URL. Example: http://localhost:11434/v1');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Local LLM URL must start with http:// or https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }

  let matchesExplicit = false;
  if (allowedExplicitBaseUrl) {
    try {
      const explicitParsed = new URL(allowedExplicitBaseUrl);
      matchesExplicit = explicitParsed.origin === parsed.origin;
    } catch {
      matchesExplicit = false;
    }
  }

  const hostOk =
    matchesExplicit ||
    isLoopbackHost(parsed.hostname) ||
    (allowLan && isAllowedLanHost(parsed.hostname));

  if (!hostOk) {
    throw new Error(
      'Local server proxy only connects to localhost (127.0.0.1 / ::1). Set LOCAL_LLM_ALLOW_LAN=true locally to allow private LAN hosts.'
    );
  }

  let cleanPath = parsed.pathname.replace(/\/+$/, '');
  cleanPath = cleanPath
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/audio\/transcriptions$/i, '')
    .replace(/\/models$/i, '')
    .replace(/\/api\/tags$/i, '')
    .replace(/\/+$/, '');

  const normalizedBase = `${parsed.origin}${cleanPath}`;
  const hasApiVersionSuffix = /\/(v1|v1beta|openai|api\/v1|api\/openai\/v1)$/i.test(cleanPath);
  const apiBase = hasApiVersionSuffix ? normalizedBase : `${normalizedBase}/v1`;

  return {
    origin: parsed.origin,
    normalizedBase,
    apiBase,
    chatCompletionsUrl: `${apiBase}/chat/completions`,
    modelsUrl: `${apiBase}/models`,
    transcriptionsUrl: `${apiBase}/audio/transcriptions`,
    ollamaTagsUrl: `${parsed.origin}/api/tags`,
  };
}

function buildAuthHeaders(apiKey, extra = {}) {
  const headers = { ...extra };
  const cleanKey = String(apiKey || '').trim();
  if (cleanKey) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  return headers;
}

export async function listLocalModels({
  baseUrl,
  apiKey = '',
  allowLan = false,
  allowedExplicitBaseUrl = '',
  timeoutMs = 6000,
}) {
  const endpoints = normalizeLocalEndpoints(baseUrl, { allowLan, allowedExplicitBaseUrl });
  const headers = buildAuthHeaders(apiKey, { Accept: 'application/json' });

  const extractModelIds = (payload) => {
    const ids = [];
    if (Array.isArray(payload?.data)) {
      for (const item of payload.data) {
        const id = String(item?.id || item?.name || '').trim();
        if (id) ids.push(id);
      }
    }
    if (Array.isArray(payload?.models)) {
      for (const item of payload.models) {
        const id = String(item?.name || item?.model || item?.id || '').trim();
        if (id) ids.push(id);
      }
    }
    return [...new Set(ids)];
  };

  let lastErr = null;

  // 1. Try standard OpenAI-compatible /v1/models (Ollama, LM Studio, llama.cpp, vLLM, Jan)
  try {
    const resp = await fetch(endpoints.modelsUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (resp.ok) {
      const data = await resp.json();
      const models = extractModelIds(data);
      const serverHeader = String(resp.headers.get('server') || '').toLowerCase();
      let detectedBackend = 'OpenAI-compatible server';
      if (endpoints.origin.includes(':11434') || serverHeader.includes('ollama')) {
        detectedBackend = 'Ollama';
      } else if (endpoints.origin.includes(':1234')) {
        detectedBackend = 'LM Studio';
      } else if (serverHeader.includes('llama')) {
        detectedBackend = 'llama.cpp';
      }
      if (models.length > 0) {
        return {
          ok: true,
          models,
          detectedBackend,
          normalizedBase: endpoints.apiBase,
        };
      }
      // If /v1/models returned empty array, still try Ollama /api/tags before giving up
      if (endpoints.origin.includes(':11434')) {
        try {
          const tagsResp = await fetch(endpoints.ollamaTagsUrl, {
            method: 'GET',
            headers,
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (tagsResp.ok) {
            const tagsData = await tagsResp.json();
            return {
              ok: true,
              models: extractModelIds(tagsData),
              detectedBackend: 'Ollama',
              normalizedBase: endpoints.apiBase,
            };
          }
        } catch {
          // ignore
        }
      }
      return {
        ok: true,
        models: [],
        detectedBackend,
        normalizedBase: endpoints.apiBase,
      };
    }
    lastErr = new Error(`Local server responded with HTTP ${resp.status}.`);
  } catch (err) {
    lastErr = err;
  }

  // 2. Fallback: native Ollama /api/tags
  try {
    const resp = await fetch(endpoints.ollamaTagsUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (resp.ok) {
      const data = await resp.json();
      return {
        ok: true,
        models: extractModelIds(data),
        detectedBackend: 'Ollama',
        normalizedBase: endpoints.apiBase,
      };
    }
  } catch {
    // ignore fallback error
  }

  const msg = lastErr instanceof Error ? lastErr.message : 'Unable to connect to local LLM server.';
  throw new Error(
    `Could not connect to ${endpoints.origin}. Make sure Ollama, LM Studio, or llama.cpp is running locally (${msg}).`
  );
}

export function buildLocalChatMessages(body, { includeImage = true } = {}) {
  const {
    lectureTitle,
    speaker,
    sentences,
    currentSentenceIndex,
    currentTimeSec,
    spoilerMode,
    tutorStyle,
    isVideo,
    frameImage,
    priorThreadsSummary,
    messages,
    userMessage,
    contextBudget,
  } = body || {};

  const budgetKey =
    typeof contextBudget === 'string' && contextBudget in CONTEXT_BUDGET_CHARS
      ? contextBudget
      : 'balanced';
  const maxTranscriptChars = CONTEXT_BUDGET_CHARS[budgetKey];

  const hasValidFrame = Boolean(
    includeImage &&
      frameImage &&
      typeof frameImage.data === 'string' &&
      frameImage.data.trim() &&
      typeof frameImage.mimeType === 'string'
  );

  const systemInstruction = buildTutorSystemPrompt({
    lectureTitle,
    speaker,
    sentences,
    currentSentenceIndex,
    currentTimeSec,
    spoilerMode,
    tutorStyle,
    webSearchEnabled: false,
    priorThreadsSummary,
    isVoice: false,
    isVideo: Boolean(isVideo),
    hasVisualFrame: hasValidFrame,
    textOnly: true,
    omitUpcomingWhenNoSpoilers: true,
    maxTranscriptChars,
    agUiMode: 'fenced',
  });

  const cleanQuestion = String(userMessage || '').trim();
  const history = Array.isArray(messages) ? messages.slice(-16) : [];

  const chatMessages = [{ role: 'system', content: systemInstruction }];
  for (const m of history) {
    if (!m || typeof m.text !== 'string' || !m.text.trim()) continue;
    chatMessages.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.text.trim(),
    });
  }

  if (hasValidFrame) {
    chatMessages.push({
      role: 'user',
      content: [
        { type: 'text', text: cleanQuestion },
        {
          type: 'image_url',
          image_url: {
            url: `data:${frameImage.mimeType};base64,${frameImage.data}`,
          },
        },
      ],
    });
  } else {
    chatMessages.push({
      role: 'user',
      content: cleanQuestion,
    });
  }

  return {
    messages: chatMessages,
    hasImage: hasValidFrame,
  };
}

export function isLikelyVisionRejection(status, errorText) {
  if (status < 400 || status >= 600) return false;
  const lower = String(errorText || '').toLowerCase();
  return (
    lower.includes('image') ||
    lower.includes('vision') ||
    lower.includes('multimodal') ||
    lower.includes('mmproj') ||
    lower.includes('expected a string') ||
    lower.includes('content must be a string') ||
    lower.includes('unsupported content type') ||
    lower.includes('cannot unmarshal array into go struct field')
  );
}

export async function requestLocalChatCompletion({
  baseUrl,
  apiKey = '',
  model,
  messages,
  stream = true,
  signal,
  allowLan = false,
  allowedExplicitBaseUrl = '',
}) {
  const cleanModel = String(model || '').trim();
  if (!cleanModel) {
    throw new Error('Select a local LLM model in AI Settings first.');
  }
  const endpoints = normalizeLocalEndpoints(baseUrl, { allowLan, allowedExplicitBaseUrl });
  const headers = buildAuthHeaders(apiKey, {
    'Content-Type': 'application/json',
    Accept: stream ? 'text/event-stream, application/json' : 'application/json',
  });

  try {
    return await fetch(endpoints.chatCompletionsUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: cleanModel,
        messages,
        temperature: 0.5,
        stream: Boolean(stream),
      }),
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) throw err;
    throw new Error(
      `Could not connect to your local LLM server at ${endpoints.origin}. Make sure Ollama, LM Studio, or llama.cpp is running locally.`
    );
  }
}

export function splitPlainTextIntoTimedSentences(text, chunkStartSec, chunkDurationSec) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const rawParts = cleaned.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [cleaned];
  const parts = rawParts.map((p) => p.trim()).filter(Boolean);
  const totalWords = Math.max(
    1,
    parts.reduce((acc, s) => acc + s.split(/\s+/).filter(Boolean).length, 0)
  );
  const safeDuration = Math.max(1, Number(chunkDurationSec) || 60);
  let cursor = Number(chunkStartSec) || 0;
  return parts.map((part, idx) => {
    const words = Math.max(1, part.split(/\s+/).filter(Boolean).length);
    const span = (words / totalWords) * safeDuration;
    const start = cursor;
    const end = idx === parts.length - 1 ? (Number(chunkStartSec) || 0) + safeDuration : cursor + span;
    cursor = end;
    return {
      index: idx,
      start: Number(start.toFixed(2)),
      end: Number(Math.max(start + 0.4, end).toFixed(2)),
      text: part,
    };
  });
}

export async function transcribeChunkWithLocalWhisper({
  baseUrl,
  apiKey = '',
  model = 'whisper-1',
  audioBuffer,
  fileName = 'segment.mp3',
  mimeType = 'audio/mpeg',
  chunkStartSec = 0,
  chunkDurationSec = 120,
  allowLan = false,
  allowedExplicitBaseUrl = '',
}) {
  const endpoints = normalizeLocalEndpoints(baseUrl, { allowLan, allowedExplicitBaseUrl });
  const form = new FormData();
  const blob = new Blob([audioBuffer], { type: mimeType });
  form.append('file', blob, fileName);
  form.append('model', String(model || 'whisper-1').trim() || 'whisper-1');
  form.append('response_format', 'verbose_json');

  const headers = buildAuthHeaders(apiKey);
  const resp = await fetch(endpoints.transcriptionsUrl, {
    method: 'POST',
    headers,
    body: form,
    signal: AbortSignal.timeout(180_000),
  });

  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    throw new Error(
      `Local Whisper server returned HTTP ${resp.status}${detail ? `: ${detail.slice(0, 180)}` : ''}`
    );
  }

  const contentType = String(resp.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('json')) {
    const plain = await resp.text();
    return splitPlainTextIntoTimedSentences(plain, chunkStartSec, chunkDurationSec);
  }

  const data = await resp.json();
  if (Array.isArray(data?.segments) && data.segments.length > 0) {
    const out = [];
    let prevEnd = chunkStartSec;
    for (const seg of data.segments) {
      const text = String(seg?.text || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const rawStart = Number(seg?.start);
      const rawEnd = Number(seg?.end);
      const start = Number.isFinite(rawStart) ? Math.max(prevEnd, chunkStartSec + Math.max(0, rawStart)) : prevEnd;
      const maxEnd = chunkStartSec + Math.max(1, chunkDurationSec);
      const end = Number.isFinite(rawEnd)
        ? Math.min(maxEnd, Math.max(start + 0.4, chunkStartSec + Math.max(0, rawEnd)))
        : Math.min(maxEnd, start + 3);
      out.push({
        index: out.length,
        start: Number(start.toFixed(2)),
        end: Number(end.toFixed(2)),
        text,
      });
      prevEnd = end;
    }
    if (out.length > 0) return out;
  }

  return splitPlainTextIntoTimedSentences(data?.text || '', chunkStartSec, chunkDurationSec);
}
