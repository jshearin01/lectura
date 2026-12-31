import type {
  AiSettings,
  LocalContextBudget,
  LocalLlmConfig,
  QaMessage,
  SpoilerMode,
  TranscriptSentence,
  TutorStyle,
} from '../types';
import { buildTutorSystemPrompt } from '../../lib/prompts.js';

export const AI_SETTINGS_STORAGE_KEY = 'lectura_ai_settings_v1';

export const DEFAULT_LOCAL_LLM_CONFIG: LocalLlmConfig = {
  baseUrl: 'http://localhost:11434/v1',
  model: '',
  apiKey: '',
  contextBudget: 'balanced',
  sttBaseUrl: '',
  sttModel: 'whisper-1',
};

export const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: 'gemini',
  local: { ...DEFAULT_LOCAL_LLM_CONFIG },
};

export const LOCAL_LLM_PRESETS = [
  {
    id: 'ollama',
    label: 'Ollama',
    baseUrl: 'http://localhost:11434/v1',
    hint: 'Default Ollama port (11434)',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    baseUrl: 'http://localhost:1234/v1',
    hint: 'Default LM Studio Local Server port (1234)',
  },
  {
    id: 'llamacpp',
    label: 'llama.cpp',
    baseUrl: 'http://localhost:8081/v1',
    hint: 'llama-server OpenAI endpoint (use 8081 if Lectura uses 8080)',
  },
] as const;

export const LOCAL_CONTEXT_BUDGET_CHARS: Record<LocalContextBudget, number> = {
  compact: 10000,
  balanced: 24000,
  large: 64000,
  full: 0,
};

