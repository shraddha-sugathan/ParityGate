import { useCallback, useEffect, useState } from 'react';
import { getEvidence, verifyBatch, type BatchVerifyCase, type BatchVerifyResult } from '../services/paritygate';
import { usePg } from '../state/store';
import Glyph from '../components/Glyph';
import { Chip, Eyebrow, Panel } from '../components/ui';

type Evidence = {
  evidence_id: string;
  timestamp: string;
  source_file: string;
  generated_file: string;
  verification?: {
    parity?: boolean;
    status?: string;
    message?: string;
    total_differences?: number;
    cobol_bytes?: number;
    python_bytes?: number;
    cobol_records?: number;
    python_records?: number;
  };
  review?: { decision?: string };
};

const PRESET_EDGE_CASES: BatchVerifyCase[] = [
  { name: 'Positive values (10.00 / 50.00)', input_data: '10.00\n50.00\n' },
  { name: 'Half-cent rounding tie (10.70 / 5.05)', input_data: '10.70\n5.05\n' },
  { name: 'Zero inputs (0.00 / 0.00)', input_data: '0.00\n0.00\n' },
  { name: 'Large boundary (999.99 / 99.99)', input_data: '999.99\n99.99\n' },
  { name: 'Blank stdin', input_data: '' },
];

export default function TestsApp() {
  const { state, toast, recordLiveVerification } = usePg();
  const [runs, setRuns] = useState<Evidence[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cases, setCases] = useState<BatchVerifyCase[]>(PRESET_EDGE_CASES.slice(0, 3));
  const [caseName, setCaseName] = useState('');
  const [caseInput, setCaseInput] = useState('');
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchResult, setBatchResult] = useState<BatchVerifyResult | null>(null);

  const uploadedCobol = [...state.uploads].reverse().find((file) => file.kind === 'COBOL' && file.savedFilename);
  const uploadedPython = [...state.uploads].reverse().find((file) => file.kind === 'PYTHON' && file.savedFilename);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getEvidence(state.activeProjectId || undefined);
      setRuns((result.evidence || []) as unknown as Evidence[]);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load live test evidence.');
    } finally {
      setLoading(false);
    }
  }, [state.activeProjectId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const addCase = () => {
    const name = caseName.trim() || `Case ${cases.length + 1}`;
    if (cases.length >= 10) {
      toast('Maximum 10 test cases per batch.', 'warn');
      return;
    }
    setCases((prev) => [...prev, { name, input_data: caseInput }]);
    setCaseName('');
    setCaseInput('');
  };

  const runBatch = async () => {
    if (!uploadedCobol?.savedFilename || !uploadedPython?.savedFilename) {
      toast('Upload both a COBOL source and Python candidate in Workspace first.', 'warn');
      return;
    }
    if (!cases.length) return;
    setBatchBusy(true);
    setError('');
    try {
      const res = await verifyBatch(
        uploadedCobol.savedFilename,
        uploadedPython.savedFilename,
        cases,
        state.activeProjectId || undefined,
      );
      setBatchResult(res);
      const last = res.results[res.results.length - 1];
      if (last) {
        recordLiveVerification({
          parity: res.allPassed,
          status: res.allPassed ? 'PASS' : 'MISMATCH',
          sourceFile: uploadedCobol.name,
          generatedFile: uploadedPython.name,
          evidenceId: last.evidence_id,
        });
      }
      toast(
        `Batch complete: ${res.passed}/${res.total} cases matched exact COBOL bytes.`,
        res.allPassed ? 'ok' : 'warn',
      );
      await refresh();
    } catch (caught) {
      const msg = caught instanceof Error ? caught.message : 'Batch execution failed.';
      setError(msg);
      toast(msg, 'err');
    } finally {
      setBatchBusy(false);
    }
  };

  const passed = runs.filter((r) => r.verification?.parity).length;
  const failed = runs.filter((r) => r.verification && !r.verification.parity).length;

  return (
    <div className="surface-pad tests-live-surface">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>LIVE EVIDENCE · TEST MATRIX & RUNS</Eyebrow>
          <h1>Test results from real executions.</h1>
          <p className="surface-lede">
            Run a multi-case input matrix through GnuCOBOL and Python in the isolated sandbox, or inspect every recorded
            backend verification run. No synthetic pass results are fabricated.
          </p>
        </div>
        <div className="surface-head-side">
          <button type="button" className="btn btn-outline sm" onClick={() => void refresh()}>
            Refresh results
          </button>
        </div>
      </header>

      <div className="test-stats live-test-stats">
        <div className="stat">
          <span className="stat-label">RECORDED RUNS</span>
          <strong>{runs.length}</strong>
          <small>from live backend</small>
        </div>
        <div className="stat">
          <span className="stat-label">PARITY PASSED</span>
          <strong>{passed}</strong>
          <small>exact output match</small>
        </div>
        <div className="stat">
          <span className="stat-label">MISMATCH / FAILED</span>
          <strong>{failed}</strong>
          <small>requires investigation</small>
        </div>
      </div>

      {error ? (
        <div className="banner banner-warn" role="alert">
          {error}
        </div>
      ) : null}

      <Panel
        title="Multi-case batch verification"
        meta={uploadedCobol && uploadedPython ? `${uploadedCobol.name} → ${uploadedPython.name}` : 'UPLOAD FILES IN WORKSPACE'}
        action={
          <div className="button-row" style={{ marginTop: 0 }}>
            <button type="button" className="btn btn-outline sm" onClick={() => setCases(PRESET_EDGE_CASES)}>
              Load numeric presets
            </button>
            <button
              type="button"
              className="btn btn-red sm"
              disabled={batchBusy || !cases.length || !uploadedCobol || !uploadedPython}
              onClick={() => void runBatch()}
            >
              <Glyph name="play" size={11} /> {batchBusy ? 'RUNNING MATRIX…' : `RUN ${cases.length} CASES`}
            </button>
          </div>
        }
      >
        <div className="stack">
          <div className="config-grid">
            <label className="field">
              <span className="field-label">CASE NAME</span>
              <input
                value={caseName}
                onChange={(e) => setCaseName(e.target.value)}
                placeholder="e.g. Negative hours boundary"
              />
            </label>
            <label className="field">
              <span className="field-label">STDIN INPUT (LITERAL BYTES)</span>
              <textarea
                rows={2}
                value={caseInput}
                onChange={(e) => setCaseInput(e.target.value)}
                placeholder="10.00&#10;50.00&#10;"
              />
            </label>
          </div>
          <div className="button-row" style={{ marginTop: 0 }}>
            <button type="button" className="btn btn-outline sm" onClick={addCase}>
              Add test case
            </button>
          </div>

          {cases.length ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>CASE</th>
                    <th>STDIN PREVIEW</th>
                    <th>ACTION</th>
                  </tr>
                </thead>
                <tbody>
                  {cases.map((c, idx) => (
                    <tr key={`${c.name}-${idx}`}>
                      <td>{c.name}</td>
                      <td className="mono">{JSON.stringify(c.input_data).slice(0, 60)}</td>
                      <td>
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() => setCases((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {batchResult ? (
            <div className="stack">
              <div className="banner" role="status">
                Batch result: {batchResult.passed}/{batchResult.total} cases matched exact COBOL bytes.
              </div>
              <div className="live-test-list">
                {batchResult.results.map((item) => (
                  <article className="live-test-row" key={item.evidence_id}>
                    <div className="live-test-main">
                      <strong>{item.name}</strong>
                      <small>Evidence {item.evidence_id.slice(0, 8)}</small>
                      <p>{item.verification.message}</p>
                    </div>
                    <div className="live-test-result">
                      <Chip tone={item.verification.parity ? 'ok' : 'red'}>{item.verification.status}</Chip>
                      <small>{item.verification.total_differences ?? 0} byte diffs</small>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </Panel>

      <Panel title="Execution test suite" meta="REAL RUNS · NEWEST FIRST">
        {loading ? (
          <p className="panel-note">Loading recorded test results…</p>
        ) : !runs.length ? (
          <div className="live-empty-state">
            <strong>No test executions recorded yet.</strong>
            <p>
              Upload a COBOL module and Python candidate, then run live verification above or from Execute. Each
              completed execution appears here automatically.
            </p>
          </div>
        ) : (
          <div className="live-test-list">
            {runs.map((run) => {
              const parity = Boolean(run.verification?.parity);
              return (
                <article className="live-test-row" key={run.evidence_id}>
                  <div className="live-test-main">
                    <div className="live-test-title">
                      <strong>{run.source_file || 'COBOL source'}</strong>
                      <span className="live-test-arrow">→</span>
                      <strong>{run.generated_file || 'Python candidate'}</strong>
                    </div>
                    <small>
                      {new Date(run.timestamp).toLocaleString()} · Run {run.evidence_id}
                    </small>
                    <p>{run.verification?.message || 'No verification message was recorded.'}</p>
                  </div>
                  <div className="live-test-result">
                    <Chip tone={parity ? 'ok' : 'red'}>
                      {run.verification?.status || (parity ? 'PASS' : 'MISMATCH')}
                    </Chip>
                    <small>{run.verification?.total_differences ?? '—'} byte differences</small>
                    <small>
                      {run.verification?.cobol_bytes ?? '—'} / {run.verification?.python_bytes ?? '—'} output bytes
                    </small>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}
