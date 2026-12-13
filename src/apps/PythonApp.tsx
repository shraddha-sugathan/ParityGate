import { useEffect, useMemo, useState } from 'react';
import { usePg } from '../state/store';
import { listProjectFiles, savePythonCandidate, type ProjectFile } from '../services/paritygate';
import CodeBlock from '../components/CodeBlock';
import Glyph from '../components/Glyph';
import { Chip, Eyebrow, Panel } from '../components/ui';

type DiffRow = { kind: 'same' | 'add' | 'del'; line: string; oldNum: number | null; newNum: number | null };

function computeLineDiff(before: string, after: string): DiffRow[] {
  const a = before.replace(/\n$/, '').split('\n');
  const b = after.replace(/\n$/, '').split('\n');
  const m = a.length;
  const n = b.length;
  // Fall back to linear comparison on huge files to keep UI responsive.
  if (m * n > 250000) {
    const out: DiffRow[] = [];
    const maxLen = Math.max(m, n);
    for (let i = 0; i < maxLen; i += 1) {
      if (i < m && i < n && a[i] === b[i]) {
        out.push({ kind: 'same', line: a[i], oldNum: i + 1, newNum: i + 1 });
      } else {
        if (i < m) out.push({ kind: 'del', line: a[i], oldNum: i + 1, newNum: null });
        if (i < n) out.push({ kind: 'add', line: b[i], oldNum: null, newNum: i + 1 });
      }
    }
    return out;
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      rows.push({ kind: 'same', line: a[i], oldNum: i + 1, newNum: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rows.push({ kind: 'del', line: a[i], oldNum: i + 1, newNum: null });
      i += 1;
    } else {
      rows.push({ kind: 'add', line: b[j], oldNum: null, newNum: j + 1 });
      j += 1;
    }
  }
  while (i < m) {
    rows.push({ kind: 'del', line: a[i], oldNum: i + 1, newNum: null });
    i += 1;
  }
  while (j < n) {
    rows.push({ kind: 'add', line: b[j], oldNum: null, newNum: j + 1 });
    j += 1;
  }
  return rows;
}

export default function PythonApp() {
  const { state, openApp, toast, saveCandidate, setSourceLine, setPyView } = usePg();
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [pythonVersions, setPythonVersions] = useState<ProjectFile[]>([]);

  const code = state.livePython || '';
  const pythonFile = [...state.uploads].reverse().find((file) => file.kind === 'PYTHON');

  useEffect(() => {
    let active = true;
    if (!state.activeProjectId) {
      setPythonVersions([]);
      return;
    }
    listProjectFiles(state.activeProjectId)
      .then((res) => {
        if (!active) return;
        const pyFiles = res.files
          .filter((f) => f.kind === 'PYTHON' && typeof f.content === 'string')
          .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
        setPythonVersions(pyFiles);
      })
      .catch(() => {
        if (active) setPythonVersions([]);
      });
    return () => {
      active = false;
    };
  }, [state.activeProjectId, state.livePython, state.uploads.length]);

  const previousVersion = useMemo(() => {
    if (pythonVersions.length < 2) return null;
    for (let idx = pythonVersions.length - 2; idx >= 0; idx -= 1) {
      if (pythonVersions[idx].content !== code) return pythonVersions[idx];
    }
    return pythonVersions[pythonVersions.length - 2];
  }, [pythonVersions, code]);

  const diffRows = useMemo(() => {
    if (!previousVersion?.content || state.pyView !== 'diff') return [];
    return computeLineDiff(previousVersion.content, code);
  }, [previousVersion, code, state.pyView]);

  const matchingLines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !code) return 0;
    return code.split('\n').filter((line) => line.toLowerCase().includes(q)).length;
  }, [code, searchQuery]);

  if (!code.trim()) {
    return (
      <div className="surface-pad">
        <header className="surface-head compact">
          <div>
            <Eyebrow red>TEAM IGNITE · PYTHON CANDIDATE</Eyebrow>
            <h1>No Python candidate loaded.</h1>
            <p className="surface-lede">Upload a .py file or translate a COBOL module in Workspace. The actual filename and source will appear here.</p>
          </div>
          <div className="surface-head-side">
            <button className="btn btn-red sm" onClick={() => openApp('workspace')}>Open Workspace</button>
          </div>
        </header>
        <div className="panel-note">No sample Python code is loaded into this workspace.</div>
      </div>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast('Python candidate copied to the clipboard.');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast('The browser blocked clipboard access.', 'warn');
    }
  };

  const download = () => {
    const blob = new Blob([code], { type: 'text/x-python' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = pythonFile?.name || 'candidate.py';
    link.click();
    URL.revokeObjectURL(url);
  };

  const save = async () => {
    if (!pythonFile?.savedFilename) {
      toast('The current Python file is not registered on the backend.', 'err');
      return;
    }
    try {
      await savePythonCandidate(pythonFile.savedFilename, draft);
      saveCandidate(draft);
      setEditing(false);
      toast('Python candidate saved. Run live verification again before approval.');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not save Python candidate.', 'err');
    }
  };

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>TEAM IGNITE · GENERATED PYTHON</Eyebrow>
          <h1>{pythonFile?.name || 'Python candidate'}</h1>
          <p className="surface-lede">This is the actual Python file registered in the current workspace. It remains unverified until live execution and output comparison succeed.</p>
        </div>
        <div className="surface-head-side">
          <Chip tone={state.parityAchieved ? 'ok' : 'warn'}>{state.parityAchieved ? 'PARITY VERIFIED' : 'NOT YET VERIFIED'}</Chip>
        </div>
      </header>
      <Panel title={pythonFile?.name || 'Python candidate'} meta={state.pyView === 'diff' && previousVersion ? `DIFF VS ${previousVersion.original_filename}` : `${code.split('\n').length} LINES · CANDIDATE`}>
        <div className="code-toolbar">
          <div className="code-search-row">
            <div className="seg-group" role="tablist" aria-label="Python view mode">
              <button
                type="button"
                role="tab"
                aria-selected={state.pyView === 'source'}
                className={`icon-btn${state.pyView === 'source' ? ' is-active' : ''}`}
                onClick={() => setPyView('source')}
              >
                SOURCE
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={state.pyView === 'diff'}
                className={`icon-btn${state.pyView === 'diff' ? ' is-active' : ''}`}
                onClick={() => setPyView('diff')}
                disabled={!previousVersion}
                title={previousVersion ? `Compare against ${previousVersion.original_filename}` : 'No earlier Python version to compare'}
              >
                DIFF {previousVersion ? '' : '(1 VER)'}
              </button>
            </div>
            {state.pyView === 'source' && !editing ? (
              <>
                <input
                  type="search"
                  className="code-search-input"
                  placeholder="Find in Python…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Search Python candidate"
                />
                {searchQuery.trim() ? (
                  <span className="mono-label">{matchingLines} {matchingLines === 1 ? 'line' : 'lines'}</span>
                ) : null}
              </>
            ) : null}
          </div>
          <div className="code-actions">
            <button type="button" className="icon-btn" onClick={copy}><Glyph name={copied ? 'check' : 'logs'} size={13} /> {copied ? 'COPIED' : 'COPY'}</button>
            <button type="button" className="icon-btn" onClick={download}><Glyph name="download" size={13} /> DOWNLOAD</button>
            <button type="button" className="icon-btn" onClick={() => { setDraft(code); setEditing(true); }}><Glyph name="workspace" size={13} /> EDIT</button>
          </div>
        </div>
        {editing ? (
          <div className="candidate-editor">
            <div className="editor-bar"><span className="editor-file">{pythonFile?.name}</span><span className="editor-state">EDITING · RE-VERIFY AFTER SAVING</span></div>
            <textarea className="source-editor" value={draft} spellCheck={false} onChange={(event) => setDraft(event.target.value)} aria-label="Edit Python candidate" />
            <div className="editor-foot">
              <span>Changes invalidate previous verification evidence.</span>
              <div>
                <button type="button" className="btn btn-outline sm" onClick={() => setEditing(false)}>Cancel</button>
                <button type="button" className="btn btn-red sm" onClick={() => void save()} disabled={!draft.trim() || draft === code}>Save candidate</button>
              </div>
            </div>
          </div>
        ) : state.pyView === 'diff' && previousVersion ? (
          <div className="codeblock" style={{ maxHeight: 680 }}>
            <div className="code-scroll">
              {diffRows.map((row, idx) => (
                <div
                  key={idx}
                  className={`code-line${row.kind === 'add' ? ' is-diff-add' : row.kind === 'del' ? ' is-diff-del' : ''}`}
                >
                  <span className="code-num">{row.oldNum ?? ' '}</span>
                  <span className="code-num">{row.newNum ?? ' '}</span>
                  <span className="code-map">{row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '}</span>
                  <code className="code-text">{row.line}</code>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <CodeBlock
            code={code}
            language="python"
            searchQuery={searchQuery}
            showLineMap
            onTraceLine={(cobolLine) => {
              setSourceLine(cobolLine);
              openApp('source');
              toast(`Highlighted traced COBOL line ${cobolLine}.`);
            }}
            maxHeight={680}
          />
        )}
      </Panel>
      <button className="link-arrow" onClick={() => openApp('execute')}>Open live verification <Glyph name="arrow" size={13} /></button>
    </div>
  );
}
