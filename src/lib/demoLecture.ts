import type { LectureRecord, TranscriptSentence } from '../types';

export const DEMO_LECTURE_ID = 'demo-attention-lecture';

interface DemoJsonPayload {
  id: string;
  title: string;
  speaker: string;
  description: string;
  audioUrl: string;
  audioFileName: string;
  durationSec: number;
  sentences: TranscriptSentence[];
}

export async function loadDemoLecture(): Promise<LectureRecord> {
  const res = await fetch('/demo/attention-lecture.json');
  if (!res.ok) {
    throw new Error('Could not load built-in demo lecture.');
  }
  const data = (await res.json()) as DemoJsonPayload;
  return {
    id: data.id || DEMO_LECTURE_ID,
    ownerId: 'demo',
    title: data.title,
    speaker: data.speaker,
    description: data.description,
    audioFileName: data.audioFileName,
    durationSec: data.durationSec,
    sentenceCount: data.sentences.length,
    sentences: data.sentences,
    lastPositionSec: 0,
    lastSentenceIndex: 0,
    createdAtMs: 0,
    updatedAtMs: 0,
    isDemo: true,
    demoAudioUrl: data.audioUrl,
  };
}
