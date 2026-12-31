import { EventType, HttpAgent, type AgentSubscriber, type BaseEvent } from '@ag-ui/client';
import { createAgUiStreamParser, normalizeAgUiWidget } from '../../lib/agUiWidgets.js';
import { streamLocalLlmChat } from './localLlmClient';
import type {
  AgUiWidget,
  GroundingSource,
  LocalLlmConfig,
  QaMessage,
  SpoilerMode,
  TranscriptSentence,
  TutorStyle,
} from '../types';

export interface AgUiTutorCallbacks {
  onTextUpdate: (fullText: string, isThinking?: boolean) => void;
  onWidget: (widget: AgUiWidget) => void;
  onActiveToolChange?: (toolName: string | null) => void;
  onSources?: (sources: GroundingSource[]) => void;
  onEvent?: (event: BaseEvent) => void;
}

export interface AgUiTutorRunResult {
  reply: string;
  widgets: AgUiWidget[];
  sources: GroundingSource[];
  model?: string;
  visionFallbackUsed?: boolean;
}

export class AgUiTutorError extends Error {
  status?: number;
  needsApiKey?: boolean;
  constructor(message: string, opts?: { status?: number; needsApiKey?: boolean }) {
    super(message);
    this.name = 'AgUiTutorError';
    this.status = opts?.status;
    this.needsApiKey = opts?.needsApiKey;
  }
}

export interface CloudAgUiTutorParams {
  threadId: string;
  userApiKey?: string;
  lectureTitle: string;
  speaker: string;
  sentences: TranscriptSentence[];
  currentSentenceIndex: number;
  currentTimeSec: number;
  spoilerMode: SpoilerMode;
  tutorStyle: TutorStyle;
  webSearchEnabled: boolean;
  isVideo: boolean;
  frameImage?: { data: string; mimeType: string } | null;
  priorThreadsSummary: string;
  messages: QaMessage[];
  userMessage: string;
  abortController: AbortController;
}

export interface OfflineAgUiTutorParams {
  threadId: string;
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
  abortController: AbortController;
}

export const AG_UI_TOOL_LABELS: Record<string, string> = {
  render_quiz: 'Building interactive quiz…',
  render_chart: 'Plotting interactive chart…',
  render_interactive_html: 'Building interactive visual…',
  render_step_walkthrough: 'Building step-by-step walkthrough…',
  render_equation: 'Formatting formula breakdown…',
  render_comparison: 'Building comparison matrix…',
  render_flashcards: 'Creating study flashcards…',
  render_timeline_refs: 'Linking lecture moments…',
};

/**
 * Cloud AG-UI Tutor runner powered by official @ag-ui/client HttpAgent over SSE (/api/ag-ui).
 */
