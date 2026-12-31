import React from 'react';
import type { User } from 'firebase/auth';
import {
  BookOpen,
  ChevronDown,
  Cpu,
  Download,
  Keyboard,
  KeyRound,
  LogOut,
  Plus,
  User as UserIcon,
  WifiOff,
} from 'lucide-react';

interface HeaderProps {
  lectureTitle: string;
  user: User | null;
  onOpenLibrary: () => void;
  onOpenUpload: () => void;
  onOpenShortcuts: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  showKeyButton: boolean;
  hasClientApiKey: boolean;
  isOfflineMode: boolean;
  localModelName: string;
  onOpenApiKey: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  lectureTitle,
  user,
  onOpenLibrary,
  onOpenUpload,
  onOpenShortcuts,
  onSignIn,
  onSignOut,
  canInstallPwa,
  onInstallPwa,
  showKeyButton,
  hasClientApiKey,
  isOfflineMode,
  localModelName,
  onOpenApiKey,
}) => {
  const shortLocalModel =
    localModelName.length > 18 ? `${localModelName.slice(0, 17)}…` : localModelName;

  return (
    <header className="top-header">
      <div className="header-left">
        <div className="brand-mark" aria-label="Lectura">
          <div className="brand-icon" aria-hidden="true">
            <div className="brand-bars">
              <span />
              <span />
              <span />
              <span />
            </div>
          </div>
          <span className="brand-name">Lectura</span>
        </div>

        <span className="header-divider" aria-hidden="true" />

        <button
          id="btn-open-library"
          type="button"
          className="lecture-picker-btn"
          onClick={onOpenLibrary}
          title="Switch lecture or open library (O)"
          aria-label={`Open lecture library (current: ${lectureTitle})`}
          aria-keyshortcuts="o"
          data-action="open-library"
        >
          <BookOpen size={15} style={{ flexShrink: 0, color: 'var(--accent)' }} />
          <span className="lecture-picker-title">{lectureTitle}</span>
          <ChevronDown size={14} style={{ flexShrink: 0, color: 'var(--text-muted)' }} />
        </button>
      </div>

      <div className="header-right">
        <button
          id="btn-open-shortcuts"
          type="button"
          className="btn btn-ghost btn-sm hide-mobile"
          onClick={onOpenShortcuts}
          aria-label="Keyboard shortcuts and automation controls"
          aria-keyshortcuts="?"
          data-action="open-shortcuts"
          title="Keyboard shortcuts & CDP controls (?)"
          style={{ minWidth: 34, padding: '0 8px' }}
        >
          <Keyboard size={15} />
        </button>

        {canInstallPwa && (
          <button
            id="btn-install-pwa"
            type="button"
            className="btn btn-secondary btn-sm hide-mobile"
            onClick={onInstallPwa}
            title="Install Lectura on your device"
            data-action="install-pwa"
          >
            <Download size={14} />
            <span>Install</span>
          </button>
        )}

        {isOfflineMode ? (
          <button
            id="btn-open-api-key"
            type="button"
            className="btn btn-sm header-icon-mobile btn-teal"
            onClick={onOpenApiKey}
            aria-label="Offline Local LLM settings"
            aria-keyshortcuts="p"
            data-action="open-ai-settings"
            title={
              localModelName
                ? `100% Offline Local LLM (${localModelName}) — click to configure or switch to Cloud AI (P)`
                : '100% Offline Local LLM — click to select a local model (P)'
            }
          >
            <WifiOff size={15} />
            <span className="hide-mobile">
              {shortLocalModel ? `Offline · ${shortLocalModel}` : 'Offline LLM'}
            </span>
          </button>
        ) : showKeyButton ? (
          <button
            id="btn-open-api-key"
            type="button"
            className={`btn btn-sm header-icon-mobile ${hasClientApiKey ? 'btn-secondary' : 'btn-teal'}`}
            onClick={onOpenApiKey}
            aria-label={hasClientApiKey ? 'Manage AI mode and Gemini API key' : 'Set AI mode or Gemini API key'}
            aria-keyshortcuts="p"
            data-action="open-ai-settings"
            title={
              hasClientApiKey
                ? 'Manage Gemini API key or switch to Offline Local LLM (P)'
                : 'Add Gemini API key or switch to Offline Local LLM (P)'
            }
          >
            <KeyRound size={15} />
            <span className="hide-mobile">{hasClientApiKey ? 'AI Settings' : 'Set AI Key'}</span>
          </button>
        ) : (
          <button
            id="btn-open-api-key"
            type="button"
            className="btn btn-secondary btn-sm header-icon-mobile"
            onClick={onOpenApiKey}
            aria-label="AI Mode settings"
            aria-keyshortcuts="p"
            data-action="open-ai-settings"
            title="AI Mode settings — using Cloud Gemini (default). Click to switch to Offline Local LLM (P)."
          >
            <Cpu size={15} />
            <span className="hide-mobile">AI Mode</span>
          </button>
        )}

        <button
          id="btn-open-upload"
          type="button"
          className="btn btn-secondary btn-sm header-icon-mobile"
          onClick={onOpenUpload}
          aria-label="Upload or import lecture"
          aria-keyshortcuts="u"
          data-action="open-upload"
          title={
            isOfflineMode
              ? 'Add local video/audio + transcript or import .lectura.zip bundle (U)'
              : 'Upload MP4 video, MP3 audio, podcast, or .lectura.zip bundle (U)'
          }
        >
          <Plus size={16} />
          <span className="hide-mobile">Upload / Import</span>
        </button>

        {!isOfflineMode &&
          (user ? (
            <div className="user-pill">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Account'}
                  className="user-avatar"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="user-avatar">
                  {(user.displayName || user.email || 'U')[0].toUpperCase()}
                </span>
              )}
              <span className="hide-mobile">{user.displayName?.split(' ')[0] || 'Synced'}</span>
              <button
                id="btn-sign-out"
                type="button"
                className="btn-ghost"
                onClick={onSignOut}
                title="Sign out"
                aria-label="Sign out"
                data-action="sign-out"
                style={{ display: 'grid', placeItems: 'center', width: 26, height: 26, borderRadius: '50%' }}
              >
                <LogOut size={14} />
              </button>
            </div>
          ) : (
            <button
              id="btn-sign-in"
              type="button"
              className="btn btn-primary btn-sm header-signin-btn"
              onClick={onSignIn}
              data-action="sign-in"
            >
              <UserIcon size={14} />
              <span>Sign in</span>
            </button>
          ))}
      </div>
    </header>
  );
};
