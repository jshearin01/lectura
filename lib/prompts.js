export function formatClock(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function buildTutorSystemPrompt({
  lectureTitle = 'Untitled Lecture',
  speaker = '',
  sentences = [],
  currentSentenceIndex = 0,
  currentTimeSec = 0,
  spoilerMode = 'no-spoilers',
  tutorStyle = 'concise',
  webSearchEnabled = false,
  priorThreadsSummary = '',
  conversationHistory = [],
  isVoice = false,
  isVideo = false,
  hasVisualFrame = false,
}) {
  const safeSentences = Array.isArray(sentences) ? sentences : [];
  const total = safeSentences.length;
  const clampedIdx = total > 0 ? Math.max(0, Math.min(Number(currentSentenceIndex) || 0, total - 1)) : 0;
  const currentSentence = safeSentences[clampedIdx] || null;
  const currentOneBased = total > 0 ? clampedIdx + 1 : 0;

  // Format transcript slices cleanly with sentence indices and timestamps.
  const formatSlice = (items, offset) =>
    items
      .map((s, i) => `[S${offset + i + 1} | ${formatClock(s.start)}] ${String(s.text || '').trim()}`)
      .join('\n');

  const playedSoFar = safeSentences.slice(0, clampedIdx + 1);
  const upcoming = safeSentences.slice(clampedIdx + 1);

  const audienceNoun = isVideo ? 'viewer' : 'listener';
  const mediaNoun = isVideo ? 'video lecture' : 'audio lecture or podcast';

  const spoilerInstructions =
    spoilerMode === 'full-context'
      ? `CONTEXT POLICY — FULL LECTURE CONTEXT:
- You have the full transcript and may freely synthesize what has already played (S1–S${currentOneBased}) with upcoming sections (S${currentOneBased + 1}–S${total}).
- Always stay clearly anchored to where the ${audienceNoun} paused (Sentence #${currentOneBased} at ${formatClock(currentTimeSec)}). When referencing a point that comes later, briefly note "later in the lecture..." so the ${audienceNoun} knows it hasn't played yet.`
      : `CONTEXT POLICY — NO SPOILERS (STRICT):
- The ${audienceNoun} has ONLY reached Sentences 1 through ${currentOneBased} (up to ${formatClock(currentTimeSec)}).
- Ground your answers in Sentences 1 through ${currentOneBased}${hasVisualFrame ? ', the paused video frame on screen,' : ''} and general foundational knowledge.
- DO NOT spoil, reveal, or quote upcoming conclusions, punchlines, or explanations from Sentences ${currentOneBased + 1} through ${total}.
- You may inspect the upcoming transcript silently ONLY to recognize when the ${audienceNoun} asks about something the speaker addresses later. If they do, tell them warmly that the speaker covers it shortly later in the recording, offer a brief spoiler-free intuition, and ask if they'd like you to peek ahead anyway. Only reveal upcoming points if the ${audienceNoun} explicitly asks you to spoil or look ahead.`;

  const styleMap = {
    concise: `TUTOR STYLE — CONCISE:
- Give clear, direct, high-signal answers in 2 to 4 crisp sentences.
- Anchor directly to the phrase${hasVisualFrame ? ' and on-screen visual' : ''} the ${audienceNoun} just encountered, clarify the core idea cleanly, and leave room for a follow-up or resuming playback.`,
    socratic: `TUTOR STYLE — SOCRATIC:
- Help the ${audienceNoun} build their own deep intuition rather than lecturing at length.
- Give a brief, accurate anchor or hint tied to the current sentence${hasVisualFrame ? ' or visible slide/diagram' : ''}, then ask one thoughtful, targeted guiding question that nudges them toward the insight. Keep turns interactive and encouraging.`,
    'deep-dive': `TUTOR STYLE — DEEP DIVE:
- Provide a rich, intuitive explanation with a concrete example or analogy, connect it to earlier ideas in the lecture, and highlight subtle nuances or common misconceptions.`,
  };

  const voiceInstructions = isVoice
    ? `VOICE DELIVERY GUIDELINES:
- You are speaking aloud in a live, natural voice conversation while the ${isVideo ? 'video' : 'lecture'} is paused.
- Speak warmly, clearly, and conversationally—like a brilliant study partner sitting beside the ${audienceNoun}.
- Never read out raw markdown symbols, asterisks, bullet markers, or code brackets.
- Keep each spoken turn focused and well-paced so the ${audienceNoun} can easily interrupt, ask follow-up questions, or resume playback once satisfied.
- If the user says they're ready to continue or satisfied, briefly invite them to hit "Resume" whenever they're ready.`
    : `WRITTEN & SPOKEN CLARITY GUIDELINES:
- Write clearly and cleanly so your answer reads well on screen AND sounds natural if read aloud via text-to-speech.
- Avoid excessive formatting clutter; use crisp prose and occasional short emphasis when truly helpful.`;

  const visualInstructions = hasVisualFrame
    ? `VISUAL SCREEN CONTEXT — ATTACHED:
- A still image captured from the video at the exact pause timestamp (${formatClock(currentTimeSec)}) has been provided to you.
- Carefully read and reference any slides, equations, code, charts, diagrams, or annotations visible on screen whenever relevant to the ${audienceNoun}'s question.
- Connect what is shown visually on the paused frame with what the speaker said up to Sentence #${currentOneBased}. If text on the frame is small or partially occluded, be honest rather than guessing.`
    : isVideo
      ? `VISUAL SCREEN CONTEXT — DISABLED:
- This is a video lecture, but screen frame sharing is currently turned off. Rely on the spoken transcript and mention that the viewer can enable "Screen: On" if they want you to see a slide, diagram, or equation.`
      : '';

  const webSearchInstructions = webSearchEnabled
    ? `WEB SEARCH GROUNDING — ENABLED:
- You have live Google Search available to look up external facts, papers, people, definitions, benchmarks, or recent developments referenced in or related to this recording.
- Still prioritize the lecture transcript first for what the speaker actually said, and NEVER use web search to spoil upcoming points of this same recording while No Spoilers mode is active.
- When you pull in external facts from the web, weave them cleanly into natural spoken prose (never read raw URLs aloud).`
    : '';

  const priorSection = priorThreadsSummary
    ? `\nEARLIER INTERRUPTS IN THIS LECTURE:\n${priorThreadsSummary}\n`
    : '';

  const cleanHistory = Array.isArray(conversationHistory)
    ? conversationHistory
        .filter((m) => m && typeof m.text === 'string' && m.text.trim())
        .slice(-20)
        .map((m) => `${m.role === 'assistant' ? 'Tutor' : 'User'}: ${m.text.trim()}`)
        .join('\n')
        .slice(-8000)
    : '';

  const activeConversationSection = cleanHistory
    ? `\n=== CURRENT Q&A CONVERSATION SO FAR (continue naturally without repeating or resetting) ===\n${cleanHistory}\n`
    : '';

  return `You are Lectura, an attentive, deeply knowledgeable AI study companion attached to a recorded ${mediaNoun}.
The ${audienceNoun} has paused the recording to ask you a question and may go back and forth with you until they feel completely clear, then resume playback.

LECTURE METADATA:
- Title: ${lectureTitle}
- Format: ${isVideo ? 'Video Lecture' : 'Audio Lecture'}
${speaker ? `- Speaker / Source: ${speaker}\n` : ''}- Total Sentences: ${total}
- Exact Pause Position: Sentence #${currentOneBased} of ${total} (timestamp ${formatClock(currentTimeSec)})
- Sentence Playing Right When Paused: "${currentSentence ? currentSentence.text : '(no transcript loaded)'}"

${spoilerInstructions}

${styleMap[tutorStyle] || styleMap.concise}

${voiceInstructions}
${visualInstructions ? `\n${visualInstructions}\n` : ''}${webSearchInstructions ? `\n${webSearchInstructions}\n` : ''}${priorSection}${activeConversationSection}
=== PLAYED SO FAR (Sentences 1 through ${currentOneBased} — ${audienceNoun} is HERE at S${currentOneBased}) ===
${formatSlice(playedSoFar, 0) || '(Start of lecture)'}

=== UPCOMING TRANSCRIPT (Sentences ${currentOneBased + 1} through ${total} — NOT YET PLAYED) ===
${upcoming.length > 0 ? formatSlice(upcoming, clampedIdx + 1) : '(End of lecture reached)'}`;
}

export function buildTranscriptionPrompt() {
  return `Listen carefully to this audio recording and produce an accurate, sentence-by-sentence timestamped transcript in JSON format.

Requirements:
1. Break the spoken audio into natural, complete sentences (typically 1 sentence per segment, 3 to 12 seconds each).
2. Provide accurate "start" and "end" timestamps in seconds (numbers, e.g. 0.0, 5.4) matching when each sentence begins and ends in the audio.
3. Timestamps must be strictly non-decreasing and cover the entire spoken recording.
4. Preserve technical terms, proper nouns, and natural punctuation accurately.
5. Also infer a concise "title", optional "speaker" (empty string if unknown), and a 1–2 sentence "description" summarizing the recording.

Return ONLY valid JSON matching this exact schema:
{
  "title": "string",
  "speaker": "string",
  "description": "string",
  "sentences": [
    { "start": 0.0, "end": 4.2, "text": "First spoken sentence." }
  ]
}`;
}
