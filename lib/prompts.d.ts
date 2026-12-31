export function formatClock(seconds: number): string;

export interface TutorPromptSentence {
  start: number;
  end?: number;
  text: string;
}

export interface BuildTutorSystemPromptParams {
  lectureTitle?: string;
  speaker?: string;
  sentences?: TutorPromptSentence[];
  currentSentenceIndex?: number;
  currentTimeSec?: number;
  spoilerMode?: string;
  tutorStyle?: string;
  webSearchEnabled?: boolean;
  priorThreadsSummary?: string;
  conversationHistory?: Array<{ role: string; text: string }>;
  isVoice?: boolean;
  isVideo?: boolean;
  hasVisualFrame?: boolean;
  textOnly?: boolean;
  omitUpcomingWhenNoSpoilers?: boolean;
  maxTranscriptChars?: number;
  agUiMode?: 'tools' | 'fenced' | 'none';
}

export function buildTutorSystemPrompt(params: BuildTutorSystemPromptParams): string;
export function buildTranscriptionPrompt(): string;
