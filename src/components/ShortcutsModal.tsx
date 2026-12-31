import React from 'react';
import { Keyboard, Terminal, X } from 'lucide-react';
import { LECTURA_SHORTCUTS, type ShortcutCategory } from '../lib/agentBridge';

interface ShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const CATEGORIES: ShortcutCategory[] = [
  'Playback',
  'AI Tutor',
  'Transcript & Layout',
  'Navigation',
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts and automation controls"
      data-modal="shortcuts"
    >
      <div
        className="modal-panel shortcuts-modal-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Keyboard size={18} style={{ color: 'var(--accent)' }} />
            <h2 className="modal-title" style={{ fontSize: '1.12rem' }}>
              Keyboard Shortcuts &amp; Controls
            </h2>
          </div>
          <button
            id="btn-close-shortcuts"
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            aria-keyshortcuts="Escape"
            data-action="close-shortcuts"
          >
            <X size={19} />
          </button>
        </div>

        <div className="modal-body shortcuts-modal-body">
          <div className="shortcuts-grid">
            {CATEGORIES.map((category) => {
              const items = LECTURA_SHORTCUTS.filter((s) => s.category === category);
              return (
                <section key={category} className="shortcuts-section" aria-label={`${category} shortcuts`}>
                  <h3 className="shortcuts-section-title">{category}</h3>
                  <ul className="shortcuts-list">
                    {items.map((item) => (
                      <li key={item.id} className="shortcut-row">
                        <div className="shortcut-copy">
                          <span className="shortcut-label">{item.label}</span>
                          <span className="shortcut-desc">{item.description}</span>
                        </div>
                        <div className="shortcut-keys" aria-label={`Keys: ${item.keys.join(' or ')}`}>
                          {item.keys.map((k, idx) => (
                            <React.Fragment key={k}>
                              {idx > 0 && <span className="shortcut-or">/</span>}
                              <kbd className="shortcut-kbd">{k}</kbd>
                            </React.Fragment>
                          ))}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>

          <div className="shortcuts-cdp-note">
            <Terminal size={14} style={{ flexShrink: 0, color: 'var(--teal)' }} />
            <span>
              <strong>CDP / Agent Automation:</strong> Every button exposes stable{' '}
              <code>data-action</code> + <code>aria-keyshortcuts</code> attributes, and{' '}
              <code>window.__LECTURA__</code> exposes <code>getState()</code>,{' '}
              <code>listActions()</code>, <code>dispatch(action, payload)</code>,{' '}
              <code>click(actionOrSelector)</code>, and <code>waitForIdle()</code>.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
