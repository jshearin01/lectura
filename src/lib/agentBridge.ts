import type { InteractionMode, QaMessage, SpoilerMode, TutorStyle } from '../types';

export type ShortcutCategory = 'Playback' | 'AI Tutor' | 'Transcript & Layout' | 'Navigation';

export interface ShortcutSpec {
  id: string;
  action: string;
  category: ShortcutCategory;
  keys: string[];
  ariaKeyShortcuts: string;
  label: string;
  description: string;
  selector?: string;
}

export interface AgentActionSpec {
  name: string;
  category: ShortcutCategory;
  description: string;
  hotkey?: string;
  selector?: string;
  params?: string;
}

export interface LecturaStateSnapshot {
  version: string;
  ready: boolean;
  lecture: {
    id: string;
    title: string;
    speaker: string;
    isVideo: boolean;
    durationSec: number;
    sentenceCount: number;
    hasMedia: boolean;
  } | null;
  playback: {
    isPlaying: boolean;
    currentTimeSec: number;
    durationSec: number;
    playbackRate: number;
    muted: boolean;
    currentSentenceIndex: number;
    currentSentenceText: string;
    isFullscreen: boolean;
    isFullscreenTutorOpen: boolean;
  };
  tutor: {
    interactionMode: InteractionMode;
    panelTab: 'active' | 'history';
    spoilerMode: SpoilerMode;
    tutorStyle: TutorStyle;
    webSearchEnabled: boolean;
    tutorVoiceEnabled: boolean;
    includeVideoFrame: boolean;
    isOfflineMode: boolean;
    localModel: string;
    isLiveActive: boolean;
    liveStatus: string;
    liveMuted: boolean;
    isSendingChat: boolean;
    speakingMsgId: string | null;
    activeThreadId: string | null;
    activeThreadSaved: boolean;
    messageCount: number;
    threadCount: number;
    messages: Array<{ id: string; role: QaMessage['role']; text: string; mode: InteractionMode }>;
    tutorPanelWidthPx: number | null;
    isTutorResized: boolean;
  };
  ui: {
    activeModal: 'library' | 'upload' | 'api-key' | 'export' | 'shortcuts' | null;
    mobileView: 'transcript' | 'tutor';
    transcriptCollapsed: boolean;
    autoFollow: boolean;
    transcriptSearch: string;
    isSignedIn: boolean;
  };
  lectures: Array<{
    id: string;
    title: string;
    speaker: string;
    sentenceCount: number;
    isDemo: boolean;
  }>;
  threads: Array<{
    id: string;
    title: string;
    anchorTimeSec: number;
    anchorSentenceIndex: number;
    messageCount: number;
  }>;
}

export interface LecturaActionResult {
  ok: boolean;
  action: string;
  error?: string;
  data?: unknown;
  state: LecturaStateSnapshot;
}

export type LecturaActionHandler = (payload?: Record<string, unknown>) => unknown | Promise<unknown>;

export interface LecturaAgentBridge {
  version: string;
  getState: () => LecturaStateSnapshot;
  listShortcuts: () => ShortcutSpec[];
  listActions: () => AgentActionSpec[];
  dispatch: (action: string, payload?: Record<string, unknown>) => Promise<LecturaActionResult>;
  actions: Record<string, (payload?: Record<string, unknown>) => Promise<LecturaActionResult>>;
  click: (actionOrSelector: string) => Promise<LecturaActionResult>;
  waitForIdle: (timeoutMs?: number) => Promise<LecturaStateSnapshot>;
}

