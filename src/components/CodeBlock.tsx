import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface CodeBlockProps {
  code: string;
  language?: string;
}

type TokenType =
  | 'plain'
  | 'comment'
  | 'string'
  | 'keyword'
  | 'number'
  | 'type'
  | 'fn'
  | 'prop'
  | 'tag';

interface CodeToken {
  type: TokenType;
  value: string;
}

const LANG_ALIASES: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  cs: 'csharp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  htm: 'html',
  xml: 'html',
  svg: 'html',
};

const COMMON_KEYWORDS = new Set([
  // JS / TS / Java / C / C++ / Go / Rust / C#
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch',
  'case', 'default', 'break', 'continue', 'try', 'catch', 'finally', 'throw', 'new', 'class',
  'extends', 'implements', 'interface', 'type', 'enum', 'import', 'export', 'from', 'as',
  'async', 'await', 'yield', 'in', 'of', 'typeof', 'instanceof', 'void', 'delete', 'this',
  'super', 'static', 'public', 'private', 'protected', 'readonly', 'abstract', 'override',
  'true', 'false', 'null', 'undefined', 'NaN', 'Infinity',
  // Python
  'def', 'lambda', 'elif', 'pass', 'raise', 'with', 'assert', 'global', 'nonlocal', 'del',
  'and', 'or', 'not', 'is', 'None', 'True', 'False', 'self', 'cls', 'match',
  // Go / Rust / C / C++
  'func', 'package', 'struct', 'chan', 'go', 'defer', 'range', 'select', 'map', 'nil',
  'fn', 'mut', 'pub', 'use', 'mod', 'impl', 'trait', 'where', 'loop', 'ref', 'move', 'crate',
  'include', 'define', 'sizeof', 'typedef', 'namespace', 'template', 'typename', 'auto',
  'nullptr', 'virtual', 'inline', 'extern', 'using',
  // Shell
  'echo', 'fi', 'then', 'done', 'esac', 'elif', 'local', 'exit',
]);

const SQL_KEYWORDS = new Set([
  'select', 'from', 'where', 'join', 'inner', 'left', 'right', 'outer', 'full', 'on', 'as',
  'group', 'by', 'order', 'asc', 'desc', 'having', 'limit', 'offset', 'insert', 'into',
  'values', 'update', 'set', 'delete', 'create', 'table', 'index', 'view', 'drop', 'alter',
  'add', 'column', 'primary', 'key', 'foreign', 'references', 'not', 'null', 'and', 'or',
  'in', 'is', 'like', 'between', 'distinct', 'union', 'all', 'case', 'when', 'then', 'else',
  'end', 'with', 'count', 'sum', 'avg', 'min', 'max', 'true', 'false',
]);

const BUILTIN_TYPES = new Set([
  'string', 'number', 'boolean', 'any', 'unknown', 'never', 'object', 'symbol', 'bigint',
  'int', 'int8', 'int16', 'int32', 'int64', 'uint', 'uint8', 'uint16', 'uint32', 'uint64',
  'float', 'float32', 'float64', 'double', 'char', 'bool', 'byte', 'rune', 'str', 'list',
  'dict', 'tuple', 'set', 'bytes', 'i8', 'i16', 'i32', 'i64', 'u8', 'u16', 'u32', 'u64',
  'usize', 'isize', 'f32', 'f64', 'String', 'Vec', 'Option', 'Result', 'Promise', 'Array',
  'Record', 'Map', 'Set', 'Date', 'Error', 'Tensor', 'ndarray', 'DataFrame',
]);

function normalizeLang(raw?: string): string {
  const clean = (raw || '').trim().toLowerCase();
  return LANG_ALIASES[clean] || clean;
}

