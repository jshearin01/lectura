/**
 * Shared AG-UI Generative UI widget catalog, Gemini tool declarations,
 * validation/normalization, and streaming ```ag-ui block parser.
 * Used on both the Node backend (server.js) and the browser frontend (Vite).
 */

export const AG_UI_WIDGET_TOOL_NAMES = [
  'render_quiz',
  'render_chart',
  'render_interactive_html',
  'render_step_walkthrough',
  'render_equation',
  'render_comparison',
  'render_flashcards',
  'render_timeline_refs',
];

export const AG_UI_WIDGET_TOOL_SET = new Set(AG_UI_WIDGET_TOOL_NAMES);

/**
 * Gemini functionDeclarations for Controlled Generative UI over AG-UI.
 * Uses plain JSON Schema / OpenAPI-compatible object definitions accepted by @google/genai.
 */
export const GEMINI_AG_UI_FUNCTION_DECLARATIONS = [
  {
    name: 'render_quiz',
    description:
      'Render an interactive multiple-choice quiz or self-check card inline in the tutor response. Use when quizzing the learner or checking comprehension.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Short quiz title (e.g. "Quick Check: Attention Weights")' },
        questions: {
          type: 'ARRAY',
          description: '1 to 4 concise multiple-choice questions',
          items: {
            type: 'OBJECT',
            properties: {
              question: { type: 'STRING', description: 'Clear question prompt' },
              options: {
                type: 'ARRAY',
                description: '3 to 4 distinct answer choices',
                items: { type: 'STRING' },
              },
              correctIndex: { type: 'INTEGER', description: '0-based index of the correct option' },
              hint: { type: 'STRING', description: 'Optional brief hint before revealing the answer' },
              explanation: { type: 'STRING', description: 'Clear explanation of why the correct option is right' },
            },
            required: ['question', 'options', 'correctIndex', 'explanation'],
          },
        },
      },
      required: ['title', 'questions'],
    },
  },
  {
    name: 'render_chart',
    description:
      'Render an interactive SVG graph, data chart, or mathematical function plot (bar, line, area, scatter, pie, or y=f(x) function curve). Use when visualizing numbers, trends, distributions, or equations.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Chart title' },
        subtitle: { type: 'STRING', description: 'Optional short caption or takeaway' },
        chartType: {
          type: 'STRING',
          enum: ['bar', 'line', 'area', 'scatter', 'pie', 'function'],
          description: 'Type of chart to render',
        },
        xLabel: { type: 'STRING', description: 'Optional X-axis label' },
        yLabel: { type: 'STRING', description: 'Optional Y-axis label' },
        series: {
          type: 'ARRAY',
          description: 'Data series for bar/line/area/scatter/pie charts',
          items: {
            type: 'OBJECT',
            properties: {
              name: { type: 'STRING' },
              color: { type: 'STRING', description: 'Optional hex color' },
              data: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    x: { type: 'STRING', description: 'Category label or numeric X value as string' },
                    y: { type: 'NUMBER', description: 'Numeric Y value' },
                    label: { type: 'STRING', description: 'Optional tooltip label' },
                  },
                  required: ['x', 'y'],
                },
              },
            },
            required: ['name', 'data'],
          },
        },
        functions: {
          type: 'ARRAY',
          description:
            'Math curves for chartType="function" using safe expressions in x (e.g. "sigmoid(x)", "sin(x)", "exp(-x^2/2)", "x^2")',
          items: {
            type: 'OBJECT',
            properties: {
              name: { type: 'STRING' },
              expression: { type: 'STRING' },
              color: { type: 'STRING' },
              domainMin: { type: 'NUMBER' },
              domainMax: { type: 'NUMBER' },
            },
            required: ['name', 'expression'],
          },
        },
      },
      required: ['title', 'chartType'],
    },
  },
  {
    name: 'render_interactive_html',
    description:
      'Render a self-contained sandboxed interactive HTML/CSS/JS/SVG visual demo or simulation (e.g., interactive sliders, physics/math simulator, live DOM/Canvas widget, algorithm animation). Keep it compact, responsive, self-contained with zero external URLs/CDNs.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Short title for the interactive demo' },
        description: { type: 'STRING', description: 'One-line instruction on how to interact with it' },
        html: {
          type: 'STRING',
          description:
            'Complete self-contained HTML snippet (may include inline <style> and <script>; must NOT load external scripts/fonts/images)',
        },
        height: {
          type: 'INTEGER',
          description: 'Suggested preview height in pixels (220 to 560, default 340)',
        },
      },
      required: ['title', 'html'],
    },
  },
  {
    name: 'render_step_walkthrough',
    description:
      'Render an interactive Next/Prev step-by-step walkthrough for derivations, proofs, multi-step algorithms, or worked examples.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Walkthrough title' },
        subtitle: { type: 'STRING', description: 'Optional context line' },
        steps: {
          type: 'ARRAY',
          description: '2 to 8 sequential steps',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING', description: 'Short step heading' },
              body: { type: 'STRING', description: 'Clear explanation of this step' },
              formula: { type: 'STRING', description: 'Optional equation or code line for this step' },
              takeaway: { type: 'STRING', description: 'Optional key insight for this step' },
            },
            required: ['title', 'body'],
          },
        },
      },
      required: ['title', 'steps'],
    },
  },
  {
    name: 'render_equation',
    description:
      'Render a visual formula & interactive symbol breakdown card where clicking each variable reveals its plain-English meaning and intuition.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Name of the equation or formula' },
        formula: { type: 'STRING', description: 'Clean display formula (Unicode math or clear notation)' },
        summary: { type: 'STRING', description: 'One-sentence intuition of what the equation captures' },
        variables: {
          type: 'ARRAY',
          description: 'Breakdown of each symbol or term in the equation',
          items: {
            type: 'OBJECT',
            properties: {
              symbol: { type: 'STRING', description: 'Variable or term (e.g. "Q", "sqrt(d_k)")' },
              name: { type: 'STRING', description: 'Short name (e.g. "Query matrix")' },
              meaning: { type: 'STRING', description: 'Plain-English explanation' },
              example: { type: 'STRING', description: 'Optional concrete example or unit' },
            },
            required: ['symbol', 'name', 'meaning'],
          },
        },
      },
      required: ['title', 'formula', 'variables'],
    },
  },
  {
    name: 'render_comparison',
    description:
      'Render a structured side-by-side concept comparison matrix with pros, cons, best-use guidance, and optional attribute rows.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Comparison title (e.g. "Self-Attention vs. RNNs")' },
        items: {
          type: 'ARRAY',
          description: '2 to 4 concepts being compared',
          items: {
            type: 'OBJECT',
            properties: {
              name: { type: 'STRING' },
              badge: { type: 'STRING', description: 'Optional short tag (e.g. "O(1) path length")' },
              summary: { type: 'STRING' },
              pros: { type: 'ARRAY', items: { type: 'STRING' } },
              cons: { type: 'ARRAY', items: { type: 'STRING' } },
              bestFor: { type: 'STRING' },
            },
            required: ['name'],
          },
        },
        rows: {
          type: 'ARRAY',
          description: 'Optional comparison dimensions across items (values array aligns with items)',
          items: {
            type: 'OBJECT',
            properties: {
              dimension: { type: 'STRING' },
              values: { type: 'ARRAY', items: { type: 'STRING' } },
            },
            required: ['dimension', 'values'],
          },
        },
      },
      required: ['title', 'items'],
    },
  },
  {
    name: 'render_flashcards',
    description:
      'Render an interactive flip-card study deck for key terms, definitions, and active recall practice.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Deck title' },
        cards: {
          type: 'ARRAY',
          description: '2 to 8 flashcards',
          items: {
            type: 'OBJECT',
            properties: {
              front: { type: 'STRING', description: 'Term, concept, or prompt on front of card' },
              back: { type: 'STRING', description: 'Clear answer/intuition on back of card' },
              hint: { type: 'STRING', description: 'Optional short hint' },
            },
            required: ['front', 'back'],
          },
        },
      },
      required: ['title', 'cards'],
    },
  },
  {
    name: 'render_timeline_refs',
    description:
      'Render clickable lecture moment cards that let the learner jump straight to specific earlier (or full-context) sentences/timestamps in the recording.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Short heading (e.g. "Connected Moments in This Lecture")' },
        moments: {
          type: 'ARRAY',
          description: '1 to 6 lecture references using 1-based sentenceNumber from the transcript',
          items: {
            type: 'OBJECT',
            properties: {
              sentenceNumber: { type: 'INTEGER', description: '1-based sentence number S# from the transcript' },
              label: { type: 'STRING', description: 'Short topic label for this moment' },
              note: { type: 'STRING', description: 'Why this moment connects to the current question' },
            },
            required: ['sentenceNumber', 'label', 'note'],
          },
        },
      },
      required: ['title', 'moments'],
    },
  },
];