export const LECTURA_SHORTCUTS: ShortcutSpec[] = [
  // Playback
  {
    id: 'play-pause',
    action: 'togglePlay',
    category: 'Playback',
    keys: ['Space', 'K'],
    ariaKeyShortcuts: 'Space k',
    label: 'Play / Pause',
    description: 'Toggle lecture audio or video playback',
    selector: '[data-action="toggle-play"]',
  },
  {
    id: 'skip-back',
    action: 'skip',
    category: 'Playback',
    keys: ['←', 'J'],
    ariaKeyShortcuts: 'ArrowLeft j',
    label: 'Rewind 10s (Shift: 30s)',
    description: 'Skip backward 10 seconds (hold Shift for 30s)',
    selector: '[data-action="skip-back"]',
  },
  {
    id: 'skip-forward',
    action: 'skip',
    category: 'Playback',
    keys: ['→', 'L'],
    ariaKeyShortcuts: 'ArrowRight l',
    label: 'Forward 10s (Shift: 30s)',
    description: 'Skip forward 10 seconds (hold Shift for 30s)',
    selector: '[data-action="skip-forward"]',
  },
  {
    id: 'prev-sentence',
    action: 'prevSentence',
    category: 'Playback',
    keys: [',', '['],
    ariaKeyShortcuts: ', [',
    label: 'Previous sentence',
    description: 'Jump to the previous transcript sentence',
  },
  {
    id: 'next-sentence',
    action: 'nextSentence',
    category: 'Playback',
    keys: ['.', ']'],
    ariaKeyShortcuts: '. ]',
    label: 'Next sentence',
    description: 'Jump to the next transcript sentence',
  },
  {
    id: 'speed-preset',
    action: 'setSpeed',
    category: 'Playback',
    keys: ['0–5'],
    ariaKeyShortcuts: '0 1 2 3 4 5',
    label: 'Playback speed presets',
    description: '0=0.75x, 1=1x, 2=1.25x, 3=1.5x, 4=1.75x, 5=2x',
    selector: '[data-action="cycle-speed"]',
  },
  {
    id: 'cycle-speed',
    action: 'cycleSpeed',
    category: 'Playback',
    keys: ['R'],
    ariaKeyShortcuts: 'r',
    label: 'Cycle playback speed',
    description: 'Step through playback speeds (0.75x to 2x)',
    selector: '[data-action="cycle-speed"]',
  },
  {
    id: 'toggle-mute',
    action: 'toggleMute',
    category: 'Playback',
    keys: ['M'],
    ariaKeyShortcuts: 'm',
    label: 'Mute / Unmute lecture',
    description: 'Mute or unmute the lecture player',
    selector: '[data-action="toggle-mute"]',
  },
  {
    id: 'toggle-fullscreen',
    action: 'toggleFullscreen',
    category: 'Playback',
    keys: ['F'],
    ariaKeyShortcuts: 'f',
    label: 'Toggle fullscreen (video)',
    description: 'Enter or exit fullscreen video mode',
    selector: '[data-action="toggle-fullscreen"]',
  },

  // AI Tutor
  {
    id: 'pause-and-ask',
    action: 'pauseAndAsk',
    category: 'AI Tutor',
    keys: ['I'],
    ariaKeyShortcuts: 'i',
    label: 'Pause & Ask AI',
    description: 'Pause lecture at current sentence and open/focus the AI tutor',
    selector: '[data-action="pause-and-ask"]',
  },
  {
    id: 'focus-composer',
    action: 'focusComposer',
    category: 'AI Tutor',
    keys: ['C'],
    ariaKeyShortcuts: 'c',
    label: 'Focus tutor input',
    description: 'Jump focus directly into the tutor question box',
    selector: '[data-action="tutor-input"]',
  },
  {
    id: 'resume-lecture',
    action: 'resumeLecture',
    category: 'AI Tutor',
    keys: ['Shift+R'],
    ariaKeyShortcuts: 'Shift+R',
    label: 'Done & Resume lecture',
    description: 'Stop tutor audio/live call and resume playback',
    selector: '[data-action="resume-lecture"]',
  },
  {
    id: 'toggle-voice',
    action: 'toggleTutorVoice',
    category: 'AI Tutor',
    keys: ['V'],
    ariaKeyShortcuts: 'v',
    label: 'Toggle Tutor Voice On/Off',
    description: 'Enable or disable tutor speech output and Live Voice',
    selector: '[data-action="toggle-tutor-voice"]',
  },
  {
    id: 'toggle-spoilers',
    action: 'toggleSpoilerMode',
    category: 'AI Tutor',
    keys: ['S'],
    ariaKeyShortcuts: 's',
    label: 'Toggle No Spoilers / Full Context',
    description: 'Switch between spoiler-free and full-lecture context',
    selector: '[data-action="spoiler-no-spoilers"]',
  },
  {
    id: 'cycle-style',
    action: 'cycleTutorStyle',
    category: 'AI Tutor',
    keys: ['T'],
    ariaKeyShortcuts: 't',
    label: 'Cycle Tutor Style',
    description: 'Switch between Concise, Socratic, and Deep Dive',
    selector: '[data-action="style-concise"]',
  },
  {
    id: 'toggle-web-search',
    action: 'toggleWebSearch',
    category: 'AI Tutor',
    keys: ['W'],
    ariaKeyShortcuts: 'w',
    label: 'Toggle Web Search',
    description: 'Turn live Google Search grounding on or off',
    selector: '[data-action="toggle-web-search"]',
  },
  {
    id: 'toggle-screen-frame',
    action: 'toggleIncludeVideoFrame',
    category: 'AI Tutor',
    keys: ['G'],
    ariaKeyShortcuts: 'g',
    label: 'Toggle Screen Frame Sharing',
    description: 'Include or omit paused video frame in tutor context',
    selector: '[data-action="toggle-video-frame"]',
  },
  {
    id: 'refresh-screen-frame',
    action: 'refreshVideoFrame',
    category: 'AI Tutor',
    keys: ['Shift+G'],
    ariaKeyShortcuts: 'Shift+G',
    label: 'Refresh Video Frame',
    description: 'Re-capture the current video frame for the tutor',
    selector: '[data-action="refresh-video-frame"]',
  },
  {
    id: 'mode-live',
    action: 'setInteractionMode',
    category: 'AI Tutor',
    keys: ['Alt+1'],
    ariaKeyShortcuts: 'Alt+1',
    label: 'Live Voice tab',
    description: 'Switch tutor to Live Voice tab',
    selector: '[data-action="mode-live"]',
  },
  {
    id: 'mode-chat',
    action: 'setInteractionMode',
    category: 'AI Tutor',
    keys: ['Alt+2'],
    ariaKeyShortcuts: 'Alt+2',
    label: 'Voice & Text / Chat tab',
    description: 'Switch tutor to turn-based text/voice chat',
    selector: '[data-action="mode-chat"]',
  },
  {
    id: 'tab-history',
    action: 'toggleTutorHistory',
    category: 'AI Tutor',
    keys: ['Alt+3'],
    ariaKeyShortcuts: 'Alt+3',
    label: 'Q&A History tab',
    description: 'Toggle saved Q&A markers tab',
    selector: '[data-action="tab-history"]',
  },
  {
    id: 'new-thread',
    action: 'startNewThread',
    category: 'AI Tutor',
    keys: ['N'],
    ariaKeyShortcuts: 'n',
    label: 'New Q&A thread',
    description: 'Start a fresh Q&A thread anchored to this sentence',
    selector: '[data-action="new-thread"]',
  },
  {
    id: 'save-thread',
    action: 'saveThread',
    category: 'AI Tutor',
    keys: ['Shift+B'],
    ariaKeyShortcuts: 'Shift+B',
    label: 'Save Q&A marker',
    description: 'Bookmark the current Q&A thread to the timeline',
    selector: '[data-action="save-thread"]',
  },
  {
    id: 'stop-audio',
    action: 'stopAudio',
    category: 'AI Tutor',
    keys: ['X'],
    ariaKeyShortcuts: 'x',
    label: 'Stop tutor audio / Live Voice',
    description: 'Immediately stop any playing TTS audio or active Live Voice call',
    selector: '[data-action="stop-tts"]',
  },

  // Transcript & Layout
  {
    id: 'search-transcript',
    action: 'focusTranscriptSearch',
    category: 'Transcript & Layout',
    keys: ['/'],
    ariaKeyShortcuts: '/',
    label: 'Search transcript',
    description: 'Focus the transcript search input',
    selector: '[data-action="transcript-search"]',
  },
  {
    id: 'toggle-autoscroll',
    action: 'toggleAutoScroll',
    category: 'Transcript & Layout',
    keys: ['A'],
    ariaKeyShortcuts: 'a',
    label: 'Toggle Auto-scroll',
    description: 'Toggle automatic transcript centering during playback',
    selector: '[data-action="toggle-autofollow"]',
  },
  {
    id: 'toggle-transcript',
    action: 'toggleTranscriptCollapsed',
    category: 'Transcript & Layout',
    keys: ['H'],
    ariaKeyShortcuts: 'h',
    label: 'Hide / Show transcript (video)',
    description: 'Collapse or expand the transcript below the video player',
    selector: '[data-action="toggle-transcript"]',
  },
  {
    id: 'expand-tutor',
    action: 'expandTutorPanel',
    category: 'Transcript & Layout',
    keys: ['='],
    ariaKeyShortcuts: '=',
    label: 'Expand tutor panel',
    description: 'Make the AI tutor panel wider to the left',
    selector: '[data-action="resize-tutor-handle"]',
  },
  {
    id: 'shrink-tutor',
    action: 'shrinkTutorPanel',
    category: 'Transcript & Layout',
    keys: ['-'],
    ariaKeyShortcuts: '-',
    label: 'Shrink tutor panel',
    description: 'Narrow the AI tutor panel back toward default width',
    selector: '[data-action="resize-tutor-handle"]',
  },
  {
    id: 'reset-tutor-width',
    action: 'resetTutorWidth',
    category: 'Transcript & Layout',
    keys: ['Shift+0'],
    ariaKeyShortcuts: 'Shift+0',
    label: 'Reset tutor panel width',
    description: 'Restore tutor panel to default width',
    selector: '[data-action="reset-tutor-width"]',
  },

  // Navigation & Modals
  {
    id: 'open-library',
    action: 'openLibrary',
    category: 'Navigation',
    keys: ['O'],
    ariaKeyShortcuts: 'o',
    label: 'Open Lecture Library',
    description: 'Switch lectures or manage saved recordings',
    selector: '[data-action="open-library"]',
  },
  {
    id: 'open-upload',
    action: 'openUpload',
    category: 'Navigation',
    keys: ['U'],
    ariaKeyShortcuts: 'u',
    label: 'Upload / Import lecture',
    description: 'Open upload, podcast, or bundle import modal',
    selector: '[data-action="open-upload"]',
  },
  {
    id: 'open-export',
    action: 'openExport',
    category: 'Navigation',
    keys: ['E'],
    ariaKeyShortcuts: 'e',
    label: 'Export lecture',
    description: 'Open export dialog for current lecture',
    selector: '[data-action="open-export"]',
  },
  {
    id: 'open-ai-settings',
    action: 'openApiKey',
    category: 'Navigation',
    keys: ['P'],
    ariaKeyShortcuts: 'p',
    label: 'AI Mode & Key Settings',
    description: 'Open Cloud Gemini / Offline Local LLM settings',
    selector: '[data-action="open-ai-settings"]',
  },
  {
    id: 'open-shortcuts',
    action: 'openShortcuts',
    category: 'Navigation',
    keys: ['?'],
    ariaKeyShortcuts: '?',
    label: 'Keyboard Shortcuts & Agent API',
    description: 'Show or hide this shortcuts reference dialog',
    selector: '[data-action="open-shortcuts"]',
  },
  {
    id: 'escape',
    action: 'closeModals',
    category: 'Navigation',
    keys: ['Esc'],
    ariaKeyShortcuts: 'Escape',
    label: 'Close modal / Blur input',
    description: 'Close open dialog, fullscreen tutor, or exit text field',
  },
];