function tokenizeCode(code: string, lang: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  const isHashComment = lang === 'python' || lang === 'bash' || lang === 'yaml' || lang === 'ruby';
  const isSql = lang === 'sql';
  const isHtml = lang === 'html';
  const isJson = lang === 'json';
  const isCss = lang === 'css' || lang === 'scss';

  let i = 0;
  const n = code.length;
  let plain = '';

  const pushPlain = () => {
    if (plain) {
      tokens.push({ type: 'plain', value: plain });
      plain = '';
    }
  };

  while (i < n) {
    const ch = code[i];

    // Block comments /* ... */
    if (!isHashComment && ch === '/' && code[i + 1] === '*') {
      pushPlain();
      const end = code.indexOf('*/', i + 2);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end + 2);
      tokens.push({ type: 'comment', value: slice });
      i += slice.length;
      continue;
    }

    // HTML comments <!-- ... -->
    if (isHtml && code.startsWith('<!--', i)) {
      pushPlain();
      const end = code.indexOf('-->', i + 4);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end + 3);
      tokens.push({ type: 'comment', value: slice });
      i += slice.length;
      continue;
    }

    // Line comments: // ... , # ... , or -- ... (SQL)
    if (
      (!isHashComment && !isSql && !isHtml && ch === '/' && code[i + 1] === '/') ||
      (isHashComment && ch === '#') ||
      (isSql && ch === '-' && code[i + 1] === '-')
    ) {
      pushPlain();
      const nl = code.indexOf('\n', i);
      const slice = nl === -1 ? code.slice(i) : code.slice(i, nl);
      tokens.push({ type: 'comment', value: slice });
      i += slice.length;
      continue;
    }

    // Python triple-quoted strings
    if (lang === 'python' && (code.startsWith('"""', i) || code.startsWith("'''", i))) {
      pushPlain();
      const quote = code.slice(i, i + 3);
      const end = code.indexOf(quote, i + 3);
      const slice = end === -1 ? code.slice(i) : code.slice(i, end + 3);
      tokens.push({ type: 'string', value: slice });
      i += slice.length;
      continue;
    }

    // Strings: "...", '...', `...`
    if (ch === '"' || ch === "'" || (!isSql && !isJson && ch === '`')) {
      pushPlain();
      let j = i + 1;
      while (j < n) {
        if (code[j] === '\\') {
          j += 2;
          continue;
        }
        if (code[j] === ch) {
          j += 1;
          break;
        }
        if (ch !== '`' && code[j] === '\n') {
          break;
        }
        j += 1;
      }
      const strVal = code.slice(i, j);
      // In JSON, keys before ':' get property styling
      if (isJson && ch === '"') {
        let look = j;
        while (look < n && (code[look] === ' ' || code[look] === '\t')) look++;
        tokens.push({ type: code[look] === ':' ? 'prop' : 'string', value: strVal });
      } else {
        tokens.push({ type: 'string', value: strVal });
      }
      i = j;
      continue;
    }

    // HTML / JSX tags: </tag or <Tag
    if (isHtml && ch === '<' && (code[i + 1] === '/' || /[A-Za-z]/.test(code[i + 1] || ''))) {
      const m = /^<\/?[A-Za-z][A-Za-z0-9:-]*/.exec(code.slice(i));
      if (m) {
        pushPlain();
        tokens.push({ type: 'tag', value: m[0] });
        i += m[0].length;
        continue;
      }
    }

    // Python / TS decorators: @name
    if (ch === '@' && /[A-Za-z_]/.test(code[i + 1] || '')) {
      const m = /^@[A-Za-z_][A-Za-z0-9_.]*/.exec(code.slice(i));
      if (m) {
        pushPlain();
        tokens.push({ type: 'prop', value: m[0] });
        i += m[0].length;
        continue;
      }
    }

    // Numbers (hex, binary, float, int)
    if (
      /[0-9]/.test(ch) &&
      (i === 0 || !/[A-Za-z0-9_$]/.test(code[i - 1]))
    ) {
      const m = /^(?:0[xXbBoO][0-9a-fA-F_]+|[0-9][0-9_]*(?:\.[0-9_]+)?(?:[eE][+-]?[0-9_]+)?)/.exec(
        code.slice(i)
      );
      if (m) {
        pushPlain();
        tokens.push({ type: 'number', value: m[0] });
        i += m[0].length;
        continue;
      }
    }

    // CSS property names before ':'
    if (isCss && /[a-zA-Z-]/.test(ch)) {
      const m = /^[a-zA-Z-][a-zA-Z0-9-]*/.exec(code.slice(i));
      if (m) {
        let look = i + m[0].length;
        while (look < n && (code[look] === ' ' || code[look] === '\t')) look++;
        if (code[look] === ':') {
          pushPlain();
          tokens.push({ type: 'prop', value: m[0] });
          i += m[0].length;
          continue;
        }
      }
    }

    // Identifiers / keywords / types / function calls
    if (/[A-Za-z_$]/.test(ch)) {
      const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(code.slice(i));
      if (m) {
        const word = m[0];
        const lower = word.toLowerCase();
        const nextChar = code[i + word.length];
        let kind: TokenType = 'plain';

        if (isSql) {
          if (SQL_KEYWORDS.has(lower)) kind = 'keyword';
          else if (nextChar === '(') kind = 'fn';
        } else if (isJson) {
          if (word === 'true' || word === 'false' || word === 'null') kind = 'keyword';
        } else if (COMMON_KEYWORDS.has(word)) {
          kind = 'keyword';
        } else if (BUILTIN_TYPES.has(word) || (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1 && /[a-z]/.test(word))) {
          kind = 'type';
        } else if (nextChar === '(') {
          kind = 'fn';
        } else if (lang === 'yaml' && nextChar === ':') {
          kind = 'prop';
        }

        if (kind === 'plain') {
          plain += word;
        } else {
          pushPlain();
          tokens.push({ type: kind, value: word });
        }
        i += word.length;
        continue;
      }
    }

    plain += ch;
    i += 1;
  }

  pushPlain();
  return tokens;
}

export const CodeBlock: React.FC<CodeBlockProps> = React.memo(({ code, language }) => {
  const [copied, setCopied] = useState(false);
  const normLang = normalizeLang(language);
  const displayLang = (language || '').trim() || 'code';

  const tokens = useMemo(() => tokenizeCode(code, normLang), [code, normLang]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div className="rich-md-code-block">
      <div className="rich-md-code-header">
        <span className="rich-md-code-lang-label">{displayLang}</span>
        <button
          type="button"
          className="rich-md-code-action"
          onClick={() => void handleCopy()}
          title="Copy code"
          aria-label="Copy code"
          data-action="copy-code"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre>
        <code>
          {tokens.map((tok, idx) =>
            tok.type === 'plain' ? (
              <React.Fragment key={idx}>{tok.value}</React.Fragment>
            ) : (
              <span key={idx} className={`tok-${tok.type}`}>
                {tok.value}
              </span>
            )
          )}
        </code>
      </pre>
    </div>
  );
});

CodeBlock.displayName = 'CodeBlock';
