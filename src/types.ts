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

export type AgUiWidgetToolName =
  | 'render_quiz'
  | 'render_chart'
  | 'render_interactive_html'
  | 'render_step_walkthrough'
  | 'render_equation'
  | 'render_comparison'
  | 'render_flashcards'
  | 'render_timeline_refs';

export interface QuizQuestionItem {
  question: string;
  options: string[];
  correctIndex: number;
  hint?: string;
  explanation: string;
}

export interface QuizWidgetData {
  title: string;
  questions: QuizQuestionItem[];
}

export interface ChartPoint {
  x: string | number;
  y: number;
  label?: string;
}

export interface ChartSeriesItem {
  name: string;
  color?: string;
  data: ChartPoint[];
}

export interface ChartFunctionItem {
  name: string;
  expression: string;
  color?: string;
  domainMin: number;
  domainMax: number;
}

export interface ChartWidgetData {
  title: string;
  subtitle?: string;
  chartType: 'bar' | 'line' | 'area' | 'scatter' | 'pie' | 'function';
  xLabel?: string;
  yLabel?: string;
  series: ChartSeriesItem[];
  functions: ChartFunctionItem[];
}

export interface InteractiveHtmlWidgetData {
  title: string;
  description?: string;
  html: string;
  height: number;
}

export interface StepWalkthroughItem {
  title: string;
  body: string;
  formula?: string;
  takeaway?: string;
}

export interface StepWalkthroughWidgetData {
  title: string;
  subtitle?: string;
  steps: StepWalkthroughItem[];
}

export interface EquationVariableItem {
  symbol: string;
  name: string;
  meaning: string;
  example?: string;
}

export interface EquationWidgetData {
  title: string;
  formula: string;
  summary?: string;
  variables: EquationVariableItem[];
}

export interface ComparisonItem {
  name: string;
  badge?: string;
  summary?: string;
  pros: string[];
  cons: string[];
  bestFor?: string;
}

export interface ComparisonRow {
  dimension: string;
  values: string[];
}

export interface ComparisonWidgetData {
  title: string;
  items: ComparisonItem[];
  rows: ComparisonRow[];
}

export interface FlashcardItem {
  front: string;
  back: string;
  hint?: string;
}

export interface FlashcardsWidgetData {
  title: string;
  cards: FlashcardItem[];
}

export interface TimelineRefMoment {
  sentenceNumber: number;
  label: string;
  note: string;
}

export interface TimelineRefsWidgetData {
  title: string;
  moments: TimelineRefMoment[];
}

export type AgUiWidget =
  | { id: string; type: 'render_quiz'; title: string; data: QuizWidgetData }
  | { id: string; type: 'render_chart'; title: string; data: ChartWidgetData }
  | { id: string; type: 'render_interactive_html'; title: string; data: InteractiveHtmlWidgetData }
  | { id: string; type: 'render_step_walkthrough'; title: string; data: StepWalkthroughWidgetData }
  | { id: string; type: 'render_equation'; title: string; data: EquationWidgetData }
  | { id: string; type: 'render_comparison'; title: string; data: ComparisonWidgetData }
  | { id: string; type: 'render_flashcards'; title: string; data: FlashcardsWidgetData }
  | { id: string; type: 'render_timeline_refs'; title: string; data: TimelineRefsWidgetData };

export interface QaMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mode: InteractionMode;
  createdAt: number;
  sources?: GroundingSource[];
  widgets?: AgUiWidget[];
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
