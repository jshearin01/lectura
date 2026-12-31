import type { GroundingSource, SpoilerMode, TranscriptSentence, TutorStyle } from '../types';

export type LiveStatus =
  | 'idle'
  | 'connecting'
  | 'reconnecting'
  | 'listening'
  | 'speaking'
  | 'error';

export interface LiveHistoryMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface LiveSessionContext {
  lectureTitle: string;
  speaker: string;
  sentences: TranscriptSentence[];
  currentSentenceIndex: number;
  currentTimeSec: number;
  spoilerMode: SpoilerMode;
  tutorStyle: TutorStyle;
  webSearchEnabled?: boolean;
  isVideo?: boolean;
  frameImage?: {
    data: string;
    mimeType: string;
  } | null;
  priorThreadsSummary: string;
  messages?: LiveHistoryMessage[];
  resumptionHandle?: string | null;
  voiceName?: string;
  apiKey?: string;
}

export interface LiveEngineCallbacks {
  onStatusChange: (status: LiveStatus) => void;
  onInputTranscript: (delta: string) => void;
  onOutputTranscript: (delta: string) => void;
  onGroundingSources?: (sources: GroundingSource[]) => void;
  onSessionResumption?: (handle: string | null) => void;
  onReconnecting?: () => void;
  onTurnComplete: () => void;
  onInterrupted: () => void;
  onLevelChange: (inputLevel: number, outputLevel: number) => void;
  onError: (message: string) => void;
  onClosed: (reason: string) => void;
}