export function hasSavedAiSettings(): boolean {
  try {
    return window.localStorage.getItem(AI_SETTINGS_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function isSavedOfflineMode(): boolean {
  try {
    const raw = window.localStorage.getItem(AI_SETTINGS_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<AiSettings>;
    return parsed.provider === 'local';
  } catch {
    return false;
  }
}

export function loadAiSettings(): AiSettings {
  try {
    const raw = window.localStorage.getItem(AI_SETTINGS_STORAGE_KEY);
    if (!raw) {
      return {
        provider: 'gemini',
        local: { ...DEFAULT_LOCAL_LLM_CONFIG },
      };
    }
    const parsed = JSON.parse(raw) as Partial<AiSettings>;
    const rawLocal = parsed.local || ({} as Partial<LocalLlmConfig>);
    const budget =
      rawLocal.contextBudget === 'compact' ||
      rawLocal.contextBudget === 'balanced' ||
      rawLocal.contextBudget === 'large' ||
      rawLocal.contextBudget === 'full'
        ? rawLocal.contextBudget
        : 'balanced';

    return {
      provider: parsed.provider === 'local' ? 'local' : 'gemini',
      local: {
        baseUrl:
          typeof rawLocal.baseUrl === 'string' && rawLocal.baseUrl.trim()
            ? rawLocal.baseUrl.trim()
            : DEFAULT_LOCAL_LLM_CONFIG.baseUrl,
        model: typeof rawLocal.model === 'string' ? rawLocal.model.trim() : '',
        apiKey: typeof rawLocal.apiKey === 'string' ? rawLocal.apiKey.trim() : '',
        contextBudget: budget,
        sttBaseUrl: typeof rawLocal.sttBaseUrl === 'string' ? rawLocal.sttBaseUrl.trim() : '',
        sttModel:
          typeof rawLocal.sttModel === 'string' && rawLocal.sttModel.trim()
            ? rawLocal.sttModel.trim()
            : 'whisper-1',
      },
    };
  } catch {
    return {
      provider: 'gemini',
      local: { ...DEFAULT_LOCAL_LLM_CONFIG },
    };
  }
}

export function saveAiSettings(settings: AiSettings): void {
  try {
    window.localStorage.setItem(AI_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function resolveLocalEndpoints(rawUrl: string): {
  origin: string;
  apiBase: string;
  chatCompletionsUrl: string;
  modelsUrl: string;
  ollamaTagsUrl: string;
  transcriptionsUrl: string;
} {
  const trimmed = String(rawUrl || '').trim() || DEFAULT_LOCAL_LLM_CONFIG.baseUrl;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid server URL. Example: http://localhost:11434/v1');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Local server URL must start with http:// or https://.');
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
    apiBase,
    chatCompletionsUrl: `${apiBase}/chat/completions`,
    modelsUrl: `${apiBase}/models`,
    ollamaTagsUrl: `${parsed.origin}/api/tags`,
    transcriptionsUrl: `${apiBase}/audio/transcriptions`,
  };
}

/**
 * Separate optional <think>...</think> reasoning output produced by local reasoning
 * models (DeepSeek-R1, QwQ, Qwen3) so the chat bubble displays a clean answer.
 */
export function parseThinkingOutput(raw: string): {
  visibleText: string;
  isThinking: boolean;
} {
  if (!raw) return { visibleText: '', isThinking: false };

  // Strip completed <think>...</think> blocks
  let cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, '');
  let isThinking = false;

  const openIdx = cleaned.search(/<think>/i);
  if (openIdx !== -1) {
    isThinking = true;
    cleaned = cleaned.slice(0, openIdx);
  }

  return {
    visibleText: cleaned.trimStart(),
    isThinking,
  };
}

export function finalizeLocalReplyText(raw: string): string {
  const { visibleText } = parseThinkingOutput(raw);
  const trimmed = visibleText.trim();
  if (trimmed) return trimmed;
  // Fallback if model placed its entire reply inside <think>
  return raw.replace(/<\/?think>/gi, '').trim();
}

function isLikelyVisionRejection(status: number, errorText: string): boolean {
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

function extractModelIds(payload: unknown): string[] {
  const obj = payload as {
    data?: Array<{ id?: string; name?: string }>;
    models?: Array<{ name?: string; model?: string; id?: string }>;
  };
  const ids: string[] = [];
  if (Array.isArray(obj?.data)) {
    for (const item of obj.data) {
      const id = String(item?.id || item?.name || '').trim();
      if (id) ids.push(id);
    }
  }
  if (Array.isArray(obj?.models)) {
    for (const item of obj.models) {
      const id = String(item?.name || item?.model || item?.id || '').trim();
      if (id) ids.push(id);
    }
  }
  return [...new Set(ids)];
}

export interface LocalModelDiscoveryResult {
  ok: boolean;
  models: string[];
  detectedBackend: string;
  transport: 'proxy' | 'direct';
  error?: string;
  corsHint?: string;
}

export async function testLocalLlmConnection(
  config: Pick<LocalLlmConfig, 'baseUrl' | 'apiKey'>,
  useLocalProxy: boolean
): Promise<LocalModelDiscoveryResult> {
  // 1. Try local Express proxy first when running Lectura locally (avoids browser CORS issues with Ollama)
  if (useLocalProxy) {
    try {
      const resp = await fetch('/api/local-llm/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: config.baseUrl,
          apiKey: config.apiKey,
        }),
      });
      const contentType = resp.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = (await resp.json()) as {
          ok?: boolean;
          models?: string[];
          detectedBackend?: string;
          error?: string;
        };
        if (resp.ok && data.ok) {
          return {
            ok: true,
            models: Array.isArray(data.models) ? data.models : [],
            detectedBackend: data.detectedBackend || 'Local LLM',
            transport: 'proxy',
          };
        }
        // If user entered a non-loopback LAN URL or local server returned an explicit error
        if (resp.status !== 403 && resp.status !== 404) {
          return {
            ok: false,
            models: [],
            detectedBackend: '',
            transport: 'proxy',
            error: data.error || `Local server error (HTTP ${resp.status}).`,
          };
        }
      }
    } catch {
      // Local server unreachable (e.g. offline PWA without node server running) -> fall through to direct browser fetch
    }
  }

  // 2. Direct browser fetch (works from offline PWA or Cloud Run origin when local LLM allows CORS)
  let endpoints: ReturnType<typeof resolveLocalEndpoints>;
  try {
    endpoints = resolveLocalEndpoints(config.baseUrl);
  } catch (err) {
    return {
      ok: false,
      models: [],
      detectedBackend: '',
      transport: 'direct',
      error: err instanceof Error ? err.message : 'Invalid local server URL.',
    };
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (config.apiKey.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }

  try {
    const resp = await fetch(endpoints.modelsUrl, { method: 'GET', headers });
    if (resp.ok) {
      const data = await resp.json();
      let models = extractModelIds(data);
      const detectedBackend = endpoints.origin.includes(':11434')
        ? 'Ollama'
        : endpoints.origin.includes(':1234')
          ? 'LM Studio'
          : 'OpenAI-compatible server';
      if (models.length === 0 && endpoints.origin.includes(':11434')) {
        try {
          const tagsResp = await fetch(endpoints.ollamaTagsUrl, { method: 'GET', headers });
          if (tagsResp.ok) {
            models = extractModelIds(await tagsResp.json());
          }
        } catch {
          // ignore
        }
      }
      return {
        ok: true,
        models,
        detectedBackend,
        transport: 'direct',
      };
    }
  } catch {
    // Fall through to Ollama /api/tags check before surfacing CORS hint
  }

  try {
    const tagsResp = await fetch(endpoints.ollamaTagsUrl, { method: 'GET', headers });
    if (tagsResp.ok) {
      const models = extractModelIds(await tagsResp.json());
      return {
        ok: true,
        models,
        detectedBackend: 'Ollama',
        transport: 'direct',
      };
    }
  } catch {
    // ignore
  }

  const isHttpsPage =
    typeof window !== 'undefined' && window.location.protocol === 'https:';
  return {
    ok: false,
    models: [],
    detectedBackend: '',
    transport: 'direct',
    error: `Could not reach ${endpoints.origin} from your browser.`,
    corsHint: isHttpsPage
      ? 'Make sure your local server is running and CORS is enabled (Ollama: OLLAMA_ORIGINS="*" ollama serve; LM Studio: enable CORS in Server Settings), or run Lectura locally with "npm start" for zero-CORS offline use.'
      : 'Make sure Ollama, LM Studio, or llama.cpp is running on that port. If using a cached PWA without Lectura’s local server running, enable CORS on your local LLM (Ollama: OLLAMA_ORIGINS="*" ollama serve).',
  };
}

export interface LocalChatRequestParams {
  config: LocalLlmConfig;
  useLocalProxy: boolean;
  lectureTitle: string;
  speaker: string;
  sentences: TranscriptSentence[];
  currentSentenceIndex: number;
  currentTimeSec: number;
  spoilerMode: SpoilerMode;
  tutorStyle: TutorStyle;
  isVideo: boolean;
  frameImage?: { data: string; mimeType: string } | null;
  priorThreadsSummary: string;
  messages: QaMessage[];
  userMessage: string;
  signal: AbortSignal;
  onToken: (visibleText: string, isThinking: boolean) => void;
}

export interface LocalChatResult {
  reply: string;
  model: string;
  visionFallbackUsed: boolean;
}

function buildDirectOpenAiMessages(params: LocalChatRequestParams, includeImage: boolean) {
  const maxTranscriptChars = LOCAL_CONTEXT_BUDGET_CHARS[params.config.contextBudget] ?? 24000;
  const hasVisualFrame = Boolean(includeImage && params.frameImage?.data);

  const systemInstruction = buildTutorSystemPrompt({
    lectureTitle: params.lectureTitle,
    speaker: params.speaker,
    sentences: params.sentences,
    currentSentenceIndex: params.currentSentenceIndex,
    currentTimeSec: params.currentTimeSec,
    spoilerMode: params.spoilerMode,
    tutorStyle: params.tutorStyle,
    webSearchEnabled: false,
    priorThreadsSummary: params.priorThreadsSummary,
    isVoice: false,
    isVideo: params.isVideo,
    hasVisualFrame,
    textOnly: true,
    omitUpcomingWhenNoSpoilers: true,
    maxTranscriptChars,
    agUiMode: 'fenced',
  });

  const out: Array<{
    role: 'system' | 'user' | 'assistant';
    content: string | Array<{ type: string; text?: string; image_url?: { url: string } }>;
  }> = [{ role: 'system', content: systemInstruction }];

  for (const m of params.messages.slice(-16)) {
    if (!m.text.trim()) continue;
    out.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.text.trim(),
    });
  }

  if (hasVisualFrame && params.frameImage) {
    out.push({
      role: 'user',
      content: [
        { type: 'text', text: params.userMessage.trim() },
        {
          type: 'image_url',
          image_url: {
            url: `data:${params.frameImage.mimeType};base64,${params.frameImage.data}`,
          },
        },
      ],
    });
  } else {
    out.push({
      role: 'user',
      content: params.userMessage.trim(),
    });
  }

  return out;
}

async function readSseChatStream(
  resp: Response,
  onToken: (visibleText: string, isThinking: boolean) => void
): Promise<{ rawText: string; visionFallbackUsed: boolean }> {
  const reader = resp.body?.getReader();
  if (!reader) {
    throw new Error('Streaming response body unavailable.');
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let rawText = '';
  let sawReasoningDelta = false;
  let visionFallbackUsed = false;

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') return;

    try {
      const parsed = JSON.parse(payload) as {
        lecturaMeta?: { visionFallbackUsed?: boolean };
        choices?: Array<{
          delta?: { content?: string; reasoning_content?: string; reasoning?: string };
          message?: { content?: string };
        }>;
        message?: { content?: string };
      };
      if (parsed.lecturaMeta?.visionFallbackUsed) {
        visionFallbackUsed = true;
        return;
      }
      const choice = parsed.choices?.[0];
      const reasoningChunk = choice?.delta?.reasoning_content || choice?.delta?.reasoning || '';
      if (reasoningChunk && !rawText) {
        sawReasoningDelta = true;
        onToken('', true);
      }
      const delta = choice?.delta?.content ?? choice?.message?.content ?? parsed.message?.content ?? '';
      if (delta) {
        rawText += delta;
        const parsedOut = parseThinkingOutput(rawText);
        onToken(parsedOut.visibleText, parsedOut.isThinking);
      } else if (sawReasoningDelta && !rawText) {
        onToken('', true);
      }
    } catch {
      // Ignore partial or non-JSON keepalive lines
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        processLine(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        processLine(line);
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  return { rawText, visionFallbackUsed };
}

export async function streamLocalLlmChat(params: LocalChatRequestParams): Promise<LocalChatResult> {
  const cleanModel = params.config.model.trim();
  if (!cleanModel) {
    throw new Error('Select a local LLM model in AI Settings first.');
  }

  // 1. Prefer local Express proxy when available (zero CORS friction with Ollama / LM Studio)
  if (params.useLocalProxy) {
    let proxyResp: Response | null = null;
    try {
      proxyResp = await fetch('/api/local-llm/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: params.signal,
        body: JSON.stringify({
          baseUrl: params.config.baseUrl,
          model: cleanModel,
          apiKey: params.config.apiKey,
          contextBudget: params.config.contextBudget,
          stream: true,
          lectureTitle: params.lectureTitle,
          speaker: params.speaker,
          sentences: params.sentences,
          currentSentenceIndex: params.currentSentenceIndex,
          currentTimeSec: params.currentTimeSec,
          spoilerMode: params.spoilerMode,
          tutorStyle: params.tutorStyle,
          isVideo: params.isVideo,
          frameImage: params.frameImage || undefined,
          priorThreadsSummary: params.priorThreadsSummary,
          messages: params.messages,
          userMessage: params.userMessage,
        }),
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      // Local Express server unreachable (e.g. offline PWA without server) -> fall back to direct fetch
      proxyResp = null;
    }

    if (proxyResp && proxyResp.status !== 403 && proxyResp.status !== 404) {
      const contentType = (proxyResp.headers.get('content-type') || '').toLowerCase();
      if (!proxyResp.ok) {
        let errMsg = `Local LLM request failed (HTTP ${proxyResp.status}).`;
        if (contentType.includes('application/json')) {
          const errData = (await proxyResp.json().catch(() => ({}))) as { error?: string };
          if (errData.error) errMsg = errData.error;
        }
        throw new Error(errMsg);
      }

      if (contentType.includes('text/event-stream')) {
        const { rawText, visionFallbackUsed } = await readSseChatStream(proxyResp, params.onToken);
        const reply = finalizeLocalReplyText(rawText);
        if (!reply) {
          throw new Error('Received an empty response from your local LLM.');
        }
        return { reply, model: cleanModel, visionFallbackUsed };
      }

      const data = (await proxyResp.json()) as {
        reply?: string;
        model?: string;
        visionFallbackUsed?: boolean;
      };
      const reply = finalizeLocalReplyText(String(data.reply || ''));
      if (!reply) {
        throw new Error('Received an empty response from your local LLM.');
      }
      params.onToken(reply, false);
      return {
        reply,
        model: data.model || cleanModel,
        visionFallbackUsed: Boolean(data.visionFallbackUsed),
      };
    }
  }

  // 2. Direct browser fetch to local OpenAI-compatible server (works 100% offline in PWA or remote origin)
  const endpoints = resolveLocalEndpoints(params.config.baseUrl);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream, application/json',
  };
  if (params.config.apiKey.trim()) {
    headers.Authorization = `Bearer ${params.config.apiKey.trim()}`;
  }

  const sendDirect = async (includeImage: boolean) => {
    const messages = buildDirectOpenAiMessages(params, includeImage);
    try {
      return await fetch(endpoints.chatCompletionsUrl, {
        method: 'POST',
        headers,
        signal: params.signal,
        body: JSON.stringify({
          model: cleanModel,
          messages,
          temperature: 0.5,
          stream: true,
        }),
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      throw new Error(
        `Could not reach ${endpoints.origin}. Make sure your local LLM server is running (and CORS is enabled if accessing from a remote/cached page).`
      );
    }
  };

  let visionFallbackUsed = false;
  const hadFrame = Boolean(params.frameImage?.data);
  let resp = await sendDirect(hadFrame);

  if (!resp.ok && hadFrame) {
    const errText = await resp.text().catch(() => '');
    if (isLikelyVisionRejection(resp.status, errText)) {
      visionFallbackUsed = true;
      resp = await sendDirect(false);
    } else {
      throw new Error(
        `Local LLM returned HTTP ${resp.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`
      );
    }
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(
      `Local LLM returned HTTP ${resp.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`
    );
  }

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/event-stream')) {
    const { rawText } = await readSseChatStream(resp, params.onToken);
    const reply = finalizeLocalReplyText(rawText);
    if (!reply) {
      throw new Error('Received an empty response from your local LLM.');
    }
    return { reply, model: cleanModel, visionFallbackUsed };
  }

  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    message?: { content?: string };
  };
  const reply = finalizeLocalReplyText(
    String(data?.choices?.[0]?.message?.content || data?.message?.content || '')
  );
  if (!reply) {
    throw new Error('Received an empty response from your local LLM.');
  }
  params.onToken(reply, false);
  return { reply, model: cleanModel, visionFallbackUsed };
}

export async function transcribeChunkLocally(params: {
  slice: Blob;
  fileName: string;
  chunkStartSec: number;
  chunkDurationSec: number;
  config: LocalLlmConfig;
  useLocalProxy: boolean;
  signal: AbortSignal;
}): Promise<TranscriptSentence[]> {
  const sttBaseUrl = params.config.sttBaseUrl.trim();
  if (!sttBaseUrl) {
    throw new Error('No local Whisper server URL configured.');
  }
  const sttModel = params.config.sttModel.trim() || 'whisper-1';

  // 1. Prefer local Express proxy when available
  if (params.useLocalProxy) {
    try {
      const fd = new FormData();
      fd.append('audio', params.slice, params.fileName);
      fd.append('chunkStartSec', String(params.chunkStartSec));
      fd.append('chunkDurationSec', String(params.chunkDurationSec));
      fd.append('sttBaseUrl', sttBaseUrl);
      fd.append('sttModel', sttModel);
      if (params.config.apiKey.trim()) fd.append('apiKey', params.config.apiKey.trim());

      const resp = await fetch('/api/local-llm/transcribe-chunk', {
        method: 'POST',
        body: fd,
        signal: params.signal,
      });
      if (resp.status !== 403 && resp.status !== 404) {
        const data = (await resp.json()) as { sentences?: TranscriptSentence[]; error?: string };
        if (!resp.ok) {
          throw new Error(data.error || `Local Whisper failed (HTTP ${resp.status}).`);
        }
        return Array.isArray(data.sentences) ? data.sentences : [];
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      // Fall through to direct fetch if proxy unreachable
    }
  }

  // 2. Direct browser fetch to local Whisper OpenAI-compatible server
  const endpoints = resolveLocalEndpoints(sttBaseUrl);
  const fd = new FormData();
  fd.append('file', params.slice, params.fileName);
  fd.append('model', sttModel);
  fd.append('response_format', 'verbose_json');

  const headers: Record<string, string> = {};
  if (params.config.apiKey.trim()) {
    headers.Authorization = `Bearer ${params.config.apiKey.trim()}`;
  }

  const resp = await fetch(endpoints.transcriptionsUrl, {
    method: 'POST',
    headers,
    body: fd,
    signal: params.signal,
  });
  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    throw new Error(
      `Local Whisper server returned HTTP ${resp.status}${detail ? `: ${detail.slice(0, 160)}` : ''}`
    );
  }
  const data = (await resp.json()) as {
    text?: string;
    segments?: Array<{ start?: number; end?: number; text?: string }>;
  };

  if (Array.isArray(data.segments) && data.segments.length > 0) {
    const out: TranscriptSentence[] = [];
    let prevEnd = params.chunkStartSec;
    const maxEnd = params.chunkStartSec + Math.max(1, params.chunkDurationSec);
    for (const seg of data.segments) {
      const text = String(seg.text || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const rawStart = Number(seg.start);
      const rawEnd = Number(seg.end);
      const start = Number.isFinite(rawStart)
        ? Math.max(prevEnd, params.chunkStartSec + Math.max(0, rawStart))
        : prevEnd;
      const end = Number.isFinite(rawEnd)
        ? Math.min(maxEnd, Math.max(start + 0.4, params.chunkStartSec + Math.max(0, rawEnd)))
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

  const plain = String(data.text || '').replace(/\s+/g, ' ').trim();
  if (!plain) return [];
  const parts = (plain.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [plain])
    .map((p) => p.trim())
    .filter(Boolean);
  const totalWords = Math.max(
    1,
    parts.reduce((acc, s) => acc + s.split(/\s+/).filter(Boolean).length, 0)
  );
  let cursor = params.chunkStartSec;
  return parts.map((part, idx) => {
    const words = Math.max(1, part.split(/\s+/).filter(Boolean).length);
    const span = (words / totalWords) * Math.max(1, params.chunkDurationSec);
    const start = cursor;
    const end =
      idx === parts.length - 1
        ? params.chunkStartSec + Math.max(1, params.chunkDurationSec)
        : cursor + span;
    cursor = end;
    return {
      index: idx,
      start: Number(start.toFixed(2)),
      end: Number(Math.max(start + 0.4, end).toFixed(2)),
      text: part,
    };
  });
}