export async function runCloudAgUiTutor(
  params: CloudAgUiTutorParams,
  callbacks: AgUiTutorCallbacks
): Promise<AgUiTutorRunResult> {
  const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const headers: Record<string, string> = {};
  if (params.userApiKey) {
    headers['x-gemini-api-key'] = params.userApiKey;
  }

  const httpErrorRef: { current: { status: number; message?: string; needsApiKey?: boolean } | null } = {
    current: null,
  };

  const inspectedFetch: typeof fetch = async (input, init) => {
    const resp = await window.fetch(input, init);
    if (!resp.ok) {
      try {
        const clone = resp.clone();
        const errJson = (await clone.json()) as { error?: string; needsApiKey?: boolean };
        httpErrorRef.current = {
          status: resp.status,
          message: errJson?.error,
          needsApiKey: Boolean(errJson?.needsApiKey),
        };
      } catch {
        httpErrorRef.current = { status: resp.status };
      }
    }
    return resp;
  };

  const historyMessages = params.messages.slice(-20).map((m) => ({
    id: m.id,
    role: m.role as 'user' | 'assistant',
    content: m.text,
  }));

  const agent = new HttpAgent({
    url: '/api/ag-ui',
    threadId: params.threadId,
    headers,
    fetch: inspectedFetch,
    initialMessages: [
      ...historyMessages,
      {
        id: `u-${Date.now()}`,
        role: 'user',
        content: params.userMessage,
      },
    ],
  });

  let fullText = '';
  const widgets: AgUiWidget[] = [];
  let sources: GroundingSource[] = [];
  let usedModel: string | undefined;
  let runErrorMessage: string | null = null;

  const subscriber: AgentSubscriber = {
    onEvent: ({ event }) => {
      callbacks.onEvent?.(event);
    },
    onTextMessageContentEvent: ({ event }) => {
      if (event.delta) {
        fullText += event.delta;
        callbacks.onTextUpdate(fullText, false);
      }
    },
    onToolCallStartEvent: ({ event }) => {
      callbacks.onActiveToolChange?.(event.toolCallName || null);
    },
    onToolCallEndEvent: ({ event, toolCallName, toolCallArgs }) => {
      callbacks.onActiveToolChange?.(null);
      const normalized = normalizeAgUiWidget(toolCallName, toolCallArgs, event.toolCallId);
      if (normalized) {
        widgets.push(normalized);
        callbacks.onWidget(normalized);
      }
    },
    onCustomEvent: ({ event }) => {
      if (event.name === 'grounding_sources' && event.value && typeof event.value === 'object') {
        const val = event.value as { sources?: GroundingSource[] };
        if (Array.isArray(val.sources)) {
          sources = val.sources;
          callbacks.onSources?.(sources);
        }
      } else if (event.name === 'tutor_meta' && event.value && typeof event.value === 'object') {
        const val = event.value as { model?: string };
        if (typeof val.model === 'string') {
          usedModel = val.model;
        }
      }
    },
    onRunErrorEvent: ({ event }) => {
      runErrorMessage = event.message || 'Tutor encountered an error.';
    },
  };

  try {
    await agent.runAgent(
      {
        runId,
        abortController: params.abortController,
        forwardedProps: {
          lectureTitle: params.lectureTitle,
          speaker: params.speaker,
          sentences: params.sentences,
          currentSentenceIndex: params.currentSentenceIndex,
          currentTimeSec: params.currentTimeSec,
          spoilerMode: params.spoilerMode,
          tutorStyle: params.tutorStyle,
          webSearchEnabled: params.webSearchEnabled,
          isVideo: params.isVideo,
          frameImage: params.frameImage || undefined,
          priorThreadsSummary: params.priorThreadsSummary,
          history: params.messages.map((m) => ({ role: m.role, text: m.text })),
          userMessage: params.userMessage,
        },
      },
      subscriber
    );
  } catch (err) {
    callbacks.onActiveToolChange?.(null);
    if (params.abortController.signal.aborted) {
      return {
        reply: fullText.trim(),
        widgets,
        sources,
        model: usedModel,
      };
    }
    const httpErr = httpErrorRef.current;
    if (httpErr) {
      throw new AgUiTutorError(
        httpErr.message || `Tutor request failed (HTTP ${httpErr.status}).`,
        {
          status: httpErr.status,
          needsApiKey: httpErr.needsApiKey || httpErr.status === 401,
        }
      );
    }
    if (runErrorMessage) {
      throw new AgUiTutorError(runErrorMessage);
    }
    throw new AgUiTutorError(
      err instanceof Error ? err.message : 'Unable to reach the AI tutor right now.'
    );
  } finally {
    callbacks.onActiveToolChange?.(null);
  }

  if (runErrorMessage && !fullText.trim() && widgets.length === 0) {
    throw new AgUiTutorError(runErrorMessage);
  }

  return {
    reply: fullText.trim(),
    widgets,
    sources,
    model: usedModel,
  };
}

/**
 * 100% Offline Local LLM AG-UI adapter.
 * Translates local OpenAI-compatible streams + fenced ```ag-ui blocks into the exact same
 * @ag-ui/core v1.0 event lifecycle so Offline mode renders all 8 AG-UI widgets identically.
 */
