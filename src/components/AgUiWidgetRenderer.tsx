import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  HelpCircle,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Layers,
  Sparkles,
  Code2,
  Eye,
  Copy,
  Check,
  Maximize2,
  X,
  BarChart3,
  Sigma,
  GitCompare,
  PlayCircle,
  ListChecks,
  BookOpen,
} from 'lucide-react';
import type {
  AgUiWidget,
  ChartWidgetData,
  ComparisonWidgetData,
  EquationWidgetData,
  FlashcardsWidgetData,
  InteractiveHtmlWidgetData,
  QuizWidgetData,
  StepWalkthroughWidgetData,
  TimelineRefsWidgetData,
  TranscriptSentence,
} from '../types';
import { formatClock } from '../../lib/prompts.js';

const CHART_PALETTE = ['#c2410c', '#0f766e', '#2563eb', '#7c3aed', '#b45309', '#be123c'];

/* ============================================================================
 * Safe Recursive-Descent Math Expression Evaluator (ZERO eval / Function)
 * Supports: numbers, x, pi, e, tau, + - * / ^, unary +/-, (), implicit mult,
 * sin, cos, tan, asin, acos, atan, sinh, cosh, tanh, exp, ln, log, log10,
 * log2, sqrt, cbrt, abs, floor, ceil, round, sign, sigmoid, relu, softplus, min, max
 * ========================================================================== */

type MathToken =
  | { type: 'num'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '^' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

const MATH_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  tau: Math.PI * 2,
};

const MATH_FUNCS: Record<string, (...args: number[]) => number> = {
  sin: (a) => Math.sin(a),
  cos: (a) => Math.cos(a),
  tan: (a) => Math.tan(a),
  asin: (a) => Math.asin(a),
  acos: (a) => Math.acos(a),
  atan: (a) => Math.atan(a),
  sinh: (a) => Math.sinh(a),
  cosh: (a) => Math.cosh(a),
  tanh: (a) => Math.tanh(a),
  exp: (a) => Math.exp(a),
  ln: (a) => Math.log(a),
  log: (a) => Math.log(a),
  log10: (a) => Math.log10(a),
  log2: (a) => Math.log2(a),
  sqrt: (a) => Math.sqrt(a),
  cbrt: (a) => Math.cbrt(a),
  abs: (a) => Math.abs(a),
  floor: (a) => Math.floor(a),
  ceil: (a) => Math.ceil(a),
  round: (a) => Math.round(a),
  sign: (a) => Math.sign(a),
  sigmoid: (a) => 1 / (1 + Math.exp(-a)),
  relu: (a) => Math.max(0, a),
  softplus: (a) => Math.log1p(Math.exp(Math.min(50, a))),
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
};

function tokenizeMath(expr: string): MathToken[] | null {
  const clean = expr
    .trim()
    .replace(/^y\s*=\s*/i, '')
    .replace(/^f\s*\(\s*x\s*\)\s*=\s*/i, '')
    .replace(/\*\*/g, '^')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, 'pi');

  if (!clean || clean.length > 200) return null;

  const raw: MathToken[] = [];
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let start = i;
      while (i < clean.length && /[0-9.]/.test(clean[i])) i += 1;
      if (i < clean.length && (clean[i] === 'e' || clean[i] === 'E')) {
        const next = clean[i + 1];
        if (next && /[0-9+-]/.test(next)) {
          i += 1;
          if (clean[i] === '+' || clean[i] === '-') i += 1;
          while (i < clean.length && /[0-9]/.test(clean[i])) i += 1;
        }
      }
      const num = Number(clean.slice(start, i));
      if (!Number.isFinite(num)) return null;
      raw.push({ type: 'num', value: num });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let start = i;
      while (i < clean.length && /[a-zA-Z0-9_]/.test(clean[i])) i += 1;
      raw.push({ type: 'ident', value: clean.slice(start, i).toLowerCase() });
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      raw.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      raw.push({ type: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      raw.push({ type: 'rparen' });
      i += 1;
      continue;
    }
    if (ch === ',') {
      raw.push({ type: 'comma' });
      i += 1;
      continue;
    }
    // Reject any unrecognized character (no semicolons, quotes, brackets, braces, etc.)
    return null;
  }

  // Insert implicit multiplication tokens (e.g., 2x -> 2 * x, 2(x+1) -> 2 * (x+1), (x)(x+1))
  const out: MathToken[] = [];
  for (let idx = 0; idx < raw.length; idx += 1) {
    const prev = out[out.length - 1];
    const curr = raw[idx];
    const prevIsVal =
      prev &&
      (prev.type === 'num' ||
        prev.type === 'rparen' ||
        (prev.type === 'ident' && !(prev.value in MATH_FUNCS)));
    const currStartsVal =
      curr.type === 'lparen' || curr.type === 'ident' || curr.type === 'num';
    if (prevIsVal && currStartsVal) {
      out.push({ type: 'op', value: '*' });
    }
    out.push(curr);
  }
  return out;
}

