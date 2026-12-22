export type SpoilerMode = 'no-spoilers' | 'full-context';
export type TutorStyle = 'concise' | 'socratic' | 'deep-dive';
export type InteractionMode = 'live' | 'chat';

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

export interface QaMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mode: InteractionMode;
  createdAt: number;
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
