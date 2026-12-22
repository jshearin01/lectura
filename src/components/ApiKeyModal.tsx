import React, { useState } from 'react';
import { ExternalLink, KeyRound, ShieldCheck, Trash2, X } from 'lucide-react';

interface ApiKeyModalProps {
  isOpen: boolean;
  currentKey: string;
  serverAiConfigured: boolean;
  onClose: () => void;
  onSaveKey: (key: string) => void;
  onClearKey: () => void;
}

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({
  isOpen,
  currentKey,
  serverAiConfigured,
  onClose,
  onSaveKey,
  onClearKey,
}) => {
  const [draft, setDraft] = useState(currentKey);

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Gemini API Key settings">
      <div className="modal-panel" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <KeyRound size={20} style={{ color: 'var(--accent)' }} />
            <span>AI Voice &amp; Tutor Key</span>
          </h2>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close settings">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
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
                <strong>AI Tutor is already active on this server.</strong> You don&apos;t need to enter a personal API key.
              </div>
            </div>
          ) : (
            <>
              <p style={{ margin: 0, fontSize: '0.87rem', lineHeight: 1.55, color: 'var(--text-secondary)' }}>
                Paste your free <strong>Gemini API key</strong> to activate Live Voice conversations, Voice &amp; Text tutoring, and MP3 auto-transcription. Your key is stored only in this browser on your device—never saved to any database.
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
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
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
        </div>

        <div className="modal-footer">
          {!serverAiConfigured && currentKey && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ marginRight: 'auto', color: 'var(--danger)' }}
              onClick={() => {
                setDraft('');
                onClearKey();
                onClose();
              }}
            >
              <Trash2 size={14} />
              <span>Clear Key</span>
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
          {!serverAiConfigured && (
            <button
              id="btn-save-api-key"
              type="button"
              className="btn btn-primary"
              disabled={draft.trim().length < 10}
              onClick={() => {
                onSaveKey(draft.trim());
                onClose();
              }}
            >
              Save on This Device
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
