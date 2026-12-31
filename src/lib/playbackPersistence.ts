import type { InteractionMode, SpoilerMode, TutorStyle } from '../types';

const STORAGE_KEY = 'lectura_playback_state_v1';
const IOS_TIP_KEY = 'lectura_ios_tip_dismissed';

export interface PersistedPlaybackState {
  lectureId: string;
  currentTimeSec: number;
  playbackRate: number;
  wasPlaying: boolean;
  spoilerMode: SpoilerMode;
  tutorStyle: TutorStyle;
  interactionMode: InteractionMode;
  webSearchEnabled: boolean;
  includeVideoFrame: boolean;
  transcriptCollapsed: boolean;
  tutorVoiceEnabled: boolean;
  tutorPanelWidthPx: number | null;
  positionsByLecture: Record<string, number>;
  updatedAt: number;
}

const DEFAULT_STATE: PersistedPlaybackState = {
  lectureId: 'demo-attention-lecture',
  currentTimeSec: 0,
  playbackRate: 1,
  wasPlaying: false,
  spoilerMode: 'no-spoilers',
  tutorStyle: 'concise',
  interactionMode: 'live',
  webSearchEnabled: false,
  includeVideoFrame: true,
  transcriptCollapsed: false,
  tutorVoiceEnabled: true,
  tutorPanelWidthPx: null,
  positionsByLecture: {},
  updatedAt: 0,
};

export function loadPersistedPlayback(): PersistedPlaybackState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw) as Partial<PersistedPlaybackState>;
    return {
      lectureId: typeof parsed.lectureId === 'string' && parsed.lectureId ? parsed.lectureId : DEFAULT_STATE.lectureId,
      currentTimeSec: Number.isFinite(parsed.currentTimeSec) ? Math.max(0, Number(parsed.currentTimeSec)) : 0,
      playbackRate:
        typeof parsed.playbackRate === 'number' && parsed.playbackRate >= 0.5 && parsed.playbackRate <= 3
          ? parsed.playbackRate
          : 1,
      wasPlaying: Boolean(parsed.wasPlaying),
      spoilerMode: parsed.spoilerMode === 'full-context' ? 'full-context' : 'no-spoilers',
      tutorStyle:
        parsed.tutorStyle === 'socratic' || parsed.tutorStyle === 'deep-dive' ? parsed.tutorStyle : 'concise',
      interactionMode: parsed.interactionMode === 'chat' ? 'chat' : 'live',
      webSearchEnabled: Boolean(parsed.webSearchEnabled),
      includeVideoFrame: typeof parsed.includeVideoFrame === 'boolean' ? parsed.includeVideoFrame : true,
      transcriptCollapsed: Boolean(parsed.transcriptCollapsed),
      tutorVoiceEnabled: typeof parsed.tutorVoiceEnabled === 'boolean' ? parsed.tutorVoiceEnabled : true,
      tutorPanelWidthPx:
        typeof parsed.tutorPanelWidthPx === 'number' &&
        Number.isFinite(parsed.tutorPanelWidthPx) &&
        parsed.tutorPanelWidthPx >= 350 &&
        parsed.tutorPanelWidthPx <= 2400
          ? Math.round(parsed.tutorPanelWidthPx)
          : null,
      positionsByLecture:
        parsed.positionsByLecture && typeof parsed.positionsByLecture === 'object'
          ? parsed.positionsByLecture
          : {},
      updatedAt: Number.isFinite(parsed.updatedAt) ? Number(parsed.updatedAt) : 0,
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function savePersistedPlayback(state: PersistedPlaybackState): void {
  try {
    // Keep position map bounded to the 40 most recent lectures
    const keys = Object.keys(state.positionsByLecture);
    let trimmedPositions = state.positionsByLecture;
    if (keys.length > 40) {
      trimmedPositions = {};
      for (const k of keys.slice(-40)) {
        trimmedPositions[k] = state.positionsByLecture[k];
      }
    }
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...state,
        positionsByLecture: trimmedPositions,
        updatedAt: Date.now(),
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

export function isIosInstallTipDismissed(): boolean {
  try {
    return window.localStorage.getItem(IOS_TIP_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissIosInstallTip(): void {
  try {
    window.localStorage.setItem(IOS_TIP_KEY, '1');
  } catch {
    // ignore
  }
}