function str(val, maxLen = 400) {
  return String(val ?? '').trim().slice(0, maxLen);
}

/**
 * Validate and normalize an AG-UI widget tool call into a safe AgUiWidget record.
 * Returns null if the tool name is unknown or required payload is invalid.
 */
export function normalizeAgUiWidget(toolName, rawArgs, id) {
  if (!AG_UI_WIDGET_TOOL_SET.has(toolName)) return null;
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
  const widgetId = id || `w-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  switch (toolName) {
    case 'render_quiz': {
      const rawQs = Array.isArray(args.questions) ? args.questions : [];
      const questions = rawQs
        .slice(0, 6)
        .map((q) => {
          const opts = Array.isArray(q?.options)
            ? q.options.map((o) => str(o, 240)).filter(Boolean).slice(0, 6)
            : [];
          if (!q?.question || opts.length < 2) return null;
          const idx = Number.isInteger(q.correctIndex)
            ? Math.max(0, Math.min(opts.length - 1, Number(q.correctIndex)))
            : 0;
          return {
            question: str(q.question, 500),
            options: opts,
            correctIndex: idx,
            ...(q.hint ? { hint: str(q.hint, 300) } : {}),
            explanation: str(q.explanation || 'Review the highlighted concept in the lecture.', 800),
          };
        })
        .filter(Boolean);
      if (questions.length === 0) return null;
      return {
        id: widgetId,
        type: 'render_quiz',
        title: str(args.title || 'Quick Check', 140),
        data: { title: str(args.title || 'Quick Check', 140), questions },
      };
    }

    case 'render_chart': {
      const allowedTypes = new Set(['bar', 'line', 'area', 'scatter', 'pie', 'function']);
      const chartType = allowedTypes.has(args.chartType) ? args.chartType : 'line';
      const series = Array.isArray(args.series)
        ? args.series
            .slice(0, 6)
            .map((s) => {
              const pts = Array.isArray(s?.data)
                ? s.data
                    .slice(0, 120)
                    .map((pt) => {
                      const yNum = Number(pt?.y);
                      if (!Number.isFinite(yNum)) return null;
                      return {
                        x: typeof pt?.x === 'number' ? pt.x : str(pt?.x ?? '', 48),
                        y: yNum,
                        ...(pt?.label ? { label: str(pt.label, 80) } : {}),
                      };
                    })
                    .filter(Boolean)
                : [];
              if (pts.length === 0) return null;
              return {
                name: str(s?.name || 'Series', 60),
                ...(typeof s?.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(s.color.trim())
                  ? { color: s.color.trim() }
                  : {}),
                data: pts,
              };
            })
            .filter(Boolean)
        : [];
      const functions = Array.isArray(args.functions)
        ? args.functions
            .slice(0, 5)
            .map((fn) => {
              const expr = str(fn?.expression, 160);
              if (!expr) return null;
              const dMin = Number.isFinite(Number(fn?.domainMin)) ? Number(fn.domainMin) : -6;
              const dMax = Number.isFinite(Number(fn?.domainMax)) ? Number(fn.domainMax) : 6;
              return {
                name: str(fn?.name || expr, 60),
                expression: expr,
                ...(typeof fn?.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(fn.color.trim())
                  ? { color: fn.color.trim() }
                  : {}),
                domainMin: Math.min(dMin, dMax - 0.1),
                domainMax: Math.max(dMax, dMin + 0.1),
              };
            })
            .filter(Boolean)
        : [];
      if (series.length === 0 && functions.length === 0) return null;
      return {
        id: widgetId,
        type: 'render_chart',
        title: str(args.title || 'Chart', 140),
        data: {
          title: str(args.title || 'Chart', 140),
          ...(args.subtitle ? { subtitle: str(args.subtitle, 240) } : {}),
          chartType: functions.length > 0 && series.length === 0 ? 'function' : chartType,
          ...(args.xLabel ? { xLabel: str(args.xLabel, 60) } : {}),
          ...(args.yLabel ? { yLabel: str(args.yLabel, 60) } : {}),
          series,
          functions,
        },
      };
    }

    case 'render_interactive_html': {
      const html = String(args.html ?? '').trim().slice(0, 32000);
      if (!html) return null;
      const height = Math.max(200, Math.min(620, Math.round(Number(args.height) || 340)));
      return {
        id: widgetId,
        type: 'render_interactive_html',
        title: str(args.title || 'Interactive Visual', 140),
        data: {
          title: str(args.title || 'Interactive Visual', 140),
          ...(args.description ? { description: str(args.description, 260) } : {}),
          html,
          height,
        },
      };
    }

    case 'render_step_walkthrough': {
      const steps = Array.isArray(args.steps)
        ? args.steps
            .slice(0, 12)
            .map((st) => {
              const title = str(st?.title, 140);
              const body = str(st?.body, 1200);
              if (!title && !body) return null;
              return {
                title: title || 'Step',
                body,
                ...(st?.formula ? { formula: str(st.formula, 400) } : {}),
                ...(st?.takeaway ? { takeaway: str(st.takeaway, 320) } : {}),
              };
            })
            .filter(Boolean)
        : [];
      if (steps.length === 0) return null;
      return {
        id: widgetId,
        type: 'render_step_walkthrough',
        title: str(args.title || 'Step-by-Step Walkthrough', 140),
        data: {
          title: str(args.title || 'Step-by-Step Walkthrough', 140),
          ...(args.subtitle ? { subtitle: str(args.subtitle, 240) } : {}),
          steps,
        },
      };
    }

    case 'render_equation': {
      const formula = str(args.formula, 500);
      const variables = Array.isArray(args.variables)
        ? args.variables
            .slice(0, 12)
            .map((v) => {
              const symbol = str(v?.symbol, 60);
              const meaning = str(v?.meaning, 400);
              if (!symbol || !meaning) return null;
              return {
                symbol,
                name: str(v?.name || symbol, 90),
                meaning,
                ...(v?.example ? { example: str(v.example, 200) } : {}),
              };
            })
            .filter(Boolean)
        : [];
      if (!formula) return null;
      return {
        id: widgetId,
        type: 'render_equation',
        title: str(args.title || 'Formula Breakdown', 140),
        data: {
          title: str(args.title || 'Formula Breakdown', 140),
          formula,
          ...(args.summary ? { summary: str(args.summary, 360) } : {}),
          variables,
        },
      };
    }

    case 'render_comparison': {
      const items = Array.isArray(args.items)
        ? args.items
            .slice(0, 4)
            .map((it) => {
              const name = str(it?.name, 80);
              if (!name) return null;
              return {
                name,
                ...(it?.badge ? { badge: str(it.badge, 48) } : {}),
                ...(it?.summary ? { summary: str(it.summary, 320) } : {}),
                pros: Array.isArray(it?.pros) ? it.pros.map((p) => str(p, 180)).filter(Boolean).slice(0, 6) : [],
                cons: Array.isArray(it?.cons) ? it.cons.map((c) => str(c, 180)).filter(Boolean).slice(0, 6) : [],
                ...(it?.bestFor ? { bestFor: str(it.bestFor, 200) } : {}),
              };
            })
            .filter(Boolean)
        : [];
      if (items.length < 2) return null;
      const rows = Array.isArray(args.rows)
        ? args.rows
            .slice(0, 10)
            .map((r) => {
              const dimension = str(r?.dimension, 80);
              const values = Array.isArray(r?.values) ? r.values.map((v) => str(v, 200)) : [];
              if (!dimension || values.length === 0) return null;
              return { dimension, values };
            })
            .filter(Boolean)
        : [];
      return {
        id: widgetId,
        type: 'render_comparison',
        title: str(args.title || 'Comparison', 140),
        data: {
          title: str(args.title || 'Comparison', 140),
          items,
          rows,
        },
      };
    }

    case 'render_flashcards': {
      const cards = Array.isArray(args.cards)
        ? args.cards
            .slice(0, 12)
            .map((c) => {
              const front = str(c?.front, 260);
              const back = str(c?.back, 600);
              if (!front || !back) return null;
              return {
                front,
                back,
                ...(c?.hint ? { hint: str(c.hint, 180) } : {}),
              };
            })
            .filter(Boolean)
        : [];
      if (cards.length === 0) return null;
      return {
        id: widgetId,
        type: 'render_flashcards',
        title: str(args.title || 'Study Flashcards', 140),
        data: {
          title: str(args.title || 'Study Flashcards', 140),
          cards,
        },
      };
    }

    case 'render_timeline_refs': {
      const moments = Array.isArray(args.moments)
        ? args.moments
            .slice(0, 8)
            .map((m) => {
              const sNum = Math.floor(Number(m?.sentenceNumber));
              if (!Number.isFinite(sNum) || sNum < 1) return null;
              return {
                sentenceNumber: sNum,
                label: str(m?.label || `Sentence #${sNum}`, 100),
                note: str(m?.note || '', 320),
              };
            })
            .filter(Boolean)
        : [];
      if (moments.length === 0) return null;
      return {
        id: widgetId,
        type: 'render_timeline_refs',
        title: str(args.title || 'Lecture Moments', 140),
        data: {
          title: str(args.title || 'Lecture Moments', 140),
          moments,
        },
      };
    }

    default:
      return null;
  }
}

