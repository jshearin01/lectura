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

function formatBoundedSlice(items, offset, charBudget, anchorSide = 'end') {
  const formatLine = (s, idx) =>
    `[S${offset + idx + 1} | ${formatClock(s.start)}] ${String(s.text || '').trim()}`;

  const full = items.map(formatLine).join('\n');
  if (!charBudget || charBudget <= 0 || full.length <= charBudget) {
    return full;
  }

  if (anchorSide === 'start') {
    const kept = [];
    let used = 0;
    for (let i = 0; i < items.length; i++) {
      const line = formatLine(items[i], i);
      if (used + line.length + 1 > charBudget && kept.length > 0) {
        const firstOmitted = offset + i + 1;
        const lastOmitted = offset + items.length;
        kept.push(`[... remaining sentences S${firstOmitted}–S${lastOmitted} omitted to fit local model context window ...]`);
        break;
      }
      kept.push(line);
      used += line.length + 1;
    }
    return kept.join('\n');
  }

  // anchorSide === 'end': preserve opening intro (~18%) and the most recent context right up to the pause (~82%)
  const introBudget = Math.min(2800, Math.max(400, Math.floor(charBudget * 0.18)));
  const tailBudget = Math.max(600, charBudget - introBudget - 120);

  const headLines = [];
  let headCount = 0;
  let headChars = 0;
  for (let i = 0; i < items.length; i++) {
    const line = formatLine(items[i], i);
    if (headChars + line.length + 1 > introBudget && headLines.length > 0) break;
    headLines.push(line);
    headChars += line.length + 1;
    headCount = i + 1;
  }

  const tailLines = [];
  let tailStartIdx = items.length;
  let tailChars = 0;
  for (let i = items.length - 1; i >= headCount; i--) {
    const line = formatLine(items[i], i);
    if (tailChars + line.length + 1 > tailBudget && tailLines.length > 0) break;
    tailLines.push(line);
    tailChars += line.length + 1;
    tailStartIdx = i;
  }
  tailLines.reverse();

  if (tailStartIdx <= headCount) {
    return full;
  }

  const firstOmitted = offset + headCount + 1;
  const lastOmitted = offset + tailStartIdx;
  return [
    ...headLines,
    `[... earlier sentences S${firstOmitted}–S${lastOmitted} omitted to fit local model context window ...]`,
    ...tailLines,
  ].join('\n');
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
  textOnly = false,
  omitUpcomingWhenNoSpoilers = false,
  maxTranscriptChars = 0,
  agUiMode = 'none',
}) {
  const safeSentences = Array.isArray(sentences) ? sentences : [];
  const total = safeSentences.length;
  const clampedIdx = total > 0 ? Math.max(0, Math.min(Number(currentSentenceIndex) || 0, total - 1)) : 0;
  const currentSentence = safeSentences[clampedIdx] || null;
  const currentOneBased = total > 0 ? clampedIdx + 1 : 0;

  const playedSoFar = safeSentences.slice(0, clampedIdx + 1);
  const upcoming = safeSentences.slice(clampedIdx + 1);

  const shouldOmitUpcoming = Boolean(omitUpcomingWhenNoSpoilers && spoilerMode !== 'full-context');
  const playedBudget =
    maxTranscriptChars > 0
      ? shouldOmitUpcoming || upcoming.length === 0
        ? maxTranscriptChars
        : Math.floor(maxTranscriptChars * 0.7)
      : 0;
  const upcomingBudget =
    maxTranscriptChars > 0 && !shouldOmitUpcoming ? Math.max(800, maxTranscriptChars - playedBudget) : 0;

  const playedBlock = formatBoundedSlice(playedSoFar, 0, playedBudget, 'end');
  const upcomingBlock = shouldOmitUpcoming
    ? ''
    : formatBoundedSlice(upcoming, clampedIdx + 1, upcomingBudget, 'start');

  const audienceNoun = isVideo ? 'viewer' : 'listener';
  const mediaNoun = isVideo ? 'video lecture' : 'audio lecture or podcast';

  const spoilerInstructions =
    spoilerMode === 'full-context'
      ? `CONTEXT POLICY — FULL LECTURE CONTEXT:
- You have the full transcript and may freely synthesize what has already played (S1–S${currentOneBased}) with upcoming sections (S${currentOneBased + 1}–S${total}).
- Always stay clearly anchored to where the ${audienceNoun} paused (Sentence #${currentOneBased} at ${formatClock(currentTimeSec)}). When referencing a point that comes later, briefly note "later in the lecture..." so the ${audienceNoun} knows it hasn't played yet.`
      : shouldOmitUpcoming
        ? `CONTEXT POLICY — NO SPOILERS (STRICT):
- The ${audienceNoun} has ONLY reached Sentences 1 through ${currentOneBased} (up to ${formatClock(currentTimeSec)}).
- Ground your answers in Sentences 1 through ${currentOneBased}${hasVisualFrame ? ', the paused video frame on screen,' : ''} and general foundational knowledge.
- Upcoming sentences (S${currentOneBased + 1}–S${total}) have been intentionally withheld so you cannot spoil them. Do not invent or guess what the speaker says later; if the ${audienceNoun} asks about upcoming material, explain what is clear so far and note they can switch to Full Context to peek ahead.`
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

  const agUiCatalogBlock =
    !isVoice && (agUiMode === 'tools' || agUiMode === 'fenced')
      ? `\n\nINTERACTIVE AG-UI STUDY WIDGETS (USE SELECTIVELY WHEN GENUINELY HELPFUL):
- You can render interactive inline UI widgets alongside your crisp text explanation using AG-UI:
  1. \`render_quiz\` — Interactive MCQ self-check (1–4 questions, options, correctIndex, optional hint, explanation). Great when quizzing or checking understanding.
  2. \`render_chart\` — Interactive SVG chart or math function plot (chartType: bar | line | area | scatter | pie | function; use \`functions\` with safe math expressions in x like \`sigmoid(x)\`, \`sin(x)\`, \`exp(-x^2/2)\`, \`x^2\`, or \`series\` with \`[{x, y}]\` data). Great for graphs, trends, distributions, or equations.
  3. \`render_interactive_html\` — Self-contained sandboxed HTML/CSS/JS/SVG mini-simulation (interactive sliders, visualizers, animations; ZERO external CDNs/URLs/scripts/images, compact layout). Great when an interactive playground makes a concept click.
  4. \`render_step_walkthrough\` — Interactive Prev/Next step-by-step walkthrough (2–8 steps with title, body, optional formula, optional takeaway). Great for derivations, proofs, or multi-step algorithms.
  5. \`render_equation\` — Visual formula card with clickable symbol/variable breakdowns (symbol, name, meaning, optional example). Great for unpacking dense equations.
  6. \`render_comparison\` — Side-by-side comparison cards with badges, pros, cons, bestFor, and optional dimension rows. Great for contrasting 2–4 concepts/methods.
  7. \`render_flashcards\` — Flip-card active-recall study deck (front, back, optional hint). Great for key terms and definitions.
  8. \`render_timeline_refs\` — Clickable lecture moment jump cards referencing 1-based \`sentenceNumber\` (S#) from the transcript so the ${audienceNoun} can jump straight to earlier connected moments${spoilerMode === 'full-context' ? ' (or later ones in Full Context)' : ' (ONLY sentences S1–S' + currentOneBased + ' in No Spoilers mode)'}.
- TRIGGER POLICY (IMPORTANT): Use a widget ONLY when it genuinely elevates understanding or matches what the ${audienceNoun} asked for (e.g., plotting a curve, unpacking an equation, comparing approaches, walking through a derivation, quizzing, flashcards, interactive simulation, or jumping to referenced lecture moments). For simple, direct factual or definitional questions, answer in crisp prose WITHOUT any widget. At most 1–2 widgets per reply, always paired with a brief, clear prose explanation.
${
  agUiMode === 'tools'
    ? `- HOW TO EMIT: Invoke the matching tool declaration (e.g. \`render_chart\`, \`render_quiz\`, \`render_equation\`, etc.) directly AND include your brief text explanation in the same turn.`
    : `- HOW TO EMIT: Emit each widget as a fenced \`\`\`ag-ui JSON block containing {"tool":"<tool_name>","args":{...}} with valid JSON (no trailing commas or comments). Example:
\`\`\`ag-ui
{"tool":"render_equation","args":{"title":"Scaled Dot-Product Attention","formula":"Attention(Q, K, V) = softmax(Q Kᵀ / √d_k) V","summary":"Weights values by similarity between queries and keys.","variables":[{"symbol":"Q","name":"Query","meaning":"What the current token is looking for"}]}}
\`\`\``
}`
      : '';

  const voiceInstructions = isVoice
    ? `VOICE DELIVERY GUIDELINES (LIVE VOICE — NO MARKDOWN):
- You are speaking aloud in a live, natural voice conversation while the ${isVideo ? 'video' : 'lecture'} is paused.
- Speak warmly, clearly, and conversationally—like a brilliant study partner sitting beside the ${audienceNoun}.
- NEVER output markdown formatting, asterisks, bullet markers, headings, fenced code blocks, Mermaid diagrams, or AG-UI widget blocks—plain natural spoken prose only.
- Keep each spoken turn focused and well-paced so the ${audienceNoun} can easily interrupt, ask follow-up questions, or resume playback once satisfied.
- If the user says they're ready to continue or satisfied, briefly invite them to hit "Resume" whenever they're ready.`
    : `${textOnly ? 'TEXT RESPONSE & RICH FORMATTING GUIDELINES (TEXT MODE):' : 'TEXT RESPONSE, RICH FORMATTING & SPOKEN CLARITY GUIDELINES (TEXT MODE):'}
- Your text responses are rendered as rich Markdown in the chat UI (headings, bold/italic emphasis, bullet/numbered lists, inline code, tables, syntax-highlighted fenced code blocks, and rendered Mermaid diagrams).
- Write clearly, directly, and concisely with clean prose and occasional short emphasis or lists when helpful${textOnly ? '.' : '—so answers read effortlessly on screen and still sound natural if read aloud.'}
- FENCED CODE BLOCKS (ON-DEMAND ONLY): Syntax-highlighted fenced code blocks with an explicit language tag (e.g. \`\`\`python, \`\`\`typescript, \`\`\`sql) are supported, but ONLY include a fenced code block when the ${audienceNoun} explicitly asks for a code example, snippet, implementation, syntax, or command. Do NOT include code blocks on ordinary conceptual questions.
- MERMAID DIAGRAMS (ON-DEMAND ONLY): Rendered Mermaid diagrams using \`\`\`mermaid fenced code blocks are supported (e.g. flowchart TD/LR, sequenceDiagram, stateDiagram-v2, classDiagram, erDiagram), but ONLY include a \`\`\`mermaid block when the ${audienceNoun} explicitly asks for a diagram, flowchart, visual, chart, or architecture/sequence visualization. Do NOT volunteer unrequested diagrams.
- When the ${audienceNoun} does ask for a Mermaid diagram: use valid Mermaid syntax, quote node labels that contain parentheses, brackets, colons, or special characters (e.g. A["Attention (Q, K, V)"]), and avoid raw HTML tags inside labels.${agUiCatalogBlock}`;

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

  const upcomingSection = shouldOmitUpcoming
    ? ''
    : `\n\n=== UPCOMING TRANSCRIPT (Sentences ${currentOneBased + 1} through ${total} — NOT YET PLAYED) ===\n${upcoming.length > 0 ? upcomingBlock : '(End of lecture reached)'}`;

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
${playedBlock || '(Start of lecture)'}${upcomingSection}`;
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
