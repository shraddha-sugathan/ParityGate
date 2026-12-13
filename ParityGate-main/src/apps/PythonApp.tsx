import { useMemo, useState } from 'react';
import { MODULE, PYTHON_V1, PYTHON_V2, PY_VERSION_LABEL, REPAIR_DIFF } from '../data/demo';
import { activePython, usePg } from '../state/store';
import CodeBlock from '../components/CodeBlock';
import Glyph from '../components/Glyph';
import { Chip, DemoTag, Eyebrow, MetaRow, Panel, Stat } from '../components/ui';

export default function PythonApp() {
  const { state, setVersion, setPyView, setSourceLine, openApp, translateWithGemini, toast, saveCandidate } = usePg();
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const code = activePython(state);
  const isLive = Boolean(state.livePython) && !state.candidateEdited;
  const tracedCount = useMemo(
    () => code.split('\n').filter((line) => /COBOL \d{4}/.test(line)).length,
    [code],
  );
  const verified = state.parityAchieved && state.pythonVersion === 2 && !isLive && !state.candidateEdited;
  const linkedLines = useMemo(() => {
    if (!state.sourceLine) return [] as number[];
    const token = `COBOL ${String(state.sourceLine).padStart(4, '0')}`;
    return code
      .split('\n')
      .map((line, index) => (line.includes(token) ? index + 1 : 0))
      .filter((line) => line > 0);
  }, [code, state.sourceLine]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast('Candidate copied to the clipboard. Unverified code should not be pasted into production.');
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
    link.download = 'payroll_calc.py';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>GENERATED CANDIDATE · PYTHON</Eyebrow>
          <h1>Readable Python. Every line traceable.</h1>
          <p className="surface-lede">
            Typed dataclasses, Decimal monetary fields and a statement-level link back to COBOL. Generated
            code is never described as verified until the execution loop proves it.
          </p>
        </div>
        <div className="surface-head-side">
          <Chip tone={verified ? 'ok' : 'warn'}>{verified ? 'PARITY VERIFIED' : 'UNTRUSTED CANDIDATE'}</Chip>
          <MetaRow
            items={[
              ['MODEL', state.gemini.mode === 'live' ? state.settings.model : 'gemini-2.5-flash'],
              ['TEMPERATURE', state.settings.temperature.toFixed(2)],
              ['TARGET', MODULE.target],
              ['TRACED', `${tracedCount} statements`],
            ]}
          />
        </div>
      </header>

      {!verified ? (
        <div className="banner banner-warn">
          <Glyph name="warn" size={15} />
          <div>
            <strong>{state.candidateEdited ? 'This candidate was edited by a human.' : 'This is an untrusted candidate.'}</strong>
            <span>
              {state.candidateEdited
                ? 'Editing invalidated the recorded parity evidence. Re-run the execution and comparison before this can be approved.'
                : isLive
                ? 'Live Gemini output received in this session. No execution evidence exists for it yet — run the suite before reading these values as correct.'
                : state.parityAchieved
                  ? 'Repair 01 produced executable parity, but approval has not been recorded. It is verified, not yet approved for deployment.'
                  : 'Version 1 has not passed byte-level verification. The demonstrated defect is in the levy calculation.'}
            </span>
          </div>
          <button className="link-btn" onClick={() => openApp('execute')}>
            Open execution
          </button>
        </div>
      ) : (
        <div className="banner banner-ok">
          <Glyph name="check" size={15} />
          <div>
            <strong>Executable parity achieved for this session.</strong>
            <span>
              8/8 records and the full 640-byte output match the GnuCOBOL baseline. Human approval is still
              outstanding, so the module remains blocked from deployment.
            </span>
          </div>
          <button className="link-btn" onClick={() => openApp('review')}>
            Go to review
          </button>
        </div>
      )}

      <div className="split-64">
        <Panel
          title="payroll_calc.py"
          meta={
            state.candidateEdited
              ? 'REVIEWER-EDITED CANDIDATE'
              : isLive
                ? 'LIVE GEMINI RESPONSE'
                : PY_VERSION_LABEL[state.pythonVersion]
          }
          action={
            <div className="seg-control">
              <button
                className={state.pyView === 'source' ? 'is-active' : ''}
                onClick={() => setPyView('source')}
              >
                Source
              </button>
              <button className={state.pyView === 'diff' ? 'is-active' : ''} onClick={() => setPyView('diff')}>
                Repair diff
              </button>
            </div>
          }
        >
          <div className="code-toolbar">
            <div className="version-switch">
              <button
                className={state.pythonVersion === 1 ? 'is-active' : ''}
                onClick={() => setVersion(1)}
                disabled={isLive || state.candidateEdited}
              >
                v1 · initial
              </button>
              <button
                className={state.pythonVersion === 2 ? 'is-active' : ''}
                onClick={() => setVersion(2)}
                disabled={isLive || state.candidateEdited}
              >
                v2 · repaired
              </button>
            </div>
            <div className="code-actions">
              <button className="icon-btn" onClick={copy} title="Copy candidate">
                <Glyph name={copied ? 'check' : 'logs'} size={13} /> {copied ? 'COPIED' : 'COPY'}
              </button>
              <button className="icon-btn" onClick={download} title="Download candidate">
                <Glyph name="download" size={13} /> DOWNLOAD
              </button>
              <button
                className="icon-btn"
                onClick={() => {
                  setDraft(code);
                  setEditing(true);
                }}
                title="Edit this candidate"
              >
                <Glyph name="workspace" size={13} /> EDIT
              </button>
            </div>
          </div>

          {editing ? (
            <div className="candidate-editor">
              <div className="editor-bar">
                <span className="editor-file">payroll_calc.py</span>
                <span className="editor-state">EDITING · EVIDENCE WILL BE INVALIDATED</span>
              </div>
              <textarea
                className="source-editor"
                value={draft}
                spellCheck={false}
                onChange={(event) => setDraft(event.target.value)}
                aria-label="Edit generated Python candidate"
              />
              <div className="editor-foot">
                <span>Edits are local to this run and must be re-verified.</span>
                <div>
                  <button
                    className="btn btn-outline sm"
                    onClick={() => {
                      setEditing(false);
                      setDraft('');
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    className="btn btn-red sm"
                    onClick={() => {
                      saveCandidate(draft);
                      setEditing(false);
                    }}
                    disabled={!draft.trim() || draft === code}
                  >
                    Save candidate
                  </button>
                </div>
              </div>
            </div>
          ) : state.pyView === 'source' ? (
            <CodeBlock
              code={code}
              language="python"
              showLineMap
              highlight={linkedLines}
              maxHeight={560}
              onLineClick={(line) => {
                const match = code.split('\n')[line - 1]?.match(/COBOL (\d{4})/);
                if (match) {
                  setSourceLine(Number(match[1]));
                  openApp('source');
                } else {
                  toast('This statement has no direct COBOL citation — a provenance gap, not a decoration.', 'warn');
                }
              }}
            />
          ) : (
            <div className="diff-pane">
              <div className="diff-head">
                <span>REPAIR 01 · v1 → v2</span>
                <span className="diff-count">
                  <i className="add" /> 3 added <i className="rem" /> 3 removed
                </span>
              </div>
              <div className="diff-body">
                {REPAIR_DIFF.map((row, index) => (
                  <div className={`diff-row is-${row.kind}`} key={index}>
                    <span className="diff-ln">{row.n1 ?? ''}</span>
                    <span className="diff-ln">{row.n2 ?? ''}</span>
                    <span className="diff-sign">
                      {row.kind === 'added' ? '+' : row.kind === 'removed' ? '−' : ' '}
                    </span>
                    <code>{row.text}</code>
                  </div>
                ))}
              </div>
              <p className="diff-note">
                <Glyph name="warn" size={12} /> The defect is a rounding-mode mismatch, not a syntax error. The
                corrected candidate uses Decimal and ROUND_HALF_UP on every monetary field.
              </p>
            </div>
          )}

          <div className="code-legend">
            <span>
              <i className="lg-red" /> <code># COBOL 00xx</code> references are clickable and open the source.
            </span>
            <span>{code.split('\n').length} lines · UTF-8 · Python 3.11</span>
          </div>
        </Panel>

        <div className="stack">
          <div className="rail-card">
            <span className="rail-kicker">PROVENANCE</span>
            <div className="rail-mini">
              <Stat label="STATEMENTS" value={String(code.split('\n').length)} />
              <Stat label="TRACED" value={String(tracedCount)} note="COBOL citations" />
              <Stat label="UNTRACED" value={String(code.split('\n').length - tracedCount)} note="includes boilerplate" />
            </div>
            <div className="provenance-bar" aria-hidden="true">
              <span style={{ width: `${Math.round((tracedCount / code.split('\n').length) * 100)}%` }} />
            </div>
            <p className="rail-note">
              Traceability is statement-level. Helper boilerplate is not attributed to a COBOL line, and that
              gap is shown rather than hidden.
            </p>
          </div>

          <div className="rail-card">
            <span className="rail-kicker">VERSIONS</span>
            <div className="version-list">
              <button className={state.pythonVersion === 1 ? 'is-active' : ''} onClick={() => setVersion(1)}>
                <span>v1</span>
                <strong>Initial translation</strong>
                <em>UNVERIFIED · 2 field mismatches</em>
              </button>
              <button
                className={state.pythonVersion === 2 ? 'is-active' : ''}
                onClick={() => setVersion(2)}
                disabled={state.attempts === 0}
              >
                <span>v2</span>
                <strong>Repair 01</strong>
                <em>{state.attempts === 0 ? 'NOT GENERATED YET' : 'BYTE PARITY · AWAITING APPROVAL'}</em>
              </button>
              {isLive ? (
                <div className="version-live">
                  <span>LIVE</span>
                  <strong>Gemini response</strong>
                  <em>NOT EXECUTED</em>
                </div>
              ) : null}
            </div>
          </div>

          <div className="rail-card">
            <span className="rail-kicker">SOURCE LINKS</span>
            <ul className="rail-list">
              <li>Gross calculation → COBOL line {state.sourceLine ?? '0039'}</li>
              <li>Levied tax with ROUNDED → defect locus</li>
              <li>80-byte report formatting → STRING block</li>
            </ul>
            <button className="link-arrow" onClick={() => openApp('source')}>
              Browse COBOL source <Glyph name="arrow" size={13} />
            </button>
          </div>

          <div className="rail-card">
            <span className="rail-kicker">GENERATION</span>
            <MetaRow
              items={[
                ['MODEL', state.settings.model],
                ['PROMPT TOKENS', '4,112'],
                ['COMPLETION', '2,180'],
                ['EST. COST', '$0.0021'],
              ]}
            />
            <button
              className="btn btn-outline sm full"
              onClick={() => void translateWithGemini()}
              disabled={state.gemini.busy}
            >
              {state.gemini.busy ? 'CALLING GEMINI…' : 'REQUEST FRESH TRANSLATION'}
            </button>
            <DemoTag>Recorded demo · figures illustrative</DemoTag>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <Panel title="Candidate annotations" meta="AUTO-EXTRACTED">
          <ul className="ann-list">
            <li>
              <span>SAFE</span>
              <p>Dataclasses freeze record state; offsets are constants tied to the copybook width.</p>
            </li>
            <li>
              <span>REVIEW</span>
              <p>Blank input lines are skipped. COBOL would treat a blank line as a record of spaces.</p>
            </li>
            <li>
              <span>DEFECT</span>
              <p>
                v1 rounds the levy through a float. Half-cent values diverge from COBOL ROUNDED
                ({PYTHON_V1.includes('round(float') ? 'round(float(...))' : 'float'}).
              </p>
            </li>
          </ul>
        </Panel>
        <Panel title="Verification target" meta="WHAT MUST BE TRUE">
          <ul className="check-list">
            <li>
              <Glyph name="check" size={13} /> Identical 640-byte output for 8 records
            </li>
            <li>
              <Glyph name="check" size={13} /> Return code 0 for both runtimes
            </li>
            <li>
              <Glyph name="check" size={13} /> Record count parity (8 / 8)
            </li>
            <li>
              <Glyph name="check" size={13} /> Field parity at copybook offsets
            </li>
            <li className="is-pending">
              <Glyph name="warn" size={13} /> Human approval recorded by a named reviewer
            </li>
          </ul>
          <p className="panel-note">
            {PYTHON_V2.includes('ROUND_HALF_UP') ? 'v2 applies ROUND_HALF_UP consistently.' : 'v2 unavailable in this state.'}
          </p>
        </Panel>
      </div>
    </div>
  );
}
