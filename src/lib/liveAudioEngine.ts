import type { GroundingSource, SpoilerMode, TranscriptSentence, TutorStyle } from '../types';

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
  voiceName?: string;
  apiKey?: string;
}

export interface LiveEngineCallbacks {
  onStatusChange: (status: 'idle' | 'connecting' | 'listening' | 'speaking' | 'error') => void;
  onInputTranscript: (delta: string) => void;
  onOutputTranscript: (delta: string) => void;
  onGroundingSources?: (sources: GroundingSource[]) => void;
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
  private playbackSources: Set<AudioBufferSourceNode> = new Set();
  private nextPlayTime = 0;
  private isMuted = false;
  private isRunning = false;
  private callbacks: LiveEngineCallbacks;
  private inputLevel = 0;
  private outputLevel = 0;

  constructor(callbacks: LiveEngineCallbacks) {
    this.callbacks = callbacks;
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
  }

  public sendText(text: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && text.trim()) {
      this.ws.send(JSON.stringify({ type: 'text', text: text.trim() }));
    }
  }

  public sendVideoFrame(data: string, mimeType = 'image/jpeg') {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && data) {
      this.ws.send(JSON.stringify({ type: 'videoFrame', data, mimeType }));
    }
  }

  public async start(context: LiveSessionContext): Promise<void> {
    this.stop(false);
    this.isRunning = true;
    this.callbacks.onStatusChange('connecting');

    try {
      // Create/resume AudioContext directly inside the user tap/click gesture (essential for iOS Safari)
      const AudioCtxCtor =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new AudioCtxCtor();
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone access requires HTTPS or localhost in this browser.');
      }

      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/live`;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        if (!this.isRunning) return;
        ws.send(JSON.stringify({ type: 'start', context }));
      };

      ws.onmessage = async (event) => {
        if (!this.isRunning) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }

        if (msg.type === 'ready') {
          await this.startMicCapture();
          this.callbacks.onStatusChange('listening');
          return;
        }

        if (msg.type === 'audio' && typeof msg.data === 'string') {
          this.enqueuePcm24k(msg.data);
          this.callbacks.onStatusChange('speaking');
          return;
        }

        if (msg.type === 'inputTranscript' && typeof msg.text === 'string') {
          this.callbacks.onInputTranscript(msg.text);
          return;
        }

        if (msg.type === 'outputTranscript' && typeof msg.text === 'string') {
          this.callbacks.onOutputTranscript(msg.text);
          return;
        }

        if (msg.type === 'groundingSources' && Array.isArray(msg.sources)) {
          this.callbacks.onGroundingSources?.(msg.sources as GroundingSource[]);
          return;
        }

        if (msg.type === 'interrupted') {
          this.flushPlayback();
          this.callbacks.onInterrupted();
          this.callbacks.onStatusChange('listening');
          return;
        }

        if (msg.type === 'turnComplete') {
          this.callbacks.onTurnComplete();
          if (this.playbackSources.size === 0) {
            this.outputLevel = 0;
            this.callbacks.onLevelChange(this.inputLevel, 0);
            this.callbacks.onStatusChange('listening');
          }
          return;
        }

        if (msg.type === 'error') {
          this.callbacks.onError(String(msg.message || 'Live voice session encountered an error.'));
          this.stop(false);
          return;
        }

        if (msg.type === 'closed') {
          const reason = String(msg.reason || 'Live session closed.');
          const wasRunning = this.isRunning;
          this.stop(false);
          if (wasRunning && msg.code !== 1000) {
            this.callbacks.onClosed(reason);
          }
        }
      };

      ws.onerror = () => {
        if (!this.isRunning) return;
        this.callbacks.onError('Could not connect to Live Voice. Try Voice & Text mode.');
        this.stop(false);
      };

      ws.onclose = () => {
        if (this.isRunning) {
          this.stop(false);
        }
      };
    } catch (err: unknown) {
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

  private async startMicCapture(): Promise<void> {
    if (!this.audioCtx || !this.micStream) return;
    const source = this.audioCtx.createMediaStreamSource(this.micStream);

    if (this.audioCtx.audioWorklet) {
      const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
      this.workletUrl = URL.createObjectURL(blob);
      await this.audioCtx.audioWorklet.addModule(this.workletUrl);
      const node = new AudioWorkletNode(this.audioCtx, 'pcm-capture-processor');
      node.port.onmessage = (e) => {
        if (!this.isRunning || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const { pcm, rms } = e.data as { pcm: ArrayBuffer; rms: number };
        this.inputLevel = this.isMuted ? 0 : Math.min(1, rms * 5.5);
        this.callbacks.onLevelChange(this.inputLevel, this.outputLevel);
        if (this.isMuted) return;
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
      const silentGain = this.audioCtx.createGain();
      silentGain.gain.value = 0;
      node.connect(silentGain);
      silentGain.connect(this.audioCtx.destination);
      this.workletNode = node;
    } else {
      // Fallback for older mobile WebViews without AudioWorklet
      const processor = this.audioCtx.createScriptProcessor(4096, 1, 1);
      const ratio = this.audioCtx.sampleRate / 16000;
      processor.onaudioprocess = (ev) => {
        if (!this.isRunning || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const input = ev.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
        this.inputLevel = this.isMuted ? 0 : Math.min(1, Math.sqrt(sumSq / input.length) * 5.5);
        this.callbacks.onLevelChange(this.inputLevel, this.outputLevel);
        if (this.isMuted) return;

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
      const silentGain = this.audioCtx.createGain();
      silentGain.gain.value = 0;
      processor.connect(silentGain);
      silentGain.connect(this.audioCtx.destination);
      this.fallbackProcessor = processor;
    }
  }

  private enqueuePcm24k(base64Pcm: string): void {
    if (!this.audioCtx) return;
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
      if (this.playbackSources.size === 0 && this.isRunning) {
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
        src.stop();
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
    this.isRunning = false;
    this.flushPlayback();

    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'end' }));
        }
        this.ws.close(1000, 'Stopped');
      } catch {
        // ignore
      }
      this.ws = null;
    }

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
