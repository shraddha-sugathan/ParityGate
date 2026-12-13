import { useMemo, useRef, useState } from 'react';
import { usePg } from '../state/store';
import CodeBlock from '../components/CodeBlock';
import Glyph from '../components/Glyph';
import { Eyebrow, Panel } from '../components/ui';

export default function SourceApp() {
  const { state, setSourceLine, openApp, toast } = usePg();
  const [searchQuery, setSearchQuery] = useState('');
  const [jumpLine, setJumpLine] = useState('');
  const [copied, setCopied] = useState(false);
  const viewerRef = useRef<HTMLDivElement | null>(null);

  const sourceFile = [...state.uploads].reverse().find((file) => file.kind === 'COBOL')?.name || 'No COBOL file uploaded';
  const lines = useMemo(() => state.source.split('\n'), [state.source]);
  const matchingLines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return 0;
    return lines.filter((line) => line.toLowerCase().includes(q)).length;
  }, [lines, searchQuery]);

  if (!state.source.trim()) {
    return (
      <div className="surface-pad">
        <header className="surface-head compact">
          <div>
            <Eyebrow red>TEAM IGNITE · COBOL SOURCE</Eyebrow>
            <h1>No source file loaded.</h1>
            <p className="surface-lede">Upload a COBOL module in Workspace to inspect its actual source.</p>
          </div>
          <div className="surface-head-side">
            <button className="btn btn-red sm" onClick={() => openApp('workspace')}>Open Workspace</button>
          </div>
        </header>
        <div className="panel-note">No sample source is loaded into this workspace.</div>
      </div>
    );
  }

  const copySource = async () => {
    try {
      await navigator.clipboard.writeText(state.source);
      setCopied(true);
      toast('COBOL source copied to clipboard.');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast('Clipboard access was blocked by the browser.', 'warn');
    }
  };

  const downloadSource = () => {
    const blob = new Blob([state.source], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = sourceFile === 'No COBOL file uploaded' ? 'source.cbl' : sourceFile;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleJump = (e: React.FormEvent) => {
    e.preventDefault();
    const target = Number.parseInt(jumpLine, 10);
    if (!Number.isFinite(target) || target < 1 || target > lines.length) {
      toast(`Enter a line number between 1 and ${lines.length}.`, 'warn');
      return;
    }
    setSourceLine(target);
    const el = viewerRef.current?.querySelector(`[data-line="${target}"]`);
    if (el && typeof (el as HTMLElement).scrollIntoView === 'function') {
      (el as HTMLElement).scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  };

  return (
    <div className="surface-pad" ref={viewerRef}>
      <header className="surface-head compact">
        <div>
          <Eyebrow red>TEAM IGNITE · ORIGINAL COBOL SOURCE</Eyebrow>
          <h1>{sourceFile}</h1>
          <p className="surface-lede">This viewer displays the COBOL file uploaded to the current workspace. Select a line to mark it for review.</p>
        </div>
        <div className="surface-head-side">
          <button className="btn btn-outline sm" onClick={() => openApp('copybook')}>Copybooks</button>
          <button className="btn btn-outline sm" onClick={() => openApp('python')}>Open Python candidate</button>
        </div>
      </header>
      <Panel
        title={sourceFile}
        meta={`${lines.length} LINES · ${state.sourceLine ? `MARKED L${state.sourceLine}` : 'UPLOADED SOURCE'}`}
      >
        <div className="code-toolbar">
          <div className="code-search-row">
            <input
              type="search"
              className="code-search-input"
              placeholder="Find in COBOL…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search COBOL source"
            />
            {searchQuery.trim() ? (
              <span className="mono-label">{matchingLines} {matchingLines === 1 ? 'line' : 'lines'}</span>
            ) : null}
            <form className="code-jump-form" onSubmit={handleJump}>
              <input
                type="number"
                min={1}
                max={lines.length}
                className="code-jump-input"
                placeholder={`L1–${lines.length}`}
                value={jumpLine}
                onChange={(e) => setJumpLine(e.target.value)}
                aria-label="Jump to COBOL line number"
              />
              <button type="submit" className="icon-btn">GO</button>
            </form>
          </div>
          <div className="code-actions">
            <button type="button" className="icon-btn" onClick={copySource}>
              <Glyph name={copied ? 'check' : 'logs'} size={13} /> {copied ? 'COPIED' : 'COPY'}
            </button>
            <button type="button" className="icon-btn" onClick={downloadSource}>
              <Glyph name="download" size={13} /> DOWNLOAD
            </button>
          </div>
        </div>
        <CodeBlock
          code={state.source}
          language="cobol"
          searchQuery={searchQuery}
          highlight={state.sourceLine ? [state.sourceLine] : []}
          onLineClick={(line) => setSourceLine(line === state.sourceLine ? null : line)}
          maxHeight={680}
        />
      </Panel>
    </div>
  );
}
