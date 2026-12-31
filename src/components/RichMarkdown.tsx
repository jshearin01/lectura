import React from 'react';
import { CodeBlock } from './CodeBlock';
import { MermaidDiagram } from './MermaidDiagram';

interface RichMarkdownProps {
  text: string;
  className?: string;
}

function isSafeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed, 'https://example.invalid');
    if (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:') {
      // Only allow absolute http(s) or mailto links (prevent relative resolution to example.invalid)
      if (/^(https?:\/\/|mailto:)/i.test(trimmed)) {
        return trimmed;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Parse inline markdown (bold, italic, bold+italic, strikethrough, inline code, links, bare URLs)
 * into safe React nodes without dangerouslySetInnerHTML.
 */
function renderInline(text: string, keyPrefix: string, depth = 0): React.ReactNode[] {
  if (!text || depth > 6) return [text];

  const nodes: React.ReactNode[] = [];
  let i = 0;
  let plain = '';
  let tokenIdx = 0;

  const flushPlain = () => {
    if (plain) {
      nodes.push(plain);
      plain = '';
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // Backslash escape for markdown punctuation
    if (ch === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!~|>]/.test(text[i + 1])) {
      plain += text[i + 1];
      i += 2;
      continue;
    }

    // Inline code span: `...` or ``...``
    if (ch === '`') {
      let tickCount = 1;
      while (text[i + tickCount] === '`') tickCount++;
      const fence = '`'.repeat(tickCount);
      const closeIdx = text.indexOf(fence, i + tickCount);
      if (closeIdx !== -1) {
        flushPlain();
        let codeText = text.slice(i + tickCount, closeIdx);
        if (codeText.length >= 2 && codeText.startsWith(' ') && codeText.endsWith(' ') && codeText.trim()) {
          codeText = codeText.slice(1, -1);
        }
        nodes.push(
          <code key={`${keyPrefix}-c-${tokenIdx++}`} className="rich-md-inline-code">
            {codeText}
          </code>
        );
        i = closeIdx + tickCount;
        continue;
      }
    }

    // Markdown link: [label](url)
    if (ch === '[') {
      const closeBracket = findMatchingBracket(text, i);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = findMatchingParen(text, closeBracket + 1);
        if (closeParen !== -1) {
          const label = text.slice(i + 1, closeBracket);
          const rawTarget = text.slice(closeBracket + 2, closeParen).trim();
          // Strip optional title part: url "title"
          const urlPart = rawTarget.split(/\s+/)[0].replace(/^<|>$/g, '');
          const safeUrl = isSafeHref(urlPart);
          if (safeUrl) {
            flushPlain();
            nodes.push(
              <a
                key={`${keyPrefix}-a-${tokenIdx++}`}
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="rich-md-link"
              >
                {renderInline(label || safeUrl, `${keyPrefix}-al-${tokenIdx}`, depth + 1)}
              </a>
            );
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // Bold + italic: ***text***
    if (text.startsWith('***', i) && text[i + 3] && !/\s/.test(text[i + 3])) {
      const end = findClosingDelimiter(text, '***', i + 3);
      if (end !== -1) {
        flushPlain();
        const inner = text.slice(i + 3, end);
        nodes.push(
          <strong key={`${keyPrefix}-bi-${tokenIdx++}`}>
            <em>{renderInline(inner, `${keyPrefix}-bii-${tokenIdx}`, depth + 1)}</em>
          </strong>
        );
        i = end + 3;
        continue;
      }
    }

    // Bold: **text**
    if (text.startsWith('**', i) && text[i + 2] && !/\s/.test(text[i + 2])) {
      const end = findClosingDelimiter(text, '**', i + 2);
      if (end !== -1) {
        flushPlain();
        const inner = text.slice(i + 2, end);
        nodes.push(
          <strong key={`${keyPrefix}-b-${tokenIdx++}`}>
            {renderInline(inner, `${keyPrefix}-bi-${tokenIdx}`, depth + 1)}
          </strong>
        );
        i = end + 2;
        continue;
      }
    }

    // Bold: __text__ (word-boundary safe so snake__case isn't affected)
    if (
      text.startsWith('__', i) &&
      (i === 0 || !/[A-Za-z0-9_]/.test(text[i - 1])) &&
      text[i + 2] &&
      !/\s/.test(text[i + 2])
    ) {
      const end = findClosingDelimiter(text, '__', i + 2, true);
      if (end !== -1) {
        flushPlain();
        const inner = text.slice(i + 2, end);
        nodes.push(
          <strong key={`${keyPrefix}-bu-${tokenIdx++}`}>
            {renderInline(inner, `${keyPrefix}-bui-${tokenIdx}`, depth + 1)}
          </strong>
        );
        i = end + 2;
        continue;
      }
    }

    // Strikethrough: ~~text~~
    if (text.startsWith('~~', i) && text[i + 2] && !/\s/.test(text[i + 2])) {
      const end = findClosingDelimiter(text, '~~', i + 2);
      if (end !== -1) {
        flushPlain();
        const inner = text.slice(i + 2, end);
        nodes.push(
          <del key={`${keyPrefix}-d-${tokenIdx++}`}>
            {renderInline(inner, `${keyPrefix}-di-${tokenIdx}`, depth + 1)}
          </del>
        );
        i = end + 2;
        continue;
      }
    }

    // Italic: *text*
    if (ch === '*' && text[i + 1] !== '*' && text[i + 1] && !/\s/.test(text[i + 1])) {
      const end = findClosingSingleAsterisk(text, i + 1);
      if (end !== -1) {
        flushPlain();
        const inner = text.slice(i + 1, end);
        nodes.push(
          <em key={`${keyPrefix}-i-${tokenIdx++}`}>
            {renderInline(inner, `${keyPrefix}-ii-${tokenIdx}`, depth + 1)}
          </em>
        );
        i = end + 1;
        continue;
      }
    }

    // Italic: _text_ (only at word boundaries so snake_case and dunder__vars stay intact)
    if (
      ch === '_' &&
      text[i + 1] !== '_' &&
      (i === 0 || !/[A-Za-z0-9_]/.test(text[i - 1])) &&
      text[i + 1] &&
      !/\s/.test(text[i + 1])
    ) {
      const end = findClosingDelimiter(text, '_', i + 1, true);
      if (end !== -1) {
        flushPlain();
        const inner = text.slice(i + 1, end);
        nodes.push(
          <em key={`${keyPrefix}-iu-${tokenIdx++}`}>
            {renderInline(inner, `${keyPrefix}-iui-${tokenIdx}`, depth + 1)}
          </em>
        );
        i = end + 1;
        continue;
      }
    }

    // Bare https:// or http:// URL
    if (
      (ch === 'h' || ch === 'H') &&
      (i === 0 || /[\s(]/.test(text[i - 1])) &&
      /^https?:\/\//i.test(text.slice(i))
    ) {
      const match = /^https?:\/\/[^\s<>()]+/i.exec(text.slice(i));
      if (match) {
        let rawUrl = match[0];
        // Trim trailing sentence punctuation
        while (/[.,;:!?]$/.test(rawUrl)) {
          rawUrl = rawUrl.slice(0, -1);
        }
        const safeUrl = isSafeHref(rawUrl);
        if (safeUrl) {
          flushPlain();
          nodes.push(
            <a
              key={`${keyPrefix}-u-${tokenIdx++}`}
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rich-md-link"
            >
              {safeUrl}
            </a>
          );
          i += rawUrl.length;
          continue;
        }
      }
    }

    plain += ch;
    i += 1;
  }

  flushPlain();
  return nodes;
}

function findMatchingBracket(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] === '[') depth++;
    else if (text[i] === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingParen(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findClosingDelimiter(
  text: string,
  delim: string,
  startIdx: number,
  requireBoundary = false
): number {
  let pos = startIdx;
  while (pos < text.length) {
    const idx = text.indexOf(delim, pos);
    if (idx === -1) return -1;
    if (idx > startIdx && text[idx - 1] === '\\') {
      pos = idx + 1;
      continue;
    }
    if (idx > startIdx && !/\s/.test(text[idx - 1])) {
      const after = text[idx + delim.length];
      if (!requireBoundary || !after || !/[A-Za-z0-9_]/.test(after)) {
        return idx;
      }
    }
    pos = idx + delim.length;
  }
  return -1;
}

function findClosingSingleAsterisk(text: string, startIdx: number): number {
  for (let i = startIdx; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] === '*') {
      // Skip ** pairs inside italic content
      if (text[i + 1] === '*') {
        const boldEnd = text.indexOf('**', i + 2);
        if (boldEnd !== -1) {
          i = boldEnd + 1;
          continue;
        }
      }
      if (i > startIdx && !/\s/.test(text[i - 1])) {
        return i;
      }
    }
  }
  return -1;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i++;
      continue;
    }
    if (trimmed[i] === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(line: string): Array<'left' | 'center' | 'right'> | null {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return null;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return null;
  const aligns: Array<'left' | 'center' | 'right'> = [];
  for (const c of cells) {
    if (!/^:?-{3,}:?$/.test(c)) return null;
    if (c.startsWith(':') && c.endsWith(':')) aligns.push('center');
    else if (c.endsWith(':')) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

function isHorizontalRule(line: string): boolean {
  return /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})\s*$/.test(line);
}

function isHeadingLine(line: string): RegExpExecArray | null {
  return /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
}

function isCodeFenceLine(line: string): RegExpExecArray | null {
  return /^\s*(```+|~~~+)\s*([A-Za-z0-9_+#.-]*)\s*$/.exec(line);
}

function isBlockquoteLine(line: string): boolean {
  return /^\s*>\s?/.test(line);
}

interface ListItemMatch {
  indent: number;
  ordered: boolean;
  startNum: number;
  content: string;
}

function matchListItem(line: string): ListItemMatch | null {
  const unordered = /^(\s*)([-*+])\s+(.*)$/.exec(line);
  if (unordered) {
    return {
      indent: unordered[1].replace(/\t/g, '  ').length,
      ordered: false,
      startNum: 1,
      content: unordered[3],
    };
  }
  const ordered = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line);
  if (ordered) {
    return {
      indent: ordered[1].replace(/\t/g, '  ').length,
      ordered: true,
      startNum: Number(ordered[2]) || 1,
      content: ordered[3],
    };
  }
  return null;
}

function isBlockStart(lines: string[], idx: number): boolean {
  const line = lines[idx];
  if (!line.trim()) return true;
  if (isCodeFenceLine(line)) return true;
  if (isHeadingLine(line)) return true;
  if (isHorizontalRule(line)) return true;
  if (isBlockquoteLine(line)) return true;
  if (matchListItem(line)) return true;
  if (
    line.includes('|') &&
    idx + 1 < lines.length &&
    parseTableSeparator(lines[idx + 1]) !== null
  ) {
    return true;
  }
  return false;
}

function renderBlocks(markdown: string, keyPrefix: string): React.ReactNode[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockIdx = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block (``` or ~~~), resilient to unclosed fences while streaming
    const fenceMatch = isCodeFenceLine(line);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const lang = fenceMatch[2] || '';
      const codeLines: string[] = [];
      let isClosed = false;
      i++;
      while (i < lines.length) {
        const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
        if (closeRe.test(lines[i])) {
          isClosed = true;
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      const codeText = codeLines.join('\n');
      if (lang.toLowerCase() === 'mermaid') {
        blocks.push(
          <MermaidDiagram
            key={`${keyPrefix}-mmd-${blockIdx++}`}
            code={codeText}
            isStreaming={!isClosed}
          />
        );
      } else {
        blocks.push(
          <CodeBlock
            key={`${keyPrefix}-code-${blockIdx++}`}
            code={codeText}
            language={lang}
          />
        );
      }
      continue;
    }

    // Heading (# through ######)
    const headingMatch = isHeadingLine(line);
    if (headingMatch) {
      const level = Math.min(4, headingMatch[1].length);
      const headingContent = renderInline(headingMatch[2], `${keyPrefix}-h-${blockIdx}`);
      const key = `${keyPrefix}-h-${blockIdx++}`;
      if (level === 1) blocks.push(<h1 key={key} className="rich-md-h1">{headingContent}</h1>);
      else if (level === 2) blocks.push(<h2 key={key} className="rich-md-h2">{headingContent}</h2>);
      else if (level === 3) blocks.push(<h3 key={key} className="rich-md-h3">{headingContent}</h3>);
      else blocks.push(<h4 key={key} className="rich-md-h4">{headingContent}</h4>);
      i++;
      continue;
    }

    // Horizontal rule
    if (isHorizontalRule(line)) {
      blocks.push(<hr key={`${keyPrefix}-hr-${blockIdx++}`} className="rich-md-hr" />);
      i++;
      continue;
    }

    // Blockquote
    if (isBlockquoteLine(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && isBlockquoteLine(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote key={`${keyPrefix}-bq-${blockIdx++}`} className="rich-md-blockquote">
          {renderBlocks(quoteLines.join('\n'), `${keyPrefix}-bqi-${blockIdx}`)}
        </blockquote>
      );
      continue;
    }

    // GFM Table
    if (line.includes('|') && i + 1 < lines.length) {
      const aligns = parseTableSeparator(lines[i + 1]);
      if (aligns) {
        const headers = splitTableRow(line);
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        const tKey = `${keyPrefix}-tbl-${blockIdx++}`;
        blocks.push(
          <div key={tKey} className="rich-md-table-wrap">
            <table className="rich-md-table">
              <thead>
                <tr>
                  {headers.map((h, ci) => (
                    <th key={ci} style={{ textAlign: aligns[ci] || 'left' }}>
                      {renderInline(h, `${tKey}-th-${ci}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, ri) => (
                  <tr key={ri}>
                    {headers.map((_, ci) => (
                      <td key={ci} style={{ textAlign: aligns[ci] || 'left' }}>
                        {renderInline(row[ci] || '', `${tKey}-td-${ri}-${ci}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }
    }

    // Ordered / Unordered List (with nested sub-list support)
    const firstListItem = matchListItem(line);
    if (firstListItem) {
      const { node, nextIndex } = parseList(lines, i, firstListItem.indent, firstListItem.ordered, `${keyPrefix}-l-${blockIdx++}`);
      blocks.push(node);
      i = nextIndex;
      continue;
    }

    // Paragraph (preserve soft line breaks inside a paragraph)
    const paraLines: string[] = [line];
    i++;
    while (i < lines.length && !isBlockStart(lines, i)) {
      paraLines.push(lines[i]);
      i++;
    }
    const pKey = `${keyPrefix}-p-${blockIdx++}`;
    blocks.push(
      <p key={pKey} className="rich-md-p">
        {paraLines.map((pl, pi) => (
          <React.Fragment key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, `${pKey}-l-${pi}`)}
          </React.Fragment>
        ))}
      </p>
    );
  }

  return blocks;
}

function parseList(
  lines: string[],
  startIdx: number,
  baseIndent: number,
  ordered: boolean,
  keyPrefix: string
): { node: React.ReactNode; nextIndex: number } {
  const items: React.ReactNode[] = [];
  let i = startIdx;
  let itemIdx = 0;
  let startNum = 1;

  while (i < lines.length) {
    if (!lines[i].trim()) {
      // Allow a single blank line inside a loose list if the next non-blank line continues the same list
      let lookahead = i + 1;
      while (lookahead < lines.length && !lines[lookahead].trim()) lookahead++;
      const nextItem = lookahead < lines.length ? matchListItem(lines[lookahead]) : null;
      if (nextItem && nextItem.indent === baseIndent && nextItem.ordered === ordered) {
        i = lookahead;
        continue;
      }
      break;
    }

    const matched = matchListItem(lines[i]);
    if (!matched || matched.indent < baseIndent || (matched.indent === baseIndent && matched.ordered !== ordered)) {
      break;
    }

    if (itemIdx === 0 && ordered) {
      startNum = matched.startNum;
    }

    const itemLines: string[] = [matched.content];
    const nestedNodes: React.ReactNode[] = [];
    i++;

    while (i < lines.length) {
      const nextLine = lines[i];
      if (!nextLine.trim()) break;

      const subMatch = matchListItem(nextLine);
      if (subMatch) {
        if (subMatch.indent > baseIndent) {
          const nested = parseList(
            lines,
            i,
            subMatch.indent,
            subMatch.ordered,
            `${keyPrefix}-sub-${itemIdx}-${nestedNodes.length}`
          );
          nestedNodes.push(nested.node);
          i = nested.nextIndex;
          continue;
        }
        break;
      }

      // Indented continuation line belonging to this list item
      if (/^\s{2,}/.test(nextLine) && !isCodeFenceLine(nextLine)) {
        itemLines.push(nextLine.trim());
        i++;
        continue;
      }
      break;
    }

    const liKey = `${keyPrefix}-li-${itemIdx++}`;
    items.push(
      <li key={liKey}>
        {itemLines.map((il, liLineIdx) => (
          <React.Fragment key={liLineIdx}>
            {liLineIdx > 0 && <br />}
            {renderInline(il, `${liKey}-t-${liLineIdx}`)}
          </React.Fragment>
        ))}
        {nestedNodes}
      </li>
    );
  }

  const listNode = ordered ? (
    <ol key={keyPrefix} className="rich-md-list rich-md-ol" start={startNum !== 1 ? startNum : undefined}>
      {items}
    </ol>
  ) : (
    <ul key={keyPrefix} className="rich-md-list rich-md-ul">
      {items}
    </ul>
  );

  return { node: listNode, nextIndex: i };
}

export const RichMarkdown: React.FC<RichMarkdownProps> = React.memo(({ text, className }) => {
  if (!text) return null;
  const blocks = renderBlocks(text, 'md');
  return <div className={className ? `rich-md ${className}` : 'rich-md'}>{blocks}</div>;
});

RichMarkdown.displayName = 'RichMarkdown';