export function evaluateMathExpression(expr: string, xVal: number): number | null {
  const tokens = tokenizeMath(expr);
  if (!tokens || tokens.length === 0) return null;

  let pos = 0;
  let depth = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number => {
    depth += 1;
    if (depth > 40) throw new Error('depth');
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek() as { value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { type: 'op'; value: '+' | '-' }).value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    depth -= 1;
    return left;
  };

  const parseTerm = (): number => {
    let left = parseUnary();
    while (peek()?.type === 'op' && (peek() as { value: string }).value.match(/^[*/]$/)) {
      const op = (consume() as { type: 'op'; value: '*' | '/' }).value;
      const right = parseUnary();
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };

  const parseUnary = (): number => {
    if (peek()?.type === 'op' && ((peek() as { value: string }).value === '+' || (peek() as { value: string }).value === '-')) {
      const op = (consume() as { type: 'op'; value: '+' | '-' }).value;
      const val = parseUnary();
      return op === '-' ? -val : val;
    }
    return parsePower();
  };

  const parsePower = (): number => {
    const base = parsePrimary();
    if (peek()?.type === 'op' && (peek() as { value: string }).value === '^') {
      consume();
      const exp = parseUnary();
      return Math.pow(base, exp);
    }
    return base;
  };

  const parsePrimary = (): number => {
    const tok = peek();
    if (!tok) throw new Error('eof');
    if (tok.type === 'num') {
      consume();
      return tok.value;
    }
    if (tok.type === 'lparen') {
      consume();
      const val = parseExpr();
      if (peek()?.type !== 'rparen') throw new Error('rparen');
      consume();
      return val;
    }
    if (tok.type === 'ident') {
      consume();
      if (tok.value === 'x') return xVal;
      if (tok.value in MATH_CONSTANTS) return MATH_CONSTANTS[tok.value];
      const fn = MATH_FUNCS[tok.value];
      if (!fn) throw new Error('unknown');
      if (peek()?.type !== 'lparen') throw new Error('fn-lparen');
      consume();
      const args: number[] = [];
      if (peek()?.type !== 'rparen') {
        args.push(parseExpr());
        while (peek()?.type === 'comma') {
          consume();
          args.push(parseExpr());
        }
      }
      if (peek()?.type !== 'rparen') throw new Error('fn-rparen');
      consume();
      if (args.length === 0) throw new Error('fn-args');
      return fn(...args);
    }
    throw new Error('unexpected');
  };

  try {
    const result = parseExpr();
    if (pos !== tokens.length) return null;
    return Number.isFinite(result) ? result : null;
  } catch {
    return null;
  }
}

/* ============================================================================
 * 1. Interactive Quiz Widget
 * ========================================================================== */

function QuizWidget({ data }: { data: QuizWidgetData }) {
  const [selected, setSelected] = useState<Record<number, number>>({});
  const [hintsOpen, setHintsOpen] = useState<Record<number, boolean>>({});

  const answeredCount = Object.keys(selected).length;
  const correctCount = data.questions.reduce(
    (sum, q, idx) => sum + (selected[idx] === q.correctIndex ? 1 : 0),
    0
  );

  const resetQuiz = () => {
    setSelected({});
    setHintsOpen({});
  };

  return (
    <div className="agui-card agui-quiz" data-agui-widget="render_quiz">
      <div className="agui-card-header">
        <div className="agui-card-title-wrap">
          <ListChecks size={15} className="agui-icon-accent" />
          <span className="agui-card-title">{data.title}</span>
        </div>
        <div className="agui-header-actions">
          <span className="agui-pill">
            {answeredCount}/{data.questions.length} · {correctCount} correct
          </span>
          {answeredCount > 0 && (
            <button
              type="button"
              className="agui-icon-btn"
              data-action="agui-quiz-reset"
              onClick={resetQuiz}
              title="Retake quiz"
            >
              <RotateCcw size={13} />
            </button>
          )}
        </div>
      </div>

      <div className="agui-quiz-list">
        {data.questions.map((q, qIdx) => {
          const chosen = selected[qIdx];
          const isAnswered = chosen !== undefined;
          const isRight = chosen === q.correctIndex;
          return (
            <div key={qIdx} className="agui-quiz-q">
              <div className="agui-quiz-q-prompt">
                {data.questions.length > 1 && <span className="agui-quiz-q-num">Q{qIdx + 1}</span>}
                <span>{q.question}</span>
              </div>
              <div className="agui-quiz-options">
                {q.options.map((opt, optIdx) => {
                  const isChosen = chosen === optIdx;
                  const isCorrectOpt = optIdx === q.correctIndex;
                  let stateClass = '';
                  if (isAnswered) {
                    if (isCorrectOpt) stateClass = 'correct';
                    else if (isChosen) stateClass = 'wrong';
                    else stateClass = 'muted';
                  }
                  const letter = String.fromCharCode(65 + optIdx);
                  return (
                    <button
                      key={optIdx}
                      type="button"
                      className={`agui-quiz-opt ${stateClass}`}
                      data-action="agui-quiz-option"
                      onClick={() => setSelected((prev) => ({ ...prev, [qIdx]: optIdx }))}
                    >
                      <span className="agui-quiz-opt-letter">{letter}</span>
                      <span className="agui-quiz-opt-text">{opt}</span>
                      {isAnswered && isCorrectOpt && <CheckCircle2 size={15} className="agui-opt-icon ok" />}
                      {isAnswered && isChosen && !isCorrectOpt && <XCircle size={15} className="agui-opt-icon err" />}
                    </button>
                  );
                })}
              </div>

              {q.hint && !isAnswered && (
                <div className="agui-quiz-hint-wrap">
                  <button
                    type="button"
                    className="agui-text-btn"
                    data-action="agui-quiz-hint"
                    onClick={() => setHintsOpen((prev) => ({ ...prev, [qIdx]: !prev[qIdx] }))}
                  >
                    <HelpCircle size={13} />
                    <span>{hintsOpen[qIdx] ? 'Hide hint' : 'Show hint'}</span>
                  </button>
                  {hintsOpen[qIdx] && <p className="agui-quiz-hint">{q.hint}</p>}
                </div>
              )}

              {isAnswered && (
                <div className={`agui-quiz-explain ${isRight ? 'correct' : 'wrong'}`}>
                  <strong>{isRight ? 'Correct.' : 'Not quite.'}</strong> {q.explanation}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. Interactive SVG Chart & Math Function Plotter Widget
 * ========================================================================== */

function formatAxisTick(n: number): string {
  if (!Number.isFinite(n)) return '';
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1)}k`;
  if (Math.abs(n) < 1e-9) return '0';
  return Number.isInteger(n) ? String(n) : n.toFixed(Math.abs(n) < 10 ? 2 : 1).replace(/\.?0+$/, '');
}

function ChartSvgCanvas({ data, expanded = false }: { data: ChartWidgetData; expanded?: boolean }) {
  const [hoverInfo, setHoverInfo] = useState<{ label: string; x: number; y: number } | null>(null);
  const width = expanded ? 720 : 480;
  const height = expanded ? 360 : 240;
  const pad = { top: 20, right: 20, bottom: data.xLabel ? 46 : 32, left: data.yLabel ? 56 : 44 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const curves = useMemo(() => {
    if (data.chartType !== 'function' || data.functions.length === 0) return [];
    const SAMPLES = 160;
    return data.functions.map((fn, idx) => {
      const pts: Array<{ x: number; y: number }> = [];
      const step = (fn.domainMax - fn.domainMin) / SAMPLES;
      for (let i = 0; i <= SAMPLES; i += 1) {
        const x = fn.domainMin + step * i;
        const y = evaluateMathExpression(fn.expression, x);
        if (y !== null && Number.isFinite(y) && Math.abs(y) < 1e6) {
          pts.push({ x, y });
        }
      }
      return {
        name: fn.name,
        expression: fn.expression,
        color: fn.color || CHART_PALETTE[idx % CHART_PALETTE.length],
        pts,
        domainMin: fn.domainMin,
        domainMax: fn.domainMax,
      };
    });
  }, [data.chartType, data.functions]);

  // Pie chart mode
  if (data.chartType === 'pie' && data.series.length > 0) {
    const rawPts = data.series[0].data.filter((d) => d.y > 0);
    const total = rawPts.reduce((s, d) => s + d.y, 0) || 1;
    const cx = width * 0.34;
    const cy = height * 0.5;
    const r = Math.min(width * 0.28, height * 0.4);
    let angle = -Math.PI / 2;

    const slices = rawPts.map((pt, i) => {
      const frac = pt.y / total;
      const startAngle = angle;
      const endAngle = angle + frac * Math.PI * 2;
      angle = endAngle;
      const x1 = cx + r * Math.cos(startAngle);
      const y1 = cy + r * Math.sin(startAngle);
      const x2 = cx + r * Math.cos(endAngle);
      const y2 = cy + r * Math.sin(endAngle);
      const largeArc = frac > 0.5 ? 1 : 0;
      const d =
        rawPts.length === 1
          ? `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy}`
          : `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
      return {
        d,
        color: CHART_PALETTE[i % CHART_PALETTE.length],
        label: String(pt.label || pt.x),
        value: pt.y,
        pct: Math.round(frac * 1000) / 10,
      };
    });

    return (
      <div className="agui-chart-wrap">
        <svg viewBox={`0 0 ${width} ${height}`} className="agui-chart-svg" role="img" aria-label={data.title}>
          {slices.map((sl, idx) => (
            <path
              key={idx}
              d={sl.d}
              fill={sl.color}
              stroke="#fffdf9"
              strokeWidth="2"
              className="agui-chart-slice"
              onMouseEnter={() =>
                setHoverInfo({ label: `${sl.label}: ${formatAxisTick(sl.value)} (${sl.pct}%)`, x: cx, y: 16 })
              }
              onMouseLeave={() => setHoverInfo(null)}
            />
          ))}
          <circle cx={cx} cy={cy} r={r * 0.45} fill="#fffdf9" />
          <g transform={`translate(${width * 0.65}, ${Math.max(24, (height - slices.length * 22) / 2)})`}>
            {slices.map((sl, idx) => (
              <g key={idx} transform={`translate(0, ${idx * 22})`}>
                <rect width="10" height="10" rx="2" y="2" fill={sl.color} />
                <text x="16" y="11" className="agui-chart-legend-txt">
                  {sl.label.slice(0, 22)} ({sl.pct}%)
                </text>
              </g>
            ))}
          </g>
        </svg>
        {hoverInfo && <div className="agui-chart-readout">{hoverInfo.label}</div>}
      </div>
    );
  }

  // Function plot mode
  if (data.chartType === 'function' && curves.length > 0) {

    const allPts = curves.flatMap((c) => c.pts);
    if (allPts.length === 0) {
      return <div className="agui-chart-empty">Unable to evaluate function expression safely.</div>;
    }

    const xMin = Math.min(...curves.map((c) => c.domainMin));
    const xMax = Math.max(...curves.map((c) => c.domainMax));
    let yMin = Math.min(...allPts.map((p) => p.y));
    let yMax = Math.max(...allPts.map((p) => p.y));
    if (Math.abs(yMax - yMin) < 1e-6) {
      yMin -= 1;
      yMax += 1;
    } else {
      const yPad = (yMax - yMin) * 0.1;
      yMin -= yPad;
      yMax += yPad;
    }

    const sx = (x: number) => pad.left + ((x - xMin) / (xMax - xMin || 1)) * plotW;
    const sy = (y: number) => pad.top + plotH - ((y - yMin) / (yMax - yMin || 1)) * plotH;

    const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => xMin + (xMax - xMin) * t);
    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => yMin + (yMax - yMin) * t);

    const handleMove = (e: React.MouseEvent<SVGSVGElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = ((e.clientX - rect.left) / rect.width) * width;
      if (relX < pad.left || relX > width - pad.right) {
        setHoverInfo(null);
        return;
      }
      const xVal = xMin + ((relX - pad.left) / plotW) * (xMax - xMin);
      const vals = curves
        .map((c) => {
          const yv = evaluateMathExpression(c.expression, xVal);
          return yv !== null ? `${c.name}: ${formatAxisTick(yv)}` : null;
        })
        .filter(Boolean)
        .join(' · ');
      if (vals) {
        setHoverInfo({ label: `x = ${formatAxisTick(xVal)} → ${vals}`, x: relX, y: pad.top });
      }
    };

    return (
      <div className="agui-chart-wrap">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="agui-chart-svg"
          role="img"
          aria-label={data.title}
          onMouseMove={handleMove}
          onMouseLeave={() => setHoverInfo(null)}
        >
          {/* Grid */}
          {yTicks.map((t, i) => (
            <g key={`yg-${i}`}>
              <line x1={pad.left} x2={width - pad.right} y1={sy(t)} y2={sy(t)} className="agui-chart-grid" />
              <text x={pad.left - 8} y={sy(t) + 4} textAnchor="end" className="agui-chart-tick">
                {formatAxisTick(t)}
              </text>
            </g>
          ))}
          {xTicks.map((t, i) => (
            <g key={`xg-${i}`}>
              <line x1={sx(t)} x2={sx(t)} y1={pad.top} y2={pad.top + plotH} className="agui-chart-grid" />
              <text x={sx(t)} y={pad.top + plotH + 16} textAnchor="middle" className="agui-chart-tick">
                {formatAxisTick(t)}
              </text>
            </g>
          ))}

          {/* Origin axes */}
          {yMin <= 0 && yMax >= 0 && (
            <line x1={pad.left} x2={width - pad.right} y1={sy(0)} y2={sy(0)} className="agui-chart-axis-zero" />
          )}
          {xMin <= 0 && xMax >= 0 && (
            <line x1={sx(0)} x2={sx(0)} y1={pad.top} y2={pad.top + plotH} className="agui-chart-axis-zero" />
          )}

          {/* Curves */}
          {curves.map((c, idx) => {
            const pathD = c.pts
              .map((p, i) => `${i === 0 ? 'M' : 'L'} ${sx(p.x).toFixed(2)} ${sy(p.y).toFixed(2)}`)
              .join(' ');
            return (
              <path
                key={idx}
                d={pathD}
                fill="none"
                stroke={c.color}
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          })}

          {hoverInfo && (
            <line
              x1={hoverInfo.x}
              x2={hoverInfo.x}
              y1={pad.top}
              y2={pad.top + plotH}
              stroke="#c2410c"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          )}

          {data.xLabel && (
            <text x={pad.left + plotW / 2} y={height - 6} textAnchor="middle" className="agui-chart-axis-label">
              {data.xLabel}
            </text>
          )}
          {data.yLabel && (
            <text
              x={14}
              y={pad.top + plotH / 2}
              textAnchor="middle"
              transform={`rotate(-90 14 ${pad.top + plotH / 2})`}
              className="agui-chart-axis-label"
            >
              {data.yLabel}
            </text>
          )}
        </svg>

        <div className="agui-chart-footer">
          <div className="agui-chart-legend">
            {curves.map((c, idx) => (
              <span key={idx} className="agui-chart-legend-item">
                <span className="agui-chart-swatch" style={{ backgroundColor: c.color }} />
                <span>{c.name}</span>
                <code>y = {c.expression}</code>
              </span>
            ))}
          </div>
          {hoverInfo && <div className="agui-chart-readout">{hoverInfo.label}</div>}
        </div>
      </div>
    );
  }

  // Bar / Line / Area / Scatter modes
  const series = data.series;
  if (series.length === 0) {
    return <div className="agui-chart-empty">No data points provided for this chart.</div>;
  }

  const allPoints = series.flatMap((s) => s.data);
  const allNumericX =
    data.chartType === 'scatter' ||
    allPoints.every((p) => typeof p.x === 'number' || (typeof p.x === 'string' && p.x !== '' && !Number.isNaN(Number(p.x))));

  let yMin = Math.min(0, ...allPoints.map((p) => p.y));
  let yMax = Math.max(...allPoints.map((p) => p.y));
  if (data.chartType === 'line' || data.chartType === 'scatter') {
    const rawMin = Math.min(...allPoints.map((p) => p.y));
    if (rawMin > 0 && rawMin > (yMax - rawMin) * 0.5) {
      yMin = rawMin - (yMax - rawMin) * 0.15;
    }
  }
  if (Math.abs(yMax - yMin) < 1e-6) {
    yMax = yMin + 1;
  } else {
    yMax += (yMax - yMin) * 0.1;
  }

  const sy = (y: number) => pad.top + plotH - ((y - yMin) / (yMax - yMin || 1)) * plotH;
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => yMin + (yMax - yMin) * t);

  const categories = Array.from(new Set(allPoints.map((p) => String(p.x))));
  const numXs = allNumericX ? allPoints.map((p) => Number(p.x)) : [];
  const xMinNum = allNumericX ? Math.min(...numXs) : 0;
  const xMaxNum = allNumericX ? Math.max(...numXs) : Math.max(1, categories.length - 1);

  const sxPoint = (x: string | number, idxFallback: number) => {
    if (data.chartType === 'bar') {
      const catIdx = Math.max(0, categories.indexOf(String(x)));
      const slotW = plotW / Math.max(1, categories.length);
      return pad.left + slotW * (catIdx + 0.5);
    }
    if (allNumericX && xMaxNum > xMinNum) {
      return pad.left + ((Number(x) - xMinNum) / (xMaxNum - xMinNum)) * plotW;
    }
    const catIdx = Math.max(0, categories.indexOf(String(x)));
    const denom = Math.max(1, categories.length - 1);
    return pad.left + ((catIdx >= 0 ? catIdx : idxFallback) / denom) * plotW;
  };

  return (
    <div className="agui-chart-wrap">
      <svg viewBox={`0 0 ${width} ${height}`} className="agui-chart-svg" role="img" aria-label={data.title}>
        {/* Horizontal grid */}
        {yTicks.map((t, i) => (
          <g key={`y-${i}`}>
            <line x1={pad.left} x2={width - pad.right} y1={sy(t)} y2={sy(t)} className="agui-chart-grid" />
            <text x={pad.left - 8} y={sy(t) + 4} textAnchor="end" className="agui-chart-tick">
              {formatAxisTick(t)}
            </text>
          </g>
        ))}

        {/* X axis ticks */}
        {categories.slice(0, 12).map((cat, idx) => {
          const step = Math.max(1, Math.ceil(categories.length / 7));
          if (idx % step !== 0 && idx !== categories.length - 1) return null;
          const xPos = sxPoint(cat, idx);
          return (
            <text key={`x-${idx}`} x={xPos} y={pad.top + plotH + 16} textAnchor="middle" className="agui-chart-tick">
              {cat.length > 12 ? `${cat.slice(0, 11)}…` : cat}
            </text>
          );
        })}

        {/* Bars */}
        {data.chartType === 'bar' &&
          series.map((s, sIdx) => {
            const color = s.color || CHART_PALETTE[sIdx % CHART_PALETTE.length];
            const slotW = plotW / Math.max(1, categories.length);
            const groupW = Math.min(slotW * 0.72, 64);
            const barW = Math.max(6, groupW / Math.max(1, series.length) - 2);
            const zeroY = sy(Math.max(yMin, Math.min(yMax, 0)));
            return (
              <g key={sIdx}>
                {s.data.map((pt, pIdx) => {
                  const center = sxPoint(pt.x, pIdx);
                  const bx = center - groupW / 2 + sIdx * (barW + 2);
                  const by = sy(pt.y);
                  const topY = Math.min(by, zeroY);
                  const barH = Math.max(2, Math.abs(zeroY - by));
                  return (
                    <rect
                      key={pIdx}
                      x={bx}
                      y={topY}
                      width={barW}
                      height={barH}
                      rx="3"
                      fill={color}
                      className="agui-chart-bar"
                      onMouseEnter={() =>
                        setHoverInfo({
                          label: `${s.name} · ${pt.label || pt.x}: ${formatAxisTick(pt.y)}`,
                          x: bx + barW / 2,
                          y: topY,
                        })
                      }
                      onMouseLeave={() => setHoverInfo(null)}
                    />
                  );
                })}
              </g>
            );
          })}

        {/* Line / Area */}
        {(data.chartType === 'line' || data.chartType === 'area') &&
          series.map((s, sIdx) => {
            const color = s.color || CHART_PALETTE[sIdx % CHART_PALETTE.length];
            const coords = s.data.map((pt, pIdx) => ({
              x: sxPoint(pt.x, pIdx),
              y: sy(pt.y),
              pt,
            }));
            const lineD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(2)} ${c.y.toFixed(2)}`).join(' ');
            const baseY = sy(Math.max(yMin, 0));
            const areaD =
              coords.length > 0
                ? `${lineD} L ${coords[coords.length - 1].x.toFixed(2)} ${baseY.toFixed(2)} L ${coords[0].x.toFixed(2)} ${baseY.toFixed(2)} Z`
                : '';
            return (
              <g key={sIdx}>
                {data.chartType === 'area' && areaD && (
                  <path d={areaD} fill={color} fillOpacity="0.14" />
                )}
                <path
                  d={lineD}
                  fill="none"
                  stroke={color}
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {coords.map((c, i) => (
                  <circle
                    key={i}
                    cx={c.x}
                    cy={c.y}
                    r="4"
                    fill="#fffdf9"
                    stroke={color}
                    strokeWidth="2"
                    className="agui-chart-dot"
                    onMouseEnter={() =>
                      setHoverInfo({
                        label: `${s.name} · ${c.pt.label || c.pt.x}: ${formatAxisTick(c.pt.y)}`,
                        x: c.x,
                        y: c.y,
                      })
                    }
                    onMouseLeave={() => setHoverInfo(null)}
                  />
                ))}
              </g>
            );
          })}

        {/* Scatter */}
        {data.chartType === 'scatter' &&
          series.map((s, sIdx) => {
            const color = s.color || CHART_PALETTE[sIdx % CHART_PALETTE.length];
            return (
              <g key={sIdx}>
                {s.data.map((pt, pIdx) => {
                  const cx = sxPoint(pt.x, pIdx);
                  const cy = sy(pt.y);
                  return (
                    <circle
                      key={pIdx}
                      cx={cx}
                      cy={cy}
                      r="5"
                      fill={color}
                      fillOpacity="0.82"
                      stroke="#fffdf9"
                      strokeWidth="1.5"
                      className="agui-chart-dot"
                      onMouseEnter={() =>
                        setHoverInfo({
                          label: `${s.name} · (${pt.x}, ${formatAxisTick(pt.y)})${pt.label ? ` — ${pt.label}` : ''}`,
                          x: cx,
                          y: cy,
                        })
                      }
                      onMouseLeave={() => setHoverInfo(null)}
                    />
                  );
                })}
              </g>
            );
          })}

        {data.xLabel && (
          <text x={pad.left + plotW / 2} y={height - 6} textAnchor="middle" className="agui-chart-axis-label">
            {data.xLabel}
          </text>
        )}
        {data.yLabel && (
          <text
            x={14}
            y={pad.top + plotH / 2}
            textAnchor="middle"
            transform={`rotate(-90 14 ${pad.top + plotH / 2})`}
            className="agui-chart-axis-label"
          >
            {data.yLabel}
          </text>
        )}
      </svg>

      <div className="agui-chart-footer">
        <div className="agui-chart-legend">
          {series.map((s, idx) => (
            <span key={idx} className="agui-chart-legend-item">
              <span
                className="agui-chart-swatch"
                style={{ backgroundColor: s.color || CHART_PALETTE[idx % CHART_PALETTE.length] }}
              />
              <span>{s.name}</span>
            </span>
          ))}
        </div>
        {hoverInfo && <div className="agui-chart-readout">{hoverInfo.label}</div>}
      </div>
    </div>
  );
}

function ChartWidget({ data }: { data: ChartWidgetData }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="agui-card agui-chart" data-agui-widget="render_chart">
      <div className="agui-card-header">
        <div className="agui-card-title-wrap">
          <BarChart3 size={15} className="agui-icon-accent" />
          <span className="agui-card-title">{data.title}</span>
        </div>
        <div className="agui-header-actions">
          <span className="agui-pill">{data.chartType}</span>
          <button
            type="button"
            className="agui-icon-btn"
            data-action="agui-chart-expand"
            onClick={() => setExpanded(true)}
            title="Expand chart"
          >
            <Maximize2 size={13} />
          </button>
        </div>
      </div>
      {data.subtitle && <p className="agui-card-subtitle">{data.subtitle}</p>}
      <ChartSvgCanvas data={data} />

      {expanded && (
        <div className="agui-modal-backdrop" onClick={() => setExpanded(false)}>
          <div className="agui-modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="agui-modal-header">
              <strong>{data.title}</strong>
              <button type="button" className="agui-icon-btn" onClick={() => setExpanded(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            {data.subtitle && <p className="agui-card-subtitle">{data.subtitle}</p>}
            <ChartSvgCanvas data={data} expanded />
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 3. Sandboxed Interactive HTML/CSS/JS/SVG Visual Widget
 * ========================================================================== */

function buildSandboxedHtmlDoc(rawHtml: string): string {
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:;">`;
  const baseStyle = `<style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 12px;
      background: #fffdf9;
      color: #1c1917;
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      font-size: 13.5px;
      line-height: 1.5;
    }
    button, input, select { font-family: inherit; }
  </style>`;

  if (/<html[\s>]/i.test(rawHtml)) {
    if (/<head[\s>]/i.test(rawHtml)) {
      return rawHtml.replace(/<head([^>]*)>/i, `<head$1>${cspMeta}${baseStyle}`);
    }
    return rawHtml.replace(/<html([^>]*)>/i, `<html$1><head>${cspMeta}${baseStyle}</head>`);
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
${cspMeta}
${baseStyle}
</head>
<body>
${rawHtml}
</body>
</html>`;
}

function InteractiveHtmlWidget({ data }: { data: InteractiveHtmlWidgetData }) {
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [reloadKey, setReloadKey] = useState(0);
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const srcDoc = useMemo(() => buildSandboxedHtmlDoc(data.html), [data.html]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(data.html);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div className="agui-card agui-html" data-agui-widget="render_interactive_html">
      <div className="agui-card-header">
        <div className="agui-card-title-wrap">
          <Sparkles size={15} className="agui-icon-accent" />
          <span className="agui-card-title">{data.title}</span>
        </div>
        <div className="agui-header-actions">
          <button
            type="button"
            className={`agui-mini-tab ${viewMode === 'preview' ? 'active' : ''}`}
            data-action="agui-html-preview"
            onClick={() => setViewMode('preview')}
          >
            <Eye size={12} /> Preview
          </button>
          <button
            type="button"
            className={`agui-mini-tab ${viewMode === 'code' ? 'active' : ''}`}
            data-action="agui-html-code"
            onClick={() => setViewMode('code')}
          >
            <Code2 size={12} /> Code
          </button>
          <button
            type="button"
            className="agui-icon-btn"
            data-action="agui-html-reset"
            onClick={() => setReloadKey((k) => k + 1)}
            title="Reset simulation"
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            className="agui-icon-btn"
            data-action="agui-html-copy"
            onClick={handleCopy}
            title="Copy HTML"
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
          </button>
          <button
            type="button"
            className="agui-icon-btn"
            data-action="agui-html-expand"
            onClick={() => setExpanded(true)}
            title="Expand interactive visual"
          >
            <Maximize2 size={13} />
          </button>
        </div>
      </div>

      {data.description && <p className="agui-card-subtitle">{data.description}</p>}

      {viewMode === 'preview' ? (
        <div className="agui-iframe-shell">
          <iframe
            key={reloadKey}
            title={data.title}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={srcDoc}
            style={{ height: `${data.height}px` }}
            className="agui-iframe"
          />
        </div>
      ) : (
        <pre className="agui-html-code">
          <code>{data.html}</code>
        </pre>
      )}

      {expanded && (
        <div className="agui-modal-backdrop" onClick={() => setExpanded(false)}>
          <div className="agui-modal-box agui-modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="agui-modal-header">
              <strong>{data.title}</strong>
              <div className="agui-header-actions">
                <button
                  type="button"
                  className="agui-icon-btn"
                  onClick={() => setReloadKey((k) => k + 1)}
                  title="Reset"
                >
                  <RotateCcw size={14} />
                </button>
                <button type="button" className="agui-icon-btn" onClick={() => setExpanded(false)} aria-label="Close">
                  <X size={16} />
                </button>
              </div>
            </div>
            <iframe
              key={`exp-${reloadKey}`}
              title={`${data.title} (expanded)`}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              srcDoc={srcDoc}
              style={{ height: '65vh' }}
              className="agui-iframe"
            />
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 4. Interactive Step-by-Step Walkthrough Widget
 * ========================================================================== */

function StepWalkthroughWidget({ data }: { data: StepWalkthroughWidgetData }) {
  const [stepIdx, setStepIdx] = useState(0);
  const [showAll, setShowAll] = useState(false);

  const clamped = Math.max(0, Math.min(stepIdx, data.steps.length - 1));
  const current = data.steps[clamped];

  return (
    <div className="agui-card agui-steps" data-agui-widget="render_step_walkthrough">
      <div className="agui-card-header">
        <div className="agui-card-title-wrap">
          <Layers size={15} className="agui-icon-accent" />
          <span className="agui-card-title">{data.title}</span>
        </div>
        <div className="agui-header-actions">
          <span className="agui-pill">
            {showAll ? `${data.steps.length} steps` : `Step ${clamped + 1} of ${data.steps.length}`}
          </span>
          <button
            type="button"
            className="agui-text-btn"
            data-action="agui-steps-toggle-all"
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? 'Step view' : 'Show all'}
          </button>
        </div>
      </div>

      {data.subtitle && <p className="agui-card-subtitle">{data.subtitle}</p>}

      {showAll ? (
        <div className="agui-steps-all">
          {data.steps.map((st, idx) => (
            <div key={idx} className="agui-step-card">
              <div className="agui-step-heading">
                <span className="agui-step-badge">{idx + 1}</span>
                <strong>{st.title}</strong>
              </div>
              <p className="agui-step-body">{st.body}</p>
              {st.formula && <div className="agui-step-formula">{st.formula}</div>}
              {st.takeaway && <div className="agui-step-takeaway">{st.takeaway}</div>}
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="agui-step-dots" role="tablist" aria-label="Walkthrough steps">
            {data.steps.map((st, idx) => (
              <button
                key={idx}
                type="button"
                role="tab"
                aria-selected={idx === clamped}
                className={`agui-step-dot ${idx === clamped ? 'active' : idx < clamped ? 'visited' : ''}`}
                data-action="agui-steps-select"
                onClick={() => setStepIdx(idx)}
                title={`Step ${idx + 1}: ${st.title}`}
              >
                {idx + 1}
              </button>
            ))}
          </div>

          <div className="agui-step-card">
            <div className="agui-step-heading">
              <span className="agui-step-badge">{clamped + 1}</span>
              <strong>{current.title}</strong>
            </div>
            <p className="agui-step-body">{current.body}</p>
            {current.formula && <div className="agui-step-formula">{current.formula}</div>}
            {current.takeaway && <div className="agui-step-takeaway">{current.takeaway}</div>}
          </div>

          <div className="agui-step-nav">
            <button
              type="button"
              className="agui-nav-btn"
              data-action="agui-steps-prev"
              disabled={clamped === 0}
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            >
              <ChevronLeft size={14} /> Previous
            </button>
            <button
              type="button"
              className="agui-nav-btn primary"
              data-action="agui-steps-next"
              disabled={clamped >= data.steps.length - 1}
              onClick={() => setStepIdx((i) => Math.min(data.steps.length - 1, i + 1))}
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/* ============================================================================
 * 5. Visual Formula & Interactive Symbol Breakdown Widget
 * ========================================================================== */

function EquationWidget({ data }: { data: EquationWidgetData }) {
  const [activeIdx, setActiveIdx] = useState(0);
  const activeVar = data.variables[activeIdx] || null;

  return (
    <div className="agui-card agui-equation" data-agui-widget="render_equation">
      <div className="agui-card-header">
        <div className="agui-card-title-wrap">
          <Sigma size={15} className="agui-icon-accent" />
          <span className="agui-card-title">{data.title}</span>
        </div>
        <span className="agui-pill">Formula</span>
      </div>

      <div className="agui-formula-display">{data.formula}</div>
      {data.summary && <p className="agui-card-subtitle">{data.summary}</p>}

      {data.variables.length > 0 && (
        <div className="agui-eq-vars">
          <div className="agui-eq-chips" role="tablist" aria-label="Equation symbols">
            {data.variables.map((v, idx) => (
              <button
                key={idx}
                type="button"
                role="tab"
                aria-selected={idx === activeIdx}
                className={`agui-eq-chip ${idx === activeIdx ? 'active' : ''}`}
                data-action="agui-equation-symbol"
                onClick={() => setActiveIdx(idx)}
              >
                <code>{v.symbol}</code>
                <span>{v.name}</span>
              </button>
            ))}
          </div>
          {activeVar && (
            <div className="agui-eq-detail">
              <div className="agui-eq-detail-head">
                <code className="agui-eq-sym-lg">{activeVar.symbol}</code>
                <strong>{activeVar.name}</strong>
              </div>
              <p className="agui-eq-meaning">{activeVar.meaning}</p>
              {activeVar.example && (
                <div className="agui-eq-example">
                  <strong>Example:</strong> {activeVar.example}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 6. Side-by-Side Concept Comparison Matrix Widget
 * ========================================================================== */

function ComparisonWidget({ data }: { data: ComparisonWidgetData }) {
  return (
    <div className="agui-card agui-compare" data-agui-widget="render_comparison">
      <div className="agui-card-header">
        <div className="agui-card-title-wrap">
          <GitCompare size={15} className="agui-icon-accent" />
          <span className="agui-card-title">{data.title}</span>
        </div>
        <span className="agui-pill">{data.items.length} concepts</span>
      </div>

      <div className="agui-compare-grid">
        {data.items.map((item, idx) => (
          <div key={idx} className="agui-compare-col">
            <div className="agui-compare-col-head">
              <strong>{item.name}</strong>
              {item.badge && <span className="agui-compare-badge">{item.badge}</span>}
            </div>
            {item.summary && <p className="agui-compare-summary">{item.summary}</p>}
            {item.pros.length > 0 && (
              <div className="agui-compare-list pros">
                <span className="agui-compare-list-label">Strengths</span>
                <ul>
                  {item.pros.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              </div>
            )}
            {item.cons.length > 0 && (
              <div className="agui-compare-list cons">
                <span className="agui-compare-list-label">Trade-offs</span>
                <ul>
                  {item.cons.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
            {item.bestFor && (
              <div className="agui-compare-best">
                <strong>Best for:</strong> {item.bestFor}
              </div>
            )}
          </div>
        ))}
      </div>

      {data.rows.length > 0 && (
        <div className="agui-compare-table-wrap">
          <table className="agui-compare-table">
            <thead>
              <tr>
                <th>Dimension</th>
                {data.items.map((it, i) => (
                  <th key={i}>{it.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  <td className="agui-compare-dim">{row.dimension}</td>
                  {data.items.map((_, cIdx) => (
                    <td key={cIdx}>{row.values[cIdx] ?? '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 7. Interactive Flashcards Deck Widget
 * ========================================================================== */

function FlashcardsWidget({ data }: { data: FlashcardsWidgetData }) {
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [status, setStatus] = useState<Record<number, 'got' | 'review'>>({});

  const clamped = Math.max(0, Math.min(idx, data.cards.length - 1));
  const card = data.cards[clamped];
  const masteredCount = Object.values(status).filter((s) => s === 'got').length;

  const go = (nextIdx: number) => {
    setIdx(Math.max(0, Math.min(data.cards.length - 1, nextIdx)));
    setFlipped(false);
    setShowHint(false);
  };

  const mark = (val: 'got' | 'review') => {
    setStatus((prev) => ({ ...prev, [clamped]: val }));
    if (clamped < data.cards.length - 1) {
      go(clamped + 1);
    }
  };

  return (
    <div className="agui-card agui-flashcards" data-agui-widget="render_flashcards">
      <div className="agui-card-header">
        <div className="agui-card-title-wrap">
          <BookOpen size={15} className="agui-icon-accent" />
          <span className="agui-card-title">{data.title}</span>
        </div>
        <div className="agui-header-actions">
          <span className="agui-pill">
            {clamped + 1}/{data.cards.length} · {masteredCount} mastered
          </span>
          {Object.keys(status).length > 0 && (
            <button
              type="button"
              className="agui-icon-btn"
              data-action="agui-flashcards-reset"
              onClick={() => {
                setStatus({});
                go(0);
              }}
              title="Reset deck"
            >
              <RotateCcw size={13} />
            </button>
          )}
        </div>
      </div>

      <button
        type="button"
        className={`agui-flashcard-face ${flipped ? 'flipped' : ''}`}
        data-action="agui-flashcard-flip"
        onClick={() => setFlipped((f) => !f)}
      >
        <span className="agui-flashcard-side-label">
          {flipped ? 'Answer · click to flip back' : 'Prompt · click to reveal'}
        </span>
        <div className="agui-flashcard-content">{flipped ? card.back : card.front}</div>
        {status[clamped] && (
          <span className={`agui-flashcard-tag ${status[clamped]}`}>
            {status[clamped] === 'got' ? 'Mastered' : 'Review again'}
          </span>
        )}
      </button>

      {!flipped && card.hint && (
        <div className="agui-quiz-hint-wrap">
          <button
            type="button"
            className="agui-text-btn"
            data-action="agui-flashcard-hint"
            onClick={() => setShowHint((h) => !h)}
          >
            <HelpCircle size={13} />
            <span>{showHint ? 'Hide hint' : 'Hint'}</span>
          </button>
          {showHint && <p className="agui-quiz-hint">{card.hint}</p>}
        </div>
      )}

      <div className="agui-flashcard-controls">
        <button
          type="button"
          className="agui-nav-btn"
          data-action="agui-flashcards-prev"
          disabled={clamped === 0}
          onClick={() => go(clamped - 1)}
        >
          <ChevronLeft size={14} />
        </button>

        <div className="agui-flashcard-rate">
          <button
            type="button"
            className="agui-rate-btn review"
            data-action="agui-flashcards-review"
            onClick={() => mark('review')}
          >
            Review again
          </button>
          <button
            type="button"
            className="agui-rate-btn got"
            data-action="agui-flashcards-got"
            onClick={() => mark('got')}
          >
            Got it
          </button>
        </div>

        <button
          type="button"
          className="agui-nav-btn"
          data-action="agui-flashcards-next"
          disabled={clamped >= data.cards.length - 1}
          onClick={() => go(clamped + 1)}
        >
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}

/* ============================================================================
 * 8. Clickable Lecture Timeline References Widget
 * ========================================================================== */

function TimelineRefsWidget({
  data,
  sentences,
  onJumpToSentence,
}: {
  data: TimelineRefsWidgetData;
  sentences?: TranscriptSentence[];
  onJumpToSentence?: (sentenceIndex: number) => void;
}) {
  return (
    <div className="agui-card agui-timeline" data-agui-widget="render_timeline_refs">
      <div className="agui-card-header">
        <div className="agui-card-title-wrap">
          <PlayCircle size={15} className="agui-icon-accent" />
          <span className="agui-card-title">{data.title}</span>
        </div>
        <span className="agui-pill">Jump to lecture</span>
      </div>

      <div className="agui-timeline-list">
        {data.moments.map((m, idx) => {
          const targetIdx = Math.max(0, m.sentenceNumber - 1);
          const sent = sentences?.[targetIdx];
          const ts = sent ? formatClock(sent.start) : null;
          return (
            <button
              key={idx}
              type="button"
              className="agui-timeline-item"
              data-action="agui-timeline-jump"
              onClick={() => onJumpToSentence?.(targetIdx)}
              disabled={!onJumpToSentence}
            >
              <div className="agui-timeline-meta">
                <span className="agui-timeline-badge">
                  S{m.sentenceNumber}
                  {ts ? ` · ${ts}` : ''}
                </span>
                <strong className="agui-timeline-label">{m.label}</strong>
              </div>
              {m.note && <p className="agui-timeline-note">{m.note}</p>}
              {sent?.text && <p className="agui-timeline-quote">“{sent.text}”</p>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ============================================================================
 * Main AG-UI Widget Renderer
 * ========================================================================== */

interface AgUiWidgetRendererProps {
  widgets: AgUiWidget[];
  sentences?: TranscriptSentence[];
  onJumpToSentence?: (sentenceIndex: number) => void;
}

export function AgUiWidgetRenderer({
  widgets,
  sentences,
  onJumpToSentence,
}: AgUiWidgetRendererProps) {
  if (!widgets || widgets.length === 0) return null;

  return (
    <div className="agui-widget-stack">
      {widgets.map((widget) => {
        switch (widget.type) {
          case 'render_quiz':
            return <QuizWidget key={widget.id} data={widget.data} />;
          case 'render_chart':
            return <ChartWidget key={widget.id} data={widget.data} />;
          case 'render_interactive_html':
            return <InteractiveHtmlWidget key={widget.id} data={widget.data} />;
          case 'render_step_walkthrough':
            return <StepWalkthroughWidget key={widget.id} data={widget.data} />;
          case 'render_equation':
            return <EquationWidget key={widget.id} data={widget.data} />;
          case 'render_comparison':
            return <ComparisonWidget key={widget.id} data={widget.data} />;
          case 'render_flashcards':
            return <FlashcardsWidget key={widget.id} data={widget.data} />;
          case 'render_timeline_refs':
            return (
              <TimelineRefsWidget
                key={widget.id}
                data={widget.data}
                sentences={sentences}
                onJumpToSentence={onJumpToSentence}
              />
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