export const LECTURA_AGENT_ACTIONS: AgentActionSpec[] = [
  // Playback
  { name: 'play', category: 'Playback', description: 'Start lecture playback', selector: '[data-action="toggle-play"]' },
  { name: 'pause', category: 'Playback', description: 'Pause lecture playback', selector: '[data-action="toggle-play"]' },
  { name: 'togglePlay', category: 'Playback', description: 'Toggle play/pause', hotkey: 'Space / K', selector: '[data-action="toggle-play"]' },
  { name: 'seek', category: 'Playback', description: 'Seek to exact timestamp in seconds', params: '{ timeSec: number }' },
  { name: 'skip', category: 'Playback', description: 'Skip relative seconds (+/-)', hotkey: '← / →', params: '{ deltaSec: number }' },
  { name: 'seekToSentence', category: 'Playback', description: 'Jump to 0-based sentence index', params: '{ index: number }' },
  { name: 'prevSentence', category: 'Playback', description: 'Jump to previous sentence', hotkey: ', / [' },
  { name: 'nextSentence', category: 'Playback', description: 'Jump to next sentence', hotkey: '. / ]' },
  { name: 'setSpeed', category: 'Playback', description: 'Set playback speed (0.75..2)', hotkey: '0–5', params: '{ rate: number }' },
  { name: 'cycleSpeed', category: 'Playback', description: 'Cycle playback speed preset', hotkey: 'R', selector: '[data-action="cycle-speed"]' },
  { name: 'toggleMute', category: 'Playback', description: 'Toggle lecture mute', hotkey: 'M', selector: '[data-action="toggle-mute"]' },
  { name: 'setMuted', category: 'Playback', description: 'Explicitly mute/unmute lecture', params: '{ muted: boolean }' },
  { name: 'toggleFullscreen', category: 'Playback', description: 'Toggle video fullscreen', hotkey: 'F', selector: '[data-action="toggle-fullscreen"]' },

  // Tutor
  { name: 'pauseAndAsk', category: 'AI Tutor', description: 'Pause lecture and focus tutor at current or target sentence', hotkey: 'I', params: '{ sentenceIndex?: number }', selector: '[data-action="pause-and-ask"]' },
  { name: 'resumeLecture', category: 'AI Tutor', description: 'Stop tutor audio and resume lecture', hotkey: 'Shift+R', selector: '[data-action="resume-lecture"]' },
  { name: 'focusComposer', category: 'AI Tutor', description: 'Focus tutor text input', hotkey: 'C', selector: '[data-action="tutor-input"]' },
  { name: 'setDraft', category: 'AI Tutor', description: 'Set text inside tutor question input without submitting', params: '{ text: string }' },
  { name: 'askQuestion', category: 'AI Tutor', description: 'Submit a question to the AI tutor and await completion', params: '{ text: string }', selector: '[data-action="send-question"]' },
  { name: 'setSpoilerMode', category: 'AI Tutor', description: 'Set spoiler policy', params: "{ mode: 'no-spoilers' | 'full-context' }" },
  { name: 'toggleSpoilerMode', category: 'AI Tutor', description: 'Toggle No Spoilers / Full Context', hotkey: 'S' },
  { name: 'setTutorStyle', category: 'AI Tutor', description: 'Set tutor style', params: "{ style: 'concise' | 'socratic' | 'deep-dive' }" },
  { name: 'cycleTutorStyle', category: 'AI Tutor', description: 'Cycle Concise / Socratic / Deep Dive', hotkey: 'T' },
  { name: 'setInteractionMode', category: 'AI Tutor', description: 'Switch between live voice and chat mode', hotkey: 'Alt+1 / Alt+2', params: "{ mode: 'live' | 'chat' }" },
  { name: 'setTutorTab', category: 'AI Tutor', description: 'Switch between active chat and Q&A history tab', params: "{ tab: 'active' | 'history' }" },
  { name: 'toggleTutorHistory', category: 'AI Tutor', description: 'Toggle Q&A history tab', hotkey: 'Alt+3', selector: '[data-action="tab-history"]' },
  { name: 'setWebSearch', category: 'AI Tutor', description: 'Enable/disable Google Search grounding', params: '{ enabled: boolean }' },
  { name: 'toggleWebSearch', category: 'AI Tutor', description: 'Toggle Google Search grounding', hotkey: 'W', selector: '[data-action="toggle-web-search"]' },
  { name: 'setTutorVoice', category: 'AI Tutor', description: 'Enable/disable tutor voice output', params: '{ enabled: boolean }' },
  { name: 'toggleTutorVoice', category: 'AI Tutor', description: 'Toggle tutor voice output', hotkey: 'V', selector: '[data-action="toggle-tutor-voice"]' },
  { name: 'setIncludeVideoFrame', category: 'AI Tutor', description: 'Enable/disable video frame sharing', params: '{ enabled: boolean }' },
  { name: 'toggleIncludeVideoFrame', category: 'AI Tutor', description: 'Toggle video frame sharing', hotkey: 'G', selector: '[data-action="toggle-video-frame"]' },
  { name: 'refreshVideoFrame', category: 'AI Tutor', description: 'Re-capture current video frame', hotkey: 'Shift+G', selector: '[data-action="refresh-video-frame"]' },
  { name: 'startLiveVoice', category: 'AI Tutor', description: 'Start Gemini Live Voice session', selector: '[data-action="live-orb"]' },
  { name: 'stopLiveVoice', category: 'AI Tutor', description: 'Stop Gemini Live Voice session', selector: '[data-action="live-stop"]' },
  { name: 'toggleLiveMute', category: 'AI Tutor', description: 'Mute/unmute Live Voice mic', selector: '[data-action="live-mute"]' },
  { name: 'stopAudio', category: 'AI Tutor', description: 'Stop playing TTS audio and/or Live Voice', hotkey: 'X', selector: '[data-action="stop-tts"]' },
  { name: 'speakMessage', category: 'AI Tutor', description: 'Speak an assistant message by id or 0-based index', params: '{ id?: string; index?: number }' },
  { name: 'startNewThread', category: 'AI Tutor', description: 'Start a fresh Q&A thread', hotkey: 'N', selector: '[data-action="new-thread"]' },
  { name: 'saveThread', category: 'AI Tutor', description: 'Save current Q&A thread as timeline marker', hotkey: 'Shift+B', selector: '[data-action="save-thread"]' },
  { name: 'selectThread', category: 'AI Tutor', description: 'Open a saved Q&A thread by id or index', params: '{ id?: string; index?: number }' },
  { name: 'deleteThread', category: 'AI Tutor', description: 'Delete a saved Q&A thread by id', params: '{ id: string }' },

  // Transcript & Layout
  { name: 'setTranscriptSearch', category: 'Transcript & Layout', description: 'Filter transcript sentences by query', params: '{ query: string }', selector: '[data-action="transcript-search"]' },
  { name: 'focusTranscriptSearch', category: 'Transcript & Layout', description: 'Focus transcript search box', hotkey: '/', selector: '[data-action="transcript-search"]' },
  { name: 'setAutoScroll', category: 'Transcript & Layout', description: 'Enable/disable transcript auto-scroll', params: '{ enabled: boolean }' },
  { name: 'toggleAutoScroll', category: 'Transcript & Layout', description: 'Toggle transcript auto-scroll', hotkey: 'A', selector: '[data-action="toggle-autofollow"]' },
  { name: 'setTranscriptCollapsed', category: 'Transcript & Layout', description: 'Collapse/expand transcript (video mode)', params: '{ collapsed: boolean }' },
  { name: 'toggleTranscriptCollapsed', category: 'Transcript & Layout', description: 'Toggle transcript visibility (video mode)', hotkey: 'H', selector: '[data-action="toggle-transcript"]' },
  { name: 'setTutorWidth', category: 'Transcript & Layout', description: 'Set tutor panel width in px (or null to reset)', params: '{ widthPx: number | null }' },
  { name: 'expandTutorPanel', category: 'Transcript & Layout', description: 'Expand tutor panel wider to the left', hotkey: '=', params: '{ deltaPx?: number }' },
  { name: 'shrinkTutorPanel', category: 'Transcript & Layout', description: 'Shrink tutor panel back toward default width', hotkey: '-', params: '{ deltaPx?: number }' },
  { name: 'resetTutorWidth', category: 'Transcript & Layout', description: 'Reset tutor panel to default width', hotkey: 'Shift+0', selector: '[data-action="reset-tutor-width"]' },
  { name: 'setMobileView', category: 'Transcript & Layout', description: 'Switch mobile tab view', params: "{ view: 'transcript' | 'tutor' }" },

  // Navigation & Modals
  { name: 'selectLecture', category: 'Navigation', description: 'Load a lecture by id, index, or title substring', params: '{ id?: string; index?: number; title?: string }' },
  { name: 'openLibrary', category: 'Navigation', description: 'Open Lecture Library modal', hotkey: 'O', selector: '[data-action="open-library"]' },
  { name: 'openUpload', category: 'Navigation', description: 'Open Upload / Import modal', hotkey: 'U', params: "{ mode?: 'create' | 'podcast' | 'import' }", selector: '[data-action="open-upload"]' },
  { name: 'openExport', category: 'Navigation', description: 'Open Export modal for active lecture', hotkey: 'E', selector: '[data-action="open-export"]' },
  { name: 'openApiKey', category: 'Navigation', description: 'Open AI Mode & Key settings modal', hotkey: 'P', selector: '[data-action="open-ai-settings"]' },
  { name: 'openShortcuts', category: 'Navigation', description: 'Open Keyboard Shortcuts & Agent Controls modal', hotkey: '?', selector: '[data-action="open-shortcuts"]' },
  { name: 'closeModals', category: 'Navigation', description: 'Close any open modal or overlay', hotkey: 'Esc' },
];

