export type SpoilerMode = 'no-spoilers' | 'full-context';
export type TutorStyle = 'concise' | 'socratic' | 'deep-dive';
export type InteractionMode = 'live' | 'chat';
export type AiProviderMode = 'gemini' | 'local';
export type LocalContextBudget = 'compact' | 'balanced' | 'large' | 'full';

export interface LocalLlmConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  contextBudget: LocalContextBudget;
  sttBaseUrl: string;
  sttModel: string;
}

export interface AiSettings {
  provider: AiProviderMode;
  local: LocalLlmConfig;
}

export interface TranscriptSentence {
  index: number;
  start: number;
  end: number;
  text: string;
}

export interface LectureRecord {
  id: string;
  ownerId: string;
  title: string;
  speaker: string;
  description: string;
  audioFileName: string;
  durationSec: number;
  sentenceCount: number;
  sentences: TranscriptSentence[];
  lastPositionSec: number;
  lastSentenceIndex: number;
  createdAtMs: number;
  updatedAtMs: number;
  isDemo?: boolean;
  demoAudioUrl?: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface QaMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mode: InteractionMode;
  createdAt: number;
  sources?: GroundingSource[];
}

export interface QaThreadRecord {
  id: string;
  ownerId: string;
  lectureId: string;
  anchorTimeSec: number;
  anchorSentenceIndex: number;
  anchorSentenceText: string;
  title: string;
  spoilerMode: SpoilerMode;
  tutorStyle: TutorStyle;
  interactionMode: InteractionMode;
  messages: QaMessage[];
  messageCount: number;
  createdAtMs: number;
  updatedAtMs: number;
  isLocalUnsaved?: boolean;
}

export interface PodcastSearchResult {
  title: string;
  author: string;
  feedUrl: string;
  artworkUrl: string;
  episodeCount: number;
  genre: string;
}

export interface PodcastEpisode {
  guid: string;
  title: string;
  pubDate: string;
  durationSec: number;
  description: string;
  audioUrl: string;
  audioType: string;
  audioBytes: number;
  transcriptUrl: string | null;
  transcriptType: string | null;
}

export interface ParsedPodcastFeed {
  feedUrl: string;
  title: string;
  author: string;
  description: string;
  artworkUrl: string;
  episodes: PodcastEpisode[];
}

export interface PodcastFeedRecord {
  id: string;
  ownerId: string;
  feedUrl: string;
  title: string;
  author: string;
  artworkUrl: string;
  autoCheck: boolean;
  importedGuids: string[];
  lastCheckedAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
}
