import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePg } from '../state/store';
import { getEvidence, type EvidenceRecord } from '../services/paritygate';
import Glyph from '../components/Glyph';
import { Eyebrow, Panel, Chip } from '../components/ui';

type FilterMode = 'ALL' | 'PASS' | 'FAIL';
type ViewMode = 'side_by_side' | 'raw' | 'bytes' | 'normalization';

function formatWhitespace(text: string): string {
  return text.replace(/ /g, '·').replace(/\r/g, '␍').replace(/\n/g, '↵\n');
}

function normalizeText(text: string, mode: 'crlf' | 'trailing_newline' | 'trailing_spaces'): string {
  if (mode === 'crlf') return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (mode === 'trailing_newline') return text.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n+$/, '');
}

export default function ParityApp() {
  const { state, openApp } = usePg();
  const [runs, setRuns] = useState<EvidenceRecord[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState('');
  const [filter, setFilter] = useState<FilterMode>('ALL');
  const [viewMode, setViewMode] = useState<ViewMode>('side_by_side');
  const [showWhitespace, setShowWhitespace] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getEvidence(state.activeProjectId || undefined);
      const list = result.evidence as EvidenceRecord[];
      setRuns(list);
      setSelectedId((old) => (list.some((r) => r.evidence_id === old) ? old : list[0]?.evidence_id || ''));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load live evidence.');
    } finally {
      setLoading(false);
    }
  }, [state.activeProjectId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const filteredRuns = useMemo(() => {
    if (filter === 'ALL') return runs;
    if (filter === 'PASS') return runs.filter((r) => Boolean(r.verification?.parity));
    return runs.filter((r) => !r.verification?.parity);
  }, [runs, filter]);

  const selected = filteredRuns.find((r) => r.evidence_id === selectedId) || filteredRuns[0] || runs[0];
  const v = selected?.verification;
  const ex = selected?.execution;

  const sideBySideRows = useMemo(() => {
    const cobolLines = (v?.cobol_output ?? '').split('\n');
    const pythonLines = (v?.python_output ?? '').split('\n');
    const maxLines = Math.min(Math.max(cobolLines.length, pythonLines.length), 300);
    const rows: Array<{ line: number; cobol: string | null; python: string | null; equal: boolean }> = [];
    for (let i = 0; i < maxLines; i += 1) {
      const c = i < cobolLines.length ? cobolLines[i] : null;
      const p = i < pythonLines.length ? pythonLines[i] : null;
      rows.push({ line: i + 1, cobol: c, python: p, equal: c === p });
    }
    return {
      rows,
      truncated: Math.max(cobolLines.length, pythonLines.length) > 300,
      totalLines: Math.max(cobolLines.length, pythonLines.length),
    };
  }, [v?.cobol_output, v?.python_output]);

  const normalizationDiag = useMemo(() => {
    const a = v?.cobol_output ?? '';
    const b = v?.python_output ?? '';
    return {
      exactMatch: Boolean(v?.parity),
      crlfMatch: normalizeText(a, 'crlf') === normalizeText(b, 'crlf'),
      newlineTrimMatch: normalizeText(a, 'trailing_newline') === normalizeText(b, 'trailing_newline'),
      spaceTrimMatch: normalizeText(a, 'trailing_spaces') === normalizeText(b, 'trailing_spaces'),
    };
  }, [v?.cobol_output, v?.python_output, v?.parity]);

  const hex = (n: number | null) => (n === null ? 'EOF' : `0x${n.toString(16).padStart(2, '0').toUpperCase()}`);
  const renderOutputText = (txt: string | null | undefined) => {
    if (txt === null || txt === undefined) return '∅ (EOF)';
    if (txt === '') return '(empty line)';
    return showWhitespace ? formatWhitespace(txt) : txt;
  };

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>TEAM IGNITE · PARITY VERIFICATION</Eyebrow>
          <h1>Compare actual program outputs.</h1>
          <p className="surface-lede">
            Evidence is loaded from completed backend runs. Byte-exact comparison is authoritative; spaces, line endings and final newlines remain significant.
          </p>
        </div>
        <div className="surface-head-side">
          <Chip tone="neutral">{runs.length} live run{runs.length === 1 ? '' : 's'}</Chip>
          <button type="button" className="btn btn-outline sm" onClick={() => void refresh()} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

      {error ? <div className="banner banner-warn" role="alert">{error}</div> : null}

      {!selected ? (
        <Panel title="No live verification evidence" meta="WAITING FOR EXECUTION">
          <p className="panel-note">
            Upload a COBOL source and translated Python candidate, then execute both with the same input. The result will appear here.
          </p>
          <button type="button" className="btn btn-red" onClick={() => openApp('execute')}>
            <Glyph name="play" size={12} /> Open live verification
          </button>
        </Panel>
      ) : (
        <div className="stack">
          <Panel title="Saved execution runs" meta={`${filteredRuns.length} OF ${runs.length} SHOWN`}>
            <div className="code-toolbar">
              <div className="seg-group" role="tablist" aria-label="Filter verification runs">
                {(['ALL', 'PASS', 'FAIL'] as FilterMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={filter === mode}
                    className={`icon-btn${filter === mode ? ' is-active' : ''}`}
                    onClick={() => setFilter(mode)}
                  >
                    {mode === 'FAIL' ? 'MISMATCH / FAILED' : mode}
                  </button>
                ))}
              </div>
              <label className="mono-label parity-ws-toggle">
                <input
                  type="checkbox"
                  checked={showWhitespace}
                  onChange={(e) => setShowWhitespace(e.target.checked)}
                />{' '}
                Show whitespace (· ↵ ␍)
              </label>
            </div>
            {filteredRuns.length === 0 ? (
              <p className="panel-note">No runs match the selected filter.</p>
            ) : (
              <div className="change-list">
                {filteredRuns.map((run) => (
                  <button
                    key={run.evidence_id}
                    type="button"
                    className={`change-card${selected.evidence_id === run.evidence_id ? ' is-selected' : ''}`}
                    onClick={() => setSelectedId(run.evidence_id)}
                  >
                    <span className="cc-id">{run.verification?.parity ? 'PASS' : 'DIFF'}</span>
                    <span className="cc-copy">
                      <strong>{run.source_file}</strong>
                      <em>{run.generated_file}</em>
                      <span className="cc-meta">
                        {new Date(run.timestamp).toLocaleString()} · {run.verification?.status || 'UNKNOWN'}
                        {run.invalidated_at ? ' · STALE' : ''}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </Panel>

          <Panel
            title="Exact output comparison"
            meta={`${selected.source_file} ↔ ${selected.generated_file}${selected.candidate_version ? ` · v${selected.candidate_version}` : ''}`}
          >
            {selected.invalidated_at ? (
              <div className="banner banner-warn">
                Candidate code changed after this run ({new Date(selected.invalidated_at).toLocaleString()}). Re-run verification before review approval.
              </div>
            ) : null}

            <div className="config-grid">
              <div>
                <span className="field-label">RESULT</span>
                <p>
                  <strong>{v?.status || 'UNKNOWN'}</strong> — {v?.message || 'No result message.'}
                </p>
              </div>
              <div>
                <span className="field-label">BYTE DIFFERENCES</span>
                <p>{v?.total_differences ?? 0} ({v?.line_difference_count ?? sideBySideRows.rows.filter((r) => !r.equal).length} lines)</p>
              </div>
              <div>
                <span className="field-label">COBOL OUTPUT</span>
                <p>
                  {v?.cobol_bytes ?? '—'} bytes · {v?.cobol_records ?? '—'} records
                  {typeof ex?.cobol?.execution_time === 'number' ? ` · ${ex.cobol.execution_time} ms` : ''}
                </p>
              </div>
              <div>
                <span className="field-label">PYTHON OUTPUT</span>
                <p>
                  {v?.python_bytes ?? '—'} bytes · {v?.python_records ?? '—'} records
                  {typeof ex?.python?.execution_time === 'number' ? ` · ${ex.python.execution_time} ms` : ''}
                </p>
              </div>
            </div>

            <div className="config-grid">
              <div>
                <span className="field-label">COBOL SHA-256</span>
                <p className="mono">{v?.cobol_sha256 || 'Unavailable'}</p>
              </div>
              <div>
                <span className="field-label">PYTHON SHA-256</span>
                <p className="mono">{v?.python_sha256 || 'Unavailable'}</p>
              </div>
              <div>
                <span className="field-label">SANDBOX & RUNTIMES</span>
                <p className="mono">
                  {ex?.cobol?.sandbox || ex?.python?.sandbox || 'unknown'}
                  {ex?.runtimes?.gnucobol ? ` · ${ex.runtimes.gnucobol}` : ''}
                  {ex?.runtimes?.python ? ` · ${ex.runtimes.python}` : ''}
                </p>
              </div>
              <div>
                <span className="field-label">DIAGNOSIS</span>
                <p>{v?.likely_cause || (v?.parity ? 'Exact stdout byte match on tested input.' : 'Inspect side-by-side diff and byte offsets below.')}</p>
              </div>
            </div>

            <div className="code-toolbar">
              <div className="seg-group" role="tablist" aria-label="Comparison view mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'side_by_side'}
                  className={`icon-btn${viewMode === 'side_by_side' ? ' is-active' : ''}`}
                  onClick={() => setViewMode('side_by_side')}
                >
                  SIDE-BY-SIDE LINES
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'raw'}
                  className={`icon-btn${viewMode === 'raw' ? ' is-active' : ''}`}
                  onClick={() => setViewMode('raw')}
                >
                  RAW STDOUT
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'bytes'}
                  className={`icon-btn${viewMode === 'bytes' ? ' is-active' : ''}`}
                  onClick={() => setViewMode('bytes')}
                >
                  BYTE OFFSETS ({v?.total_differences ?? 0})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'normalization'}
                  className={`icon-btn${viewMode === 'normalization' ? ' is-active' : ''}`}
                  onClick={() => setViewMode('normalization')}
                >
                  NORMALIZATION
                </button>
              </div>
            </div>

            {viewMode === 'side_by_side' ? (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>LINE</th>
                      <th>STATUS</th>
                      <th>COBOL STDOUT</th>
                      <th>PYTHON STDOUT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sideBySideRows.rows.map((row) => (
                      <tr key={row.line} className={row.equal ? '' : 'parity-row-diff'}>
                        <td className="mono">{row.line}</td>
                        <td>
                          <Chip tone={row.equal ? 'ok' : 'err'}>{row.equal ? 'MATCH' : 'DIFF'}</Chip>
                        </td>
                        <td className="mono parity-cell-pre">{renderOutputText(row.cobol)}</td>
                        <td className="mono parity-cell-pre">{renderOutputText(row.python)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {sideBySideRows.truncated ? (
                  <p className="panel-note">Showing first 300 of {sideBySideRows.totalLines} output lines.</p>
                ) : null}
              </div>
            ) : null}

            {viewMode === 'raw' ? (
              <div className="config-grid">
                <div>
                  <span className="field-label">COBOL STDOUT</span>
                  <pre className="code-preview">{v?.cobol_output ? (showWhitespace ? formatWhitespace(v.cobol_output) : v.cobol_output) : '(empty output)'}</pre>
                </div>
                <div>
                  <span className="field-label">PYTHON STDOUT</span>
                  <pre className="code-preview">{v?.python_output ? (showWhitespace ? formatWhitespace(v.python_output) : v.python_output) : '(empty output)'}</pre>
                </div>
              </div>
            ) : null}

            {viewMode === 'bytes' ? (
              v?.byte_differences?.length ? (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>BYTE OFFSET</th>
                        <th>COBOL</th>
                        <th>PYTHON</th>
                      </tr>
                    </thead>
                    <tbody>
                      {v.byte_differences.slice(0, 100).map((d) => (
                        <tr key={d.offset}>
                          <td>{d.offset}</td>
                          <td className="mono">{hex(d.cobol)}</td>
                          <td className="mono">{hex(d.python)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="panel-note">Zero byte-level differences recorded for this run.</p>
              )
            ) : null}

            {viewMode === 'normalization' ? (
              <div className="stack">
                <p className="panel-note">
                  ParityGate treats byte-exact stdout as the authoritative verdict. Diagnostics below reveal whether a mismatch is isolated to line endings or fixed-width padding.
                </p>
                <div className="config-grid">
                  <div>
                    <span className="field-label">BYTE-EXACT (AUTHORITATIVE)</span>
                    <p><Chip tone={normalizationDiag.exactMatch ? 'ok' : 'err'}>{normalizationDiag.exactMatch ? 'EQUIVALENT' : 'MISMATCH'}</Chip></p>
                  </div>
                  <div>
                    <span className="field-label">CRLF NORMALIZED</span>
                    <p><Chip tone={normalizationDiag.crlfMatch ? 'ok' : 'warn'}>{normalizationDiag.crlfMatch ? 'MATCHES WITHOUT CR' : 'STILL DIFFERS'}</Chip></p>
                  </div>
                  <div>
                    <span className="field-label">TRAILING NEWLINE IGNORED</span>
                    <p><Chip tone={normalizationDiag.newlineTrimMatch ? 'ok' : 'warn'}>{normalizationDiag.newlineTrimMatch ? 'MATCHES' : 'STILL DIFFERS'}</Chip></p>
                  </div>
                  <div>
                    <span className="field-label">TRAILING SPACES IGNORED</span>
                    <p><Chip tone={normalizationDiag.spaceTrimMatch ? 'ok' : 'warn'}>{normalizationDiag.spaceTrimMatch ? 'MATCHES' : 'STILL DIFFERS'}</Chip></p>
                  </div>
                </div>
              </div>
            ) : null}
          </Panel>
        </div>
      )}
    </div>
  );
}
