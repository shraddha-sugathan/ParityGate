import { useMemo } from 'react';

const PY_KEYWORDS =
  /\b(def|class|return|if|elif|else|for|while|with|as|from|import|raise|try|except|finally|pass|not|in|is|and|or|None|True|False|lambda|yield|assert|global|nonlocal|async|await|del)\b/;
const COBOL_KEYWORDS =
  /\b(IDENTIFICATION|ENVIRONMENT|DATA|PROCEDURE|DIVISION|SECTION|PROGRAM-ID|WORKING-STORAGE|FILE|FD|COPY|PIC|VALUE|MOVE|COMPUTE|ROUNDED|PERFORM|UNTIL|END-PERFORM|IF|ELSE|END-IF|READ|AT|END-READ|OPEN|CLOSE|WRITE|STRING|DELIMITED|BY|SIZE|INTO|END-STRING|DISPLAY|GOBACK|STOP|RUN|SELECT|ASSIGN|ORGANIZATION|LINE|SEQUENTIAL|STATUS|IS|RECORD|CONTAINS|CHARACTERS|SOURCE-COMPUTER|OBJECT-COMPUTER|INPUT-OUTPUT|CONFIGURATION|ADD|TO|EXIT|PARAGRAPH|MOVE|ZERO|SPACES)\b/;

type Token = { text: string; cls: string };

function tokenize(line: string, language: 'python' | 'cobol'): Token[] {
  const trimmed = line.trimStart();
  const isComment =
    language === 'python' ? trimmed.startsWith('#') : line.length > 6 && line[6] === '*';

  if (isComment) return [{ text: line, cls: 'tok-comment' }];

  const tokens: Token[] = [];
  const pattern = /("[^"]*"|'[^']*'|\b\d+(?:\.\d+)?\b)/g;
  let cursor = 0;
  let match: RegExpExecArray | null;

  const pushPlain = (text: string) => {
    if (!text) return;
    if (language === 'python') {
      // Split keywords and functions out of plain text.
      const words = text.split(/(\b[a-zA-Z_][\w-]*\b)/g);
      words.forEach((word) => {
        if (!word) return;
        if (PY_KEYWORDS.test(word)) tokens.push({ text: word, cls: 'tok-key' });
        else tokens.push({ text: word, cls: '' });
      });
    } else {
      const words = text.split(/(\b[A-Z][A-Z0-9-]{1,}\b)/g);
      words.forEach((word) => {
        if (!word) return;
        if (COBOL_KEYWORDS.test(word)) tokens.push({ text: word, cls: 'tok-key' });
        else tokens.push({ text: word, cls: '' });
      });
    }
  };

  while ((match = pattern.exec(line))) {
    pushPlain(line.slice(cursor, match.index));
    const value = match[0];
    if (value.startsWith('"') || value.startsWith("'")) tokens.push({ text: value, cls: 'tok-str' });
    else tokens.push({ text: value, cls: 'tok-num' });
    cursor = match.index + value.length;
  }
  pushPlain(line.slice(cursor));
  return tokens;
}

function renderTokenWithSearch(text: string, query: string) {
  if (!query) return text;
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  const parts: Array<{ text: string; hit: boolean }> = [];
  let cursor = 0;
  let idx = lower.indexOf(q, cursor);
  while (idx !== -1) {
    if (idx > cursor) parts.push({ text: text.slice(cursor, idx), hit: false });
    parts.push({ text: text.slice(idx, idx + q.length), hit: true });
    cursor = idx + q.length;
    idx = lower.indexOf(q, cursor);
  }
  if (parts.length === 0) return text;
  if (cursor < text.length) parts.push({ text: text.slice(cursor), hit: false });
  return parts.map((part, idxPart) =>
    part.hit ? (
      <mark key={idxPart} className="tok-hit">
        {part.text}
      </mark>
    ) : (
      <span key={idxPart}>{part.text}</span>
    ),
  );
}

export default function CodeBlock({
  code,
  language,
  highlight,
  errorLines,
  searchQuery = '',
  onLineClick,
  onTraceLine,
  startLine = 1,
  showLineMap,
  maxHeight,
  wrap = false,
}: {
  code: string;
  language: 'python' | 'cobol';
  highlight?: number[];
  errorLines?: number[];
  searchQuery?: string;
  onLineClick?: (line: number) => void;
  onTraceLine?: (cobolLine: number) => void;
  startLine?: number;
  showLineMap?: boolean;
  maxHeight?: number;
  wrap?: boolean;
}) {
  const lines = useMemo(() => code.replace(/\n$/, '').split('\n'), [code]);
  const tokenizedLines = useMemo(
    () => lines.map((line) => tokenize(line, language)),
    [lines, language],
  );
  const highlightSet = useMemo(() => new Set(highlight ?? []), [highlight]);
  const errorSet = useMemo(() => new Set(errorLines ?? []), [errorLines]);
  const normalizedQuery = searchQuery.trim().toLowerCase();

  return (
    <div className={`codeblock${wrap ? ' is-wrap' : ''}`} style={maxHeight ? { maxHeight } : undefined}>
      <div className="code-scroll">
        {lines.map((line, index) => {
          const number = startLine + index;
          const traced = language === 'python' && /COBOL \d{4}/.test(line);
          const tracedLine = traced ? Number(line.match(/COBOL (\d{4})/)?.[1] ?? 0) : 0;
          const isMatch = Boolean(normalizedQuery) && line.toLowerCase().includes(normalizedQuery);
          const isError = errorSet.has(number);
          const clickable = Boolean(onLineClick || (onTraceLine && tracedLine > 0));
          const handleActivate = () => {
            if (onLineClick) onLineClick(number);
            if (onTraceLine && tracedLine > 0) onTraceLine(tracedLine);
          };
          return (
            <div
              key={number}
              data-line={number}
              className={`code-line${highlightSet.has(number) ? ' is-hi' : ''}${
                isError ? ' is-err' : ''
              }${isMatch ? ' is-match' : ''}${clickable ? ' is-clickable' : ''}`}
              onClick={clickable ? handleActivate : undefined}
              role={clickable ? 'button' : undefined}
              tabIndex={clickable ? 0 : undefined}
              onKeyDown={
                clickable
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        handleActivate();
                      }
                    }
                  : undefined
              }
              title={traced ? `Traced to COBOL line ${tracedLine} — click to open the source` : undefined}
            >
              <span className="code-num">{String(number).padStart(3, '0')}</span>
              {showLineMap ? (
                <span className={`code-map${traced ? ' has-trace' : ''}`}>{traced ? '↳' : ''}</span>
              ) : null}
              <code className="code-text">
                {tokenizedLines[index].map((token, i) => (
                  <span key={i} className={token.cls}>
                    {renderTokenWithSearch(token.text, searchQuery.trim())}
                  </span>
                ))}
              </code>
            </div>
          );
        })}
      </div>
    </div>
  );
}