/**
 * Incremental parser for streaming text that may contain fenced ```ag-ui JSON blocks.
 * Regular prose deltas are forwarded immediately to `onText`, while ```ag-ui blocks
 * are extracted cleanly and emitted via `onWidget`.
 */
export function createAgUiStreamParser({ onText, onWidget }) {
  let pending = '';
  let inBlock = false;
  let blockBuffer = '';

  const OPEN_RE = /(^|\n)[ \t]*```ag-ui[ \t]*\r?\n/i;
  const CLOSE_RE = /\r?\n[ \t]*```[ \t]*(?:\r?\n|$)/;

  const tryEmitBlock = (rawJson) => {
    const cleaned = rawJson.trim();
    if (!cleaned) return;
    try {
      const parsed = JSON.parse(cleaned);
      const toolName = String(parsed?.tool || parsed?.name || parsed?.type || '').trim();
      const args = parsed?.args || parsed?.data || parsed;
      const normalized = normalizeAgUiWidget(toolName, args);
      if (normalized) {
        onWidget(normalized);
        return;
      }
    } catch {
      // Fallback: if invalid JSON, surface as plain text rather than silently losing content
    }
    onText(`\n\`\`\`json\n${cleaned}\n\`\`\`\n`);
  };

  const process = (isFinal = false) => {
    while (true) {
      if (!inBlock) {
        const match = OPEN_RE.exec(pending);
        if (match) {
          const before = pending.slice(0, match.index) + (match[1] || '');
          if (before) onText(before);
          pending = pending.slice(match.index + match[0].length);
          inBlock = true;
          blockBuffer = '';
          continue;
        }
        if (isFinal) {
          if (pending) {
            onText(pending);
            pending = '';
          }
          break;
        }
        // Hold back a small suffix in case ```ag-ui\n is split across chunks
        const holdLen = 16;
        if (pending.length > holdLen) {
          const safe = pending.slice(0, pending.length - holdLen);
          onText(safe);
          pending = pending.slice(pending.length - holdLen);
        }
        break;
      } else {
        blockBuffer += pending;
        pending = '';
        const closeMatch = CLOSE_RE.exec(blockBuffer);
        if (closeMatch) {
          const jsonPart = blockBuffer.slice(0, closeMatch.index);
          const rest = blockBuffer.slice(closeMatch.index + closeMatch[0].length);
          inBlock = false;
          blockBuffer = '';
          tryEmitBlock(jsonPart);
          pending = rest;
          continue;
        }
        if (isFinal) {
          const leftover = blockBuffer;
          inBlock = false;
          blockBuffer = '';
          tryEmitBlock(leftover);
        }
        break;
      }
    }
  };

  return {
    push(chunk) {
      if (!chunk) return;
      pending += chunk;
      process(false);
    },
    flush() {
      process(true);
    },
  };
}