export async function runOfflineAgUiTutor(
  params: OfflineAgUiTutorParams,
  callbacks: AgUiTutorCallbacks
): Promise<AgUiTutorRunResult> {
  const runId = `local-run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const emit = (event: BaseEvent) => {
    callbacks.onEvent?.({ timestamp: Date.now(), ...event });
  };

  emit({
    type: EventType.RUN_STARTED,
    threadId: params.threadId,
    runId,
  } as BaseEvent);

  emit({
    type: EventType.STATE_SNAPSHOT,
    snapshot: {
      lectureTitle: params.lectureTitle,
      currentSentenceIndex: params.currentSentenceIndex,
      currentTimeSec: params.currentTimeSec,
      spoilerMode: params.spoilerMode,
      tutorStyle: params.tutorStyle,
      provider: 'local',
      model: params.config.model,
    },
  } as BaseEvent);

  let textSeq = 0;
  let openTextMessageId: string | null = null;
  let lastTextMessageId: string | null = null;
  let widgetSeq = 0;
  let fullText = '';
  const widgets: AgUiWidget[] = [];

  const ensureTextStarted = () => {
    if (openTextMessageId) return openTextMessageId;
    textSeq += 1;
    openTextMessageId = `local-msg-${runId}-${textSeq}`;
    lastTextMessageId = openTextMessageId;
    emit({
      type: EventType.TEXT_MESSAGE_START,
      messageId: openTextMessageId,
      role: 'assistant',
    } as BaseEvent);
    return openTextMessageId;
  };

  const closeTextIfOpen = () => {
    if (!openTextMessageId) return;
    emit({
      type: EventType.TEXT_MESSAGE_END,
      messageId: openTextMessageId,
    } as BaseEvent);
    openTextMessageId = null;
  };

  const parser = createAgUiStreamParser({
    onText: (delta) => {
      if (!delta) return;
      const msgId = ensureTextStarted();
      fullText += delta;
      emit({
        type: EventType.TEXT_MESSAGE_CONTENT,
        messageId: msgId,
        delta,
      } as BaseEvent);
      callbacks.onTextUpdate(fullText, false);
    },
    onWidget: (widget) => {
      closeTextIfOpen();
      widgetSeq += 1;
      const toolCallId = widget.id || `local-tc-${runId}-${widgetSeq}`;
      const withId = { ...widget, id: toolCallId } as AgUiWidget;
      callbacks.onActiveToolChange?.(withId.type);
      emit({
        type: EventType.TOOL_CALL_START,
        toolCallId,
        toolCallName: withId.type,
        ...(lastTextMessageId ? { parentMessageId: lastTextMessageId } : {}),
      } as BaseEvent);
      emit({
        type: EventType.TOOL_CALL_ARGS,
        toolCallId,
        delta: JSON.stringify(withId.data),
      } as BaseEvent);
      emit({
        type: EventType.TOOL_CALL_END,
        toolCallId,
      } as BaseEvent);
      emit({
        type: EventType.TOOL_CALL_RESULT,
        messageId: `tr-${toolCallId}`,
        toolCallId,
        content: JSON.stringify({ rendered: true, widgetId: toolCallId, type: withId.type }),
        role: 'tool',
      } as BaseEvent);
      callbacks.onActiveToolChange?.(null);
      widgets.push(withId);
      callbacks.onWidget(withId);
    },
  });

  // Track previously consumed visibleText so we push only new deltas to the AG-UI stream parser
  let consumedVisibleLen = 0;
  let lastVisible = '';

  try {
    const result = await streamLocalLlmChat({
      config: params.config,
      useLocalProxy: params.useLocalProxy,
      lectureTitle: params.lectureTitle,
      speaker: params.speaker,
      sentences: params.sentences,
      currentSentenceIndex: params.currentSentenceIndex,
      currentTimeSec: params.currentTimeSec,
      spoilerMode: params.spoilerMode,
      tutorStyle: params.tutorStyle,
      isVideo: params.isVideo,
      frameImage: params.frameImage,
      priorThreadsSummary: params.priorThreadsSummary,
      messages: params.messages,
      userMessage: params.userMessage,
      signal: params.abortController.signal,
      onToken: (visibleText, isThinking) => {
        if (isThinking && !fullText && !visibleText) {
          callbacks.onTextUpdate('', true);
          return;
        }
        if (visibleText.startsWith(lastVisible)) {
          const delta = visibleText.slice(consumedVisibleLen);
          lastVisible = visibleText;
          consumedVisibleLen = visibleText.length;
          if (delta) {
            parser.push(delta);
          }
        } else if (visibleText.length > consumedVisibleLen) {
          // Rare case where leading whitespace trim shifted after <think> closed
          const delta = visibleText.slice(consumedVisibleLen);
          lastVisible = visibleText;
          consumedVisibleLen = visibleText.length;
          if (delta) parser.push(delta);
        }
      },
    });

    // Ensure any remaining finalized text (e.g., non-streaming JSON fallback) is parsed
    if (result.reply && consumedVisibleLen === 0) {
      parser.push(result.reply);
    }
    parser.flush();
    closeTextIfOpen();

    emit({
      type: EventType.RUN_FINISHED,
      threadId: params.threadId,
      runId,
    } as BaseEvent);

    return {
      reply: fullText.trim(),
      widgets,
      sources: [],
      model: result.model,
      visionFallbackUsed: result.visionFallbackUsed,
    };
  } catch (err) {
    callbacks.onActiveToolChange?.(null);
    closeTextIfOpen();
    if (params.abortController.signal.aborted) {
      parser.flush();
      return {
        reply: fullText.trim(),
        widgets,
        sources: [],
        model: params.config.model,
      };
    }
    const msg = err instanceof Error ? err.message : 'Unable to reach your local LLM server.';
    emit({
      type: EventType.RUN_ERROR,
      message: msg,
    } as BaseEvent);
    throw new AgUiTutorError(msg);
  }
}
