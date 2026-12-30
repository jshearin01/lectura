import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Cpu,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import type { AiProviderMode, AiSettings, LocalContextBudget } from '../types';
import {
  LOCAL_LLM_PRESETS,
  testLocalLlmConnection,
  type LocalModelDiscoveryResult,
} from '../lib/localLlmClient';

interface ApiKeyModalProps {
  isOpen: boolean;
  aiSettings: AiSettings;
  currentKey: string;
  serverAiConfigured: boolean;
  localLlmProxyAvailable: boolean;
  onClose: () => void;
  onSaveKey: (key: string) => void;
  onClearKey: () => void;
  onSaveAiSettings: (settings: AiSettings) => void;
}

const CONTEXT_BUDGET_OPTIONS: Array<{ value: LocalContextBudget; label: string }> = [
  { value: 'compact', label: 'Compact (~10K chars · 4K–8K context models)' },
  { value: 'balanced', label: 'Balanced (~24K chars · 8K–16K context · Recommended)' },
  { value: 'large', label: 'Large (~64K chars · 32K+ context models)' },
  { value: 'full', label: 'Full Transcript (128K+ context models)' },
];

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({
  isOpen,
  aiSettings,
  currentKey,
  serverAiConfigured,
  localLlmProxyAvailable,
  onClose,
  onSaveKey,
  onClearKey,
  onSaveAiSettings,
}) => {
  const [provider, setProvider] = useState<AiProviderMode>(aiSettings.provider);
  const [keyDraft, setKeyDraft] = useState(currentKey);

  // Local LLM form drafts
  const [baseUrl, setBaseUrl] = useState(aiSettings.local.baseUrl);
  const [model, setModel] = useState(aiSettings.local.model);
  const [localApiKey, setLocalApiKey] = useState(aiSettings.local.apiKey);
  const [contextBudget, setContextBudget] = useState<LocalContextBudget>(
    aiSettings.local.contextBudget
  );
  const [sttBaseUrl, setSttBaseUrl] = useState(aiSettings.local.sttBaseUrl);
  const [sttModel, setSttModel] = useState(aiSettings.local.sttModel);
  const [showAdvanced, setShowAdvanced] = useState(
    Boolean(aiSettings.local.apiKey || aiSettings.local.sttBaseUrl)
  );

  // Local LLM model discovery state
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<LocalModelDiscoveryResult | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setProvider(aiSettings.provider);
    setKeyDraft(currentKey);
    setBaseUrl(aiSettings.local.baseUrl);
    setModel(aiSettings.local.model);
    setLocalApiKey(aiSettings.local.apiKey);
    setContextBudget(aiSettings.local.contextBudget);
    setSttBaseUrl(aiSettings.local.sttBaseUrl);
    setSttModel(aiSettings.local.sttModel || 'whisper-1');
    setShowAdvanced(Boolean(aiSettings.local.apiKey || aiSettings.local.sttBaseUrl));
    setTestResult(null);
  }, [isOpen, aiSettings, currentKey]);

  if (!isOpen) return null;

  const handleTestConnection = async (overrideUrl?: string) => {
    const targetUrl = (overrideUrl ?? baseUrl).trim();
    if (!targetUrl) return;
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await testLocalLlmConnection(
        { baseUrl: targetUrl, apiKey: localApiKey.trim() },
        localLlmProxyAvailable
      );
      setTestResult(res);
      if (res.ok && res.models.length > 0 && !model.trim()) {
        setModel(res.models[0]);
      }
    } finally {
      setIsTesting(false);
    }
  };

  const handleApplyCloud = () => {
    const trimmedKey = keyDraft.trim();
    if (!serverAiConfigured && trimmedKey.length >= 10 && trimmedKey !== currentKey) {
      onSaveKey(trimmedKey);
    }
    onSaveAiSettings({
      provider: 'gemini',
      local: {
        baseUrl: baseUrl.trim() || 'http://localhost:11434/v1',
        model: model.trim(),
        apiKey: localApiKey.trim(),
        contextBudget,
        sttBaseUrl: sttBaseUrl.trim(),
        sttModel: sttModel.trim() || 'whisper-1',
      },
    });
    onClose();
  };

  const handleApplyLocal = () => {
    onSaveAiSettings({
      provider: 'local',
      local: {
        baseUrl: baseUrl.trim() || 'http://localhost:11434/v1',
        model: model.trim(),
        apiKey: localApiKey.trim(),
        contextBudget,
        sttBaseUrl: sttBaseUrl.trim(),
        sttModel: sttModel.trim() || 'whisper-1',
      },
    });
    onClose();
  };

  const canSaveCloud =
    aiSettings.provider === 'local' ||
    serverAiConfigured ||
    keyDraft.trim().length >= 10;

  const canSaveLocal = Boolean(baseUrl.trim() && model.trim());

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="AI Mode and Model Settings"
    >
      <div
        className="modal-panel"
        style={{ maxWidth: 560 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {provider === 'local' ? (
              <WifiOff size={20} style={{ color: 'var(--teal)' }} />
            ) : (
              <KeyRound size={20} style={{ color: 'var(--accent)' }} />
            )}
            <span>AI Mode &amp; Settings</span>
          </h2>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          {/* Provider Mode Selector */}
          <div className="ai-mode-grid" role="radiogroup" aria-label="AI Provider Mode">
            <button
              id="btn-ai-mode-gemini"
              type="button"
              role="radio"
              aria-checked={provider === 'gemini'}
              className={`ai-mode-card ${provider === 'gemini' ? 'active' : ''}`}
              onClick={() => setProvider('gemini')}
            >
              <div className="ai-mode-card-head">
                <Cloud size={16} style={{ color: 'var(--accent)' }} />
                <span className="ai-mode-card-title">Cloud AI (Gemini)</span>
                <span className="mono-badge" style={{ marginLeft: 'auto' }}>
                  Default
                </span>
              </div>
              <p className="ai-mode-card-desc">
                Live voice-to-voice, TTS, Web Search, auto-transcription &amp; cloud sync.
              </p>
            </button>

            <button
              id="btn-ai-mode-local"
              type="button"
              role="radio"
              aria-checked={provider === 'local'}
              className={`ai-mode-card local ${provider === 'local' ? 'active' : ''}`}
              onClick={() => setProvider('local')}
            >
              <div className="ai-mode-card-head">
                <Cpu size={16} style={{ color: 'var(--teal)' }} />
                <span className="ai-mode-card-title">Local LLM (Offline)</span>
                <span className="mono-badge" style={{ marginLeft: 'auto' }}>
                  Text Only
                </span>
              </div>
              <p className="ai-mode-card-desc">
                100% offline text chat via Ollama, LM Studio, or llama.cpp. Zero cloud calls.
              </p>
            </button>
          </div>

          {provider === 'gemini' ? (
            <>
              {serverAiConfigured ? (
                <div
                  style={{
                    padding: 14,
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--teal-soft)',
                    color: 'var(--teal)',
                    fontSize: '0.86rem',
                    display: 'flex',
                    gap: 10,
                    alignItems: 'flex-start',
                  }}
                >
                  <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>
                    <strong>Cloud AI Tutor is already active on this server.</strong> You
                    don&apos;t need to enter a personal API key.
                  </div>
                </div>
              ) : (
                <>
                  <p
                    style={{
                      margin: 0,
                      fontSize: '0.87rem',
                      lineHeight: 1.55,
                      color: 'var(--text-secondary)',
                    }}
                  >
                    Paste your free <strong>Gemini API key</strong> to activate Live Voice
                    conversations, Voice &amp; Text tutoring, and MP3 auto-transcription. Your key
                    is stored only in this browser on your device—never saved to any database.
                  </p>

                  <div>
                    <label className="field-label" htmlFor="input-gemini-key">
                      Gemini API Key
                    </label>
                    <input
                      id="input-gemini-key"
                      className="field-input"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="AIza..."
                      value={keyDraft}
                      onChange={(e) => setKeyDraft(e.target.value)}
                    />
                  </div>

                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: '0.83rem',
                      fontWeight: 600,
                      color: 'var(--accent)',
                      textDecoration: 'none',
                    }}
                  >
                    <span>Get a free Gemini API key in Google AI Studio</span>
                    <ExternalLink size={14} />
                  </a>
                </>
              )}
            </>
          ) : (
            <>
              <div className="offline-guarantee-box">
                <WifiOff size={16} style={{ flexShrink: 0, marginTop: 2, color: 'var(--teal)' }} />
                <div>
                  <strong>100% Offline Text Mode:</strong> Disables Gemini API, Live Voice, voice
                  input/TTS, Web Search, and Firebase cloud sync. Your lectures, transcripts, and
                  Q&amp;A bookmarks stay strictly on this device.
                </div>
              </div>

              {/* Quick Presets */}
              <div>
                <span className="field-label">Quick Presets</span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {LOCAL_LLM_PRESETS.map((preset) => {
                    const isActive =
                      baseUrl.trim().replace(/\/+$/, '') === preset.baseUrl;
                    return (
                      <button
                        key={preset.id}
                        id={`btn-preset-${preset.id}`}
                        type="button"
                        className={`btn btn-sm ${isActive ? 'btn-teal' : 'btn-secondary'}`}
                        style={{ minHeight: 32, fontSize: '0.8rem', padding: '0 11px' }}
                        onClick={() => {
                          setBaseUrl(preset.baseUrl);
                          setTestResult(null);
                        }}
                        title={preset.hint}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Local Server URL + Test */}
              <div>
                <label className="field-label" htmlFor="input-local-base-url">
                  Local LLM Server URL (OpenAI-compatible)
                </label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    id="input-local-base-url"
                    className="field-input"
                    type="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="http://localhost:11434/v1"
                    value={baseUrl}
                    onChange={(e) => {
                      setBaseUrl(e.target.value);
                      setTestResult(null);
                    }}
                  />
                  <button
                    id="btn-test-local-llm"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ flexShrink: 0, minHeight: 42, padding: '0 12px' }}
                    disabled={isTesting || !baseUrl.trim()}
                    onClick={() => void handleTestConnection()}
                  >
                    {isTesting ? (
                      <Loader2 size={14} className="spin" />
                    ) : (
                      <RefreshCw size={14} />
                    )}
                    <span>{isTesting ? 'Checking...' : 'Load Models'}</span>
                  </button>
                </div>
              </div>

              {/* Connection Test Feedback */}
              {testResult && (
                <div
                  className={testResult.ok ? 'local-status-ok' : 'error-inline'}
                  role="status"
                >
                  {testResult.ok ? (
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                      <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                      <div>
                        <strong>
                          Connected to {testResult.detectedBackend}
                          {testResult.models.length > 0
                            ? ` · ${testResult.models.length} ${
                                testResult.models.length === 1 ? 'model' : 'models'
                              } available`
                            : ' · no models loaded yet'}
                        </strong>
                        {testResult.models.length === 0 && (
                          <div style={{ fontSize: '0.79rem', marginTop: 3 }}>
                            Pull or load a model first (for example: <code>ollama pull llama3.2</code>) or type its exact name below.
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <div style={{ fontWeight: 600 }}>{testResult.error}</div>
                      {testResult.corsHint && (
                        <div style={{ fontSize: '0.78rem', marginTop: 5, lineHeight: 1.45 }}>
                          {testResult.corsHint}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Model Picker & Input */}
              <div>
                <label className="field-label" htmlFor="input-local-model">
                  Model Name
                </label>
                {testResult?.ok && testResult.models.length > 0 && (
                  <select
                    id="select-local-model"
                    className="field-input"
                    style={{ marginBottom: 8 }}
                    value={testResult.models.includes(model) ? model : ''}
                    onChange={(e) => {
                      if (e.target.value) setModel(e.target.value);
                    }}
                    aria-label="Choose a detected local model"
                  >
                    <option value="">-- Choose a detected model --</option>
                    {testResult.models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  id="input-local-model"
                  className="field-input"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="e.g. llama3.2, gemma3:12b, qwen2.5:7b"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                />
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: 4 }}>
                  Video lectures: vision models (Gemma 3, Qwen2.5-VL, LLaVA) can read paused slides; text-only models automatically fall back to the transcript.
                </div>
              </div>

              {/* Transcript Context Window */}
              <div>
                <label className="field-label" htmlFor="select-local-context">
                  Transcript Context Window
                </label>
                <select
                  id="select-local-context"
                  className="field-input"
                  value={contextBudget}
                  onChange={(e) => setContextBudget(e.target.value as LocalContextBudget)}
                >
                  {CONTEXT_BUDGET_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Advanced: Optional Local API Key & Optional Local Whisper Server */}
              <div className="local-advanced-box">
                <button
                  type="button"
                  className="local-advanced-toggle"
                  onClick={() => setShowAdvanced((v) => !v)}
                  aria-expanded={showAdvanced}
                >
                  {showAdvanced ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  <span>Advanced (Optional API Key &amp; Local Whisper Transcription)</span>
                </button>

                {showAdvanced && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
                    <div>
                      <label className="field-label" htmlFor="input-local-api-key">
                        Local Server API Key (optional)
                      </label>
                      <input
                        id="input-local-api-key"
                        className="field-input"
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="Leave blank for Ollama / LM Studio"
                        value={localApiKey}
                        onChange={(e) => setLocalApiKey(e.target.value)}
                      />
                    </div>

                    <div className="form-grid-2">
                      <div>
                        <label className="field-label" htmlFor="input-local-stt-url">
                          Local Whisper URL (optional)
                        </label>
                        <input
                          id="input-local-stt-url"
                          className="field-input"
                          type="url"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="http://localhost:8000/v1"
                          value={sttBaseUrl}
                          onChange={(e) => setSttBaseUrl(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="field-label" htmlFor="input-local-stt-model">
                          Whisper Model
                        </label>
                        <input
                          id="input-local-stt-model"
                          className="field-input"
                          type="text"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="whisper-1"
                          value={sttModel}
                          onChange={(e) => setSttModel(e.target.value)}
                        />
                      </div>
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                      Optional: connect an OpenAI-compatible local Whisper server (such as{' '}
                      <code>speaches</code>, <code>faster-whisper-server</code>, or{' '}
                      <code>whisper.cpp</code>) to auto-transcribe audio offline. Without it, attach
                      any <code>.srt</code>, <code>.vtt</code>, <code>.txt</code>, or{' '}
                      <code>.json</code> transcript offline.
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        <div className="modal-footer">
          {provider === 'gemini' && !serverAiConfigured && currentKey && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ marginRight: 'auto', color: 'var(--danger)' }}
              onClick={() => {
                setKeyDraft('');
                onClearKey();
                onClose();
              }}
            >
              <Trash2 size={14} />
              <span>Clear Key</span>
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          {provider === 'gemini' ? (
            <button
              id="btn-save-api-key"
              type="button"
              className="btn btn-primary"
              disabled={!canSaveCloud}
              onClick={handleApplyCloud}
            >
              {aiSettings.provider === 'local'
                ? 'Switch to Cloud AI (Default)'
                : serverAiConfigured
                  ? 'Done'
                  : 'Save on This Device'}
            </button>
          ) : (
            <button
              id="btn-save-local-llm"
              type="button"
              className="btn btn-teal"
              disabled={!canSaveLocal}
              onClick={handleApplyLocal}
            >
              {aiSettings.provider === 'local'
                ? 'Save Offline Settings'
                : 'Use 100% Offline Mode'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
