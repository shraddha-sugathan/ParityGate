import { useCallback, useEffect, useMemo, useState } from 'react';
import { getAllProjectEvidence, type EvidenceRecord } from '../services/paritygate';
import { usePg } from '../state/store';
import { PairBars } from '../components/Charts';
import Glyph from '../components/Glyph';
import { Chip, Eyebrow, MetaRow, Panel, Stat } from '../components/ui';

export default function BenchmarksApp() {
  const { state, openApp } = usePg();
  const [evidence, setEvidence] = useState<EvidenceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await getAllProjectEvidence();
      setEvidence(list);
      setError('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to load execution telemetry.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const metrics = useMemo(() => {
    const total = evidence.length;
    const passed = evidence.filter((e) => e.verification?.parity).length;
    const passRate = total ? Math.round((passed / total) * 1000) / 10 : 0;
    const cobolTimes = evidence.map((e) => e.execution?.cobol?.execution_time).filter((v): v is number => typeof v === 'number');
    const pythonTimes = evidence.map((e) => e.execution?.python?.execution_time).filter((v): v is number => typeof v === 'number');
    const avgCobol = cobolTimes.length ? (cobolTimes.reduce((a, b) => a + b, 0) / cobolTimes.length).toFixed(3) : '—';
    const avgPython = pythonTimes.length ? (pythonTimes.reduce((a, b) => a + b, 0) / pythonTimes.length).toFixed(3) : '—';
    const repairs = evidence.filter((e) => (e.repair_attempt ?? 0) > 0).length;
    const approved = evidence.filter((e) => e.review?.decision === 'APPROVED').length;

    const byModule = new Map<string, { total: number; passed: number }>();
    for (const ev of evidence) {
      const name = (ev.source_file || 'module').replace(/\.(cbl|cob)$/i, '').slice(0, 14);
      const curr = byModule.get(name) || { total: 0, passed: 0 };
      curr.total += 1;
      if (ev.verification?.parity) curr.passed += 1;
      byModule.set(name, curr);
    }
    const chartData = Array.from(byModule.entries())
      .slice(0, 6)
      .map(([module, counts]) => ({
        module,
        baseline: 0,
        paritygate: Math.round((counts.passed / counts.total) * 100),
      }));

    return { total, passed, passRate, avgCobol, avgPython, repairs, approved, chartData };
  }, [evidence]);

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>EVALUATION · MEASURED EXECUTION TELEMETRY</Eyebrow>
          <h1>Real parity metrics across your runs.</h1>
          <p className="surface-lede">
            All metrics below are computed directly from your executed COBOL and Python verification evidence stored in
            PostgreSQL.
          </p>
        </div>
        <div className="surface-head-side">
          <button type="button" className="btn btn-outline sm" onClick={() => void refresh()} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh metrics'}
          </button>
          <MetaRow
            items={[
              ['EVIDENCE RUNS', String(metrics.total)],
              ['AI CALLS', String(state.gemini.usage.calls)],
              ['AI TOKENS', state.gemini.usage.totalTokens.toLocaleString()],
            ]}
          />
        </div>
      </header>

      {error ? (
        <div className="banner banner-warn" role="alert">
          {error}
        </div>
      ) : null}

      <div className="bench-stats is-wide">
        <Stat label="TOTAL RUNS" value={loading ? '—' : String(metrics.total)} note="real executions" />
        <Stat
          label="BYTE PARITY RATE"
          value={loading ? '—' : `${metrics.passRate}%`}
          note={`${metrics.passed} passed`}
          tone={metrics.passRate >= 80 ? 'ok' : metrics.total ? 'warn' : undefined}
        />
        <Stat label="AVG COBOL TIME" value={metrics.avgCobol === '—' ? '—' : `${metrics.avgCobol}s`} note="GnuCOBOL" />
        <Stat label="AVG PYTHON TIME" value={metrics.avgPython === '—' ? '—' : `${metrics.avgPython}s`} note="CPython" />
        <Stat label="REPAIR ATTEMPTS" value={String(metrics.repairs)} note="Gemini loop runs" />
        <Stat label="HUMAN APPROVED" value={String(metrics.approved)} note="signed off" tone="ok" />
      </div>

      {!loading && !evidence.length ? (
        <Panel title="No measured runs yet" meta="AWAITING VERIFICATION">
          <div className="live-empty-state">
            <strong>Run your first COBOL ↔ Python verification to populate metrics.</strong>
            <p>
              ParityGate does not display synthetic benchmark percentages as real project data. Execute a module in Dual
              Execution or Test Suite to record real timings and parity outcomes.
            </p>
            <button type="button" className="btn btn-red sm" onClick={() => openApp('execute')}>
              <Glyph name="play" size={12} /> Open Dual Execution
            </button>
          </div>
        </Panel>
      ) : (
        <>
          {metrics.chartData.length ? (
            <Panel title="Verified parity rate by module" meta="MEASURED FROM BACKEND EVIDENCE">
              <PairBars
                data={metrics.chartData}
                unit="%"
                max={100}
                leftLabel="Baseline (unverified)"
                rightLabel="ParityGate verified %"
                height={240}
              />
            </Panel>
          ) : null}

          <Panel title="Executed run breakdown" meta={`${evidence.length} RECORDED RUNS`}>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>MODULE</th>
                    <th>CANDIDATE</th>
                    <th>STATUS</th>
                    <th>BYTE DIFFS</th>
                    <th>COBOL TIME</th>
                    <th>PYTHON TIME</th>
                    <th>REVIEW</th>
                  </tr>
                </thead>
                <tbody>
                  {evidence.slice(0, 25).map((ev) => (
                    <tr key={ev.evidence_id}>
                      <td className="mono">{ev.source_file}</td>
                      <td className="mono">{ev.generated_file}</td>
                      <td>
                        <Chip tone={ev.verification?.parity ? 'ok' : 'red'}>
                          {ev.verification?.status || 'UNKNOWN'}
                        </Chip>
                      </td>
                      <td className="mono">{ev.verification?.total_differences ?? 0}</td>
                      <td className="mono">
                        {typeof ev.execution?.cobol?.execution_time === 'number'
                          ? `${ev.execution.cobol.execution_time.toFixed(3)}s`
                          : '—'}
                      </td>
                      <td className="mono">
                        {typeof ev.execution?.python?.execution_time === 'number'
                          ? `${ev.execution.python.execution_time.toFixed(3)}s`
                          : '—'}
                      </td>
                      <td>{ev.review?.decision || 'PENDING'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}