declare global {
  interface Window {
    __LECTURA__?: LecturaAgentBridge;
  }
}

export function createLecturaAgentBridge(
  getState: () => LecturaStateSnapshot,
  handlers: Record<string, LecturaActionHandler>
): LecturaAgentBridge {
  const dispatch = async (
    action: string,
    payload?: Record<string, unknown>
  ): Promise<LecturaActionResult> => {
    const fn = handlers[action];
    if (!fn) {
      return {
        ok: false,
        action,
        error: `Unknown Lectura action "${action}". Call window.__LECTURA__.listActions() for supported actions.`,
        state: getState(),
      };
    }
    try {
      const data = await fn(payload);
      // Allow React state microtask flush before snapshotting
      await new Promise((r) => window.setTimeout(r, 0));
      return {
        ok: true,
        action,
        data,
        state: getState(),
      };
    } catch (err: unknown) {
      return {
        ok: false,
        action,
        error: err instanceof Error ? err.message : String(err),
        state: getState(),
      };
    }
  };

  const actions: Record<string, (payload?: Record<string, unknown>) => Promise<LecturaActionResult>> = {};
  for (const name of Object.keys(handlers)) {
    actions[name] = (payload?: Record<string, unknown>) => dispatch(name, payload);
  }

  const click = async (actionOrSelector: string): Promise<LecturaActionResult> => {
    const byDataAction = document.querySelector<HTMLElement>(`[data-action="${CSS.escape(actionOrSelector)}"]`);
    let target: HTMLElement | null = byDataAction;
    if (!target) {
      try {
        target = document.querySelector<HTMLElement>(actionOrSelector);
      } catch {
        target = null;
      }
    }
    if (!target) {
      return {
        ok: false,
        action: `click:${actionOrSelector}`,
        error: `Element not found for "${actionOrSelector}".`,
        state: getState(),
      };
    }
    target.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
    target.focus?.();
    target.click();
    await new Promise((r) => window.setTimeout(r, 0));
    return {
      ok: true,
      action: `click:${actionOrSelector}`,
      state: getState(),
    };
  };

  const waitForIdle = async (timeoutMs = 30000): Promise<LecturaStateSnapshot> => {
    const deadline = Date.now() + Math.max(100, timeoutMs);
    while (Date.now() < deadline) {
      const snap = getState();
      if (!snap.tutor.isSendingChat) {
        return snap;
      }
      await new Promise((r) => window.setTimeout(r, 100));
    }
    return getState();
  };

  return {
    version: '1.0',
    getState,
    listShortcuts: () => LECTURA_SHORTCUTS.map((s) => ({ ...s, keys: [...s.keys] })),
    listActions: () => LECTURA_AGENT_ACTIONS.map((a) => ({ ...a })),
    dispatch,
    actions,
    click,
    waitForIdle,
  };
}