const WORKLET_CODE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = [];
    this._targetRate = 16000;
    this._chunkSamples = 1600; // 100ms at 16kHz
    this._ratio = sampleRate / this._targetRate;
    this._phase = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];

    let sumSq = 0;
    for (let i = 0; i < channel.length; i++) {
      sumSq += channel[i] * channel[i];
    }
    const rms = Math.sqrt(sumSq / channel.length);

    // Linear-interpolated downsampling to 16kHz
    while (this._phase < channel.length) {
      const idx = Math.floor(this._phase);
      const frac = this._phase - idx;
      const s0 = channel[idx] || 0;
      const s1 = channel[Math.min(idx + 1, channel.length - 1)] || s0;
      const sample = s0 + (s1 - s0) * frac;
      const clamped = Math.max(-1, Math.min(1, sample));
      this._buffer.push(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
      this._phase += this._ratio;
    }
    this._phase -= channel.length;

    if (this._buffer.length >= this._chunkSamples) {
      const pcm = new Int16Array(this._buffer.splice(0, this._chunkSamples));
      this.port.postMessage({ pcm: pcm.buffer, rms }, [pcm.buffer]);
    }
    return true;
  }
}
registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
`;

// Rotate proactively before Cloud Run's 300s default WebSocket request timeout
const SOFT_ROTATE_MS = 240_000;
const HARD_ROTATE_MS = 278_000;
const PING_INTERVAL_MS = 20_000;
const PONG_TIMEOUT_MS = 12_000;
const CONNECT_TIMEOUT_MS = 15_000;
const RECONNECT_DELAYS_MS = [350, 900, 1800, 3200, 5000];

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToInt16(b64: string): Int16Array {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
}

export class GeminiLiveVoiceEngine {
  private ws: WebSocket | null = null;
  private audioCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private fallbackProcessor: ScriptProcessorNode | null = null;
  private workletUrl: string | null = null;
  private micCaptureStarted = false;
  private playbackSources: Set<AudioBufferSourceNode> = new Set();
  private nextPlayTime = 0;
  private isMuted = false;
  private isRunning = false;
  private runToken = 0;
  private isSocketReady = false;
  private callbacks: LiveEngineCallbacks;
  private contextProvider: (() => LiveSessionContext) | null = null;
  private resumptionHandle: string | null = null;
  private inputLevel = 0;
  private outputLevel = 0;

  private wsConnectStartedAt = 0;
  private wsReadyAt = 0;
  private lastServerMsgAt = 0;
  private lastModelActivityAt = 0;
  private isModelResponding = false;
  private rotationPending = false;
  private pendingResumeOnUnmute = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private healthTimer: number | null = null;
  private stableResetTimer: number | null = null;
  private lastPingSentAt = 0;
  private awaitingPong = false;

  constructor(callbacks: LiveEngineCallbacks) {
    this.callbacks = callbacks;
  }

  public setMuted(muted: boolean) {
    const wasMuted = this.isMuted;
    this.isMuted = muted;

    if (muted && !wasMuted && this.ws && this.ws.readyState === WebSocket.OPEN && this.isSocketReady) {
      try {
        this.ws.send(JSON.stringify({ type: 'audioStreamEnd' }));
      } catch {
        // ignore
      }
      return;
    }

    if (
      !muted &&
      wasMuted &&
      this.isRunning &&
      (this.pendingResumeOnUnmute || !this.ws || this.ws.readyState !== WebSocket.OPEN)
    ) {
      this.pendingResumeOnUnmute = false;
      this.reconnectAttempts = 0;
      this.clearReconnectTimer();
      this.openWebSocket(true);
    }
  }

  public sendText(text: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.isSocketReady && text.trim()) {
      this.ws.send(JSON.stringify({ type: 'text', text: text.trim() }));
    }
  }

  public sendVideoFrame(data: string, mimeType = 'image/jpeg') {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.isSocketReady && data) {
      this.ws.send(JSON.stringify({ type: 'videoFrame', data, mimeType }));
    }
  }

  public async start(
    contextOrProvider: LiveSessionContext | (() => LiveSessionContext)
  ): Promise<void> {
    this.stop(false);
    const runToken = ++this.runToken;
    this.isRunning = true;
    this.reconnectAttempts = 0;
    this.rotationPending = false;
    this.pendingResumeOnUnmute = false;
    this.contextProvider =
      typeof contextOrProvider === 'function' ? contextOrProvider : () => contextOrProvider;
    const initialCtx = this.contextProvider();
    this.resumptionHandle = initialCtx.resumptionHandle || null;
    this.callbacks.onStatusChange('connecting');

    try {
      // Create/resume AudioContext directly inside the user tap/click gesture (essential for iOS Safari)
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtxCtor();
      this.audioCtx = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (!this.isRunning || this.runToken !== runToken) {
        if (this.audioCtx === ctx) {
          this.audioCtx = null;
        }
        ctx.close().catch(() => {});
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone access requires HTTPS or localhost in this browser.');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!this.isRunning || this.runToken !== runToken) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return;
      }
      this.micStream = stream;

      this.startHealthMonitor();
      this.openWebSocket(false);
    } catch (err: unknown) {
      if (!this.isRunning || this.runToken !== runToken) return;
      const msg =
        err instanceof Error
          ? err.name === 'NotAllowedError'
            ? 'Microphone permission was denied. Allow microphone access or use Voice & Text chat.'
            : err.message
          : 'Unable to start Live Voice.';
      this.callbacks.onError(msg);
      this.stop(false);
    }
  }

  private openWebSocket(isReconnect: boolean): void {
    if (!this.isRunning || !this.contextProvider) return;

    this.detachCurrentSocket(true);
    this.isSocketReady = false;
    this.awaitingPong = false;
    this.isModelResponding = false;
    this.wsReadyAt = 0;
    this.wsConnectStartedAt = Date.now();
    this.lastServerMsgAt = Date.now();

    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    this.callbacks.onStatusChange(isReconnect ? 'reconnecting' : 'connecting');

    const latestCtx = this.contextProvider();
    const startContext: LiveSessionContext = {
      ...latestCtx,
      resumptionHandle: this.resumptionHandle || latestCtx.resumptionHandle || null,
    };

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/live`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onopen = () => {
      if (!this.isRunning || this.ws !== ws) return;
      this.lastServerMsgAt = Date.now();
      ws.send(JSON.stringify({ type: 'start', context: startContext }));
    };

    ws.onmessage = async (event) => {
      if (!this.isRunning || this.ws !== ws) return;
      this.lastServerMsgAt = Date.now();

      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }

      if (msg.type === 'pong') {
        this.awaitingPong = false;
        return;
      }

      if (msg.type === 'sessionResumption' && typeof msg.handle === 'string' && msg.handle) {
        this.resumptionHandle = msg.handle;
        this.callbacks.onSessionResumption?.(msg.handle);
        return;
      }

      if (msg.type === 'resumptionReset') {
        this.resumptionHandle = null;
        this.callbacks.onSessionResumption?.(null);
        return;
      }

      if (msg.type === 'ready') {
        this.isSocketReady = true;
        this.wsReadyAt = Date.now();
        this.rotationPending = false;
        this.awaitingPong = false;

        if (!this.micCaptureStarted) {
          await this.startMicCapture();
        }
        if (!this.isRunning || this.ws !== ws) return;

        // Only reset backoff counter once the connection proves stable for 5s
        this.clearStableResetTimer();
        this.stableResetTimer = window.setTimeout(() => {
          if (this.isRunning && this.ws === ws && this.isSocketReady) {
            this.reconnectAttempts = 0;
          }
        }, 5000);

        this.callbacks.onStatusChange('listening');
        return;
      }

      if (msg.type === 'goAway') {
        this.rotationPending = true;
        return;
      }

      if (msg.type === 'audio' && typeof msg.data === 'string') {
        this.isModelResponding = true;
        this.lastModelActivityAt = Date.now();
        this.enqueuePcm24k(msg.data);
        this.callbacks.onStatusChange('speaking');
        return;
      }

      if (msg.type === 'inputTranscript' && typeof msg.text === 'string') {
        this.callbacks.onInputTranscript(msg.text);
        return;
      }

      if (msg.type === 'outputTranscript' && typeof msg.text === 'string') {
        this.isModelResponding = true;
        this.lastModelActivityAt = Date.now();
        this.callbacks.onOutputTranscript(msg.text);
        return;
      }

      if (msg.type === 'groundingSources' && Array.isArray(msg.sources)) {
        this.callbacks.onGroundingSources?.(msg.sources as GroundingSource[]);
        return;
      }

      if (msg.type === 'interrupted') {
        this.isModelResponding = false;
        this.flushPlayback();
        this.callbacks.onInterrupted();
        this.callbacks.onStatusChange('listening');
        return;
      }

      if (msg.type === 'turnComplete') {
        this.isModelResponding = false;
        this.lastModelActivityAt = Date.now();
        this.callbacks.onTurnComplete();
        if (this.playbackSources.size === 0) {
          this.outputLevel = 0;
          this.callbacks.onLevelChange(this.inputLevel, 0);
          this.callbacks.onStatusChange('listening');
        }
        return;
      }

      if (msg.type === 'error') {
        const message = String(msg.message || 'Live voice session encountered an error.');
        if (msg.needsApiKey) {
          this.callbacks.onError(message);
          this.stop(false);
          return;
        }
        this.handleSocketDrop(ws, 1011, message);
        return;
      }

      if (msg.type === 'closed') {
        const code = typeof msg.code === 'number' ? msg.code : 1006;
        const reason = String(msg.reason || 'Live session closed.');
        this.handleSocketDrop(ws, code, reason);
      }
    };

    ws.onerror = () => {
      if (!this.isRunning || this.ws !== ws) return;
      this.handleSocketDrop(ws, 1006, 'Connection interrupted.');
    };

    ws.onclose = (ev) => {
      if (!this.isRunning || this.ws !== ws) return;
      this.handleSocketDrop(ws, ev.code || 1006, ev.reason || 'Connection closed.');
    };
  }

  private detachCurrentSocket(sendEnd = false): void {
    const prev = this.ws;
    this.ws = null;
    this.isSocketReady = false;
    this.clearStableResetTimer();
    if (prev) {
      try {
        if (sendEnd && prev.readyState === WebSocket.OPEN) {
          prev.send(JSON.stringify({ type: 'end' }));
        }
        if (prev.readyState === WebSocket.OPEN || prev.readyState === WebSocket.CONNECTING) {
          prev.close(1000, 'Reconnecting');
        }
      } catch {
        // ignore
      }
    }
  }

  private rotateConnection(): void {
    if (!this.isRunning) return;
    this.rotationPending = false;
    this.callbacks.onReconnecting?.();
    this.openWebSocket(true);
  }

  private handleSocketDrop(ws: WebSocket, code: number, reason: string): void {
    if (!this.isRunning || this.ws !== ws) return;

    this.detachCurrentSocket(false);
    this.flushPlayback();
    this.isModelResponding = false;

    // If the user is muted and Gemini closed due to 120s client inactivity (1008),
    // stay quietly paused until they unmute rather than spinning reconnect loops.
    if (this.isMuted && (code === 1008 || /inactivity/i.test(reason))) {
      this.pendingResumeOnUnmute = true;
      this.callbacks.onReconnecting?.();
      this.callbacks.onStatusChange('listening');
      return;
    }

    this.callbacks.onReconnecting?.();

    if (this.reconnectAttempts >= RECONNECT_DELAYS_MS.length) {
      this.callbacks.onError(
        'Live voice disconnected after multiple retries. Tap the mic to resume — your conversation is preserved.'
      );
      this.stop(false);
      return;
    }

    const delayMs = RECONNECT_DELAYS_MS[this.reconnectAttempts] ?? 3000;
    this.reconnectAttempts += 1;
    this.callbacks.onStatusChange('reconnecting');

    this.clearReconnectTimer();
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.isRunning) return;
      this.openWebSocket(true);
    }, delayMs);
  }

  private startHealthMonitor(): void {
    this.clearHealthTimer();
    this.healthTimer = window.setInterval(() => {
      if (!this.isRunning) return;
      const now = Date.now();
      const ws = this.ws;

      if (!ws) return;

      if (ws.readyState === WebSocket.CONNECTING || !this.isSocketReady) {
        if (this.wsConnectStartedAt > 0 && now - this.wsConnectStartedAt > CONNECT_TIMEOUT_MS) {
          this.handleSocketDrop(ws, 1006, 'Connection timed out.');
        }
        return;
      }

      if (ws.readyState !== WebSocket.OPEN) return;

      // Proactive seamless rotation before Cloud Run's 300s request timeout
      const wsAge = this.wsReadyAt > 0 ? now - this.wsReadyAt : 0;
      if (wsAge >= SOFT_ROTATE_MS) {
        this.rotationPending = true;
      }

      if (this.rotationPending) {
        const isQuietMoment =
          !this.isModelResponding &&
          this.playbackSources.size === 0 &&
          now - this.lastModelActivityAt > 1200;
        if (isQuietMoment || wsAge >= HARD_ROTATE_MS) {
          this.rotateConnection();
          return;
        }
      }

      // Half-open / frozen socket heartbeat check
      if (this.awaitingPong) {
        if (now - this.lastPingSentAt > PONG_TIMEOUT_MS) {
          this.handleSocketDrop(ws, 1006, 'Connection stalled.');
        }
      } else if (now - this.lastServerMsgAt > PING_INTERVAL_MS) {
        try {
          this.awaitingPong = true;
          this.lastPingSentAt = now;
          ws.send(JSON.stringify({ type: 'ping', ts: now }));
        } catch {
          this.handleSocketDrop(ws, 1006, 'Connection lost.');
        }
      }
    }, 2000);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearHealthTimer(): void {
    if (this.healthTimer !== null) {
      window.clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
  }

  private clearStableResetTimer(): void {
    if (this.stableResetTimer !== null) {
      window.clearTimeout(this.stableResetTimer);
      this.stableResetTimer = null;
    }
  }

  private async startMicCapture(): Promise<void> {
    if (!this.isRunning || !this.audioCtx || !this.micStream || this.micCaptureStarted) return;
    this.micCaptureStarted = true;
    const ctx = this.audioCtx;
    const runToken = this.runToken;
    const source = ctx.createMediaStreamSource(this.micStream);

    if (ctx.audioWorklet) {
      const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
      const workletUrl = URL.createObjectURL(blob);
      this.workletUrl = workletUrl;
      await ctx.audioWorklet.addModule(workletUrl);
      if (!this.isRunning || this.runToken !== runToken || this.audioCtx !== ctx) {
        try {
          source.disconnect();
        } catch {
          // ignore
        }
        return;
      }
      const node = new AudioWorkletNode(ctx, 'pcm-capture-processor');
      node.port.onmessage = (e) => {
        if (!this.isRunning) return;
        const { pcm, rms } = e.data as { pcm: ArrayBuffer; rms: number };
        this.inputLevel = this.isMuted ? 0 : Math.min(1, rms * 5.5);
        this.callbacks.onLevelChange(this.inputLevel, this.outputLevel);
        if (this.isMuted) return;
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isSocketReady) return;
        this.ws.send(
          JSON.stringify({
            type: 'audio',
            data: arrayBufferToBase64(pcm),
            mimeType: 'audio/pcm;rate=16000',
          })
        );
      };
      source.connect(node);
      // Connect through a silent gain to keep AudioWorklet ticking on Safari/Chrome
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      node.connect(silentGain);
      silentGain.connect(ctx.destination);
      this.workletNode = node;
    } else {
      // Fallback for older mobile WebViews without AudioWorklet
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const ratio = ctx.sampleRate / 16000;
      processor.onaudioprocess = (ev) => {
        if (!this.isRunning) return;
        const input = ev.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
        this.inputLevel = this.isMuted ? 0 : Math.min(1, Math.sqrt(sumSq / input.length) * 5.5);
        this.callbacks.onLevelChange(this.inputLevel, this.outputLevel);
        if (this.isMuted) return;
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isSocketReady) return;

        const outLen = Math.floor(input.length / ratio);
        const pcm = new Int16Array(outLen);
        for (let i = 0; i < outLen; i++) {
          const s = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)] || 0));
          pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        this.ws.send(
          JSON.stringify({
            type: 'audio',
            data: arrayBufferToBase64(pcm.buffer),
            mimeType: 'audio/pcm;rate=16000',
          })
        );
      };
      source.connect(processor);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);
      this.fallbackProcessor = processor;
    }
  }

  private enqueuePcm24k(base64Pcm: string): void {
    if (!this.isRunning || !this.audioCtx) return;
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    const int16 = base64ToInt16(base64Pcm);
    if (!int16.length) return;

    const float32 = new Float32Array(int16.length);
    let sumSq = 0;
    for (let i = 0; i < int16.length; i++) {
      const f = int16[i] / 32768;
      float32[i] = f;
      sumSq += f * f;
    }
    this.outputLevel = Math.min(1, Math.sqrt(sumSq / int16.length) * 4.5);
    this.callbacks.onLevelChange(this.inputLevel, this.outputLevel);

    const buffer = this.audioCtx.createBuffer(1, float32.length, 24000);
    buffer.copyToChannel(float32, 0);

    const src = this.audioCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.audioCtx.destination);

    const now = this.audioCtx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextPlayTime);
    this.nextPlayTime = startAt + buffer.duration;

    this.playbackSources.add(src);
    src.onended = () => {
      this.playbackSources.delete(src);
      if (this.playbackSources.size === 0 && this.isRunning && this.isSocketReady) {
        this.outputLevel = 0;
        this.callbacks.onLevelChange(this.inputLevel, 0);
        this.callbacks.onStatusChange('listening');
      }
    };
    src.start(startAt);
  }

  private flushPlayback(): void {
    for (const src of this.playbackSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.playbackSources.clear();
    this.nextPlayTime = 0;
    this.outputLevel = 0;
    this.callbacks.onLevelChange(this.inputLevel, 0);
  }

  public stop(notifyIdle = true): void {
    this.runToken += 1;
    this.isRunning = false;
    this.isSocketReady = false;
    this.micCaptureStarted = false;
    this.rotationPending = false;
    this.pendingResumeOnUnmute = false;
    this.isModelResponding = false;
    this.clearReconnectTimer();
    this.clearHealthTimer();
    this.clearStableResetTimer();
    this.flushPlayback();
    this.detachCurrentSocket(true);

    if (this.workletNode) {
      try {
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }

    if (this.fallbackProcessor) {
      try {
        this.fallbackProcessor.disconnect();
      } catch {
        // ignore
      }
      this.fallbackProcessor = null;
    }

    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
    }

    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        track.stop();
      }
      this.micStream = null;
    }

    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }

    this.inputLevel = 0;
    this.outputLevel = 0;
    if (notifyIdle) {
      this.callbacks.onLevelChange(0, 0);
      this.callbacks.onStatusChange('idle');
    }
  }
}
