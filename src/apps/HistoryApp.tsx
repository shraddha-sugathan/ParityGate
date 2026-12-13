import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePg } from '../state/store';
import Glyph from '../components/Glyph';
import { Chip, Eyebrow, MetaRow, Panel, Stat } from '../components/ui';
import { getEvidence, type EvidenceRecord } from '../services/paritygate';

type RunRow = {
  id: string;
  module: string;
  verdict: 'achieved' | 'review' | 'mismatch' | 'failed';
  date: string;
  parity: string;
  attempts: number;
  reviewer: string;
  status: string;
  record: EvidenceRecord;
  latestVerification: EvidenceRecord['verification'];
  latestFile: string;
};

const TONE: Record<RunRow['verdict'], 'ok' | 'warn' | 'err' | 'neutral'> = {
  achieved: 'ok', review: 'warn', mismatch: 'err', failed: 'err',
};

function moduleName(filename: string) {
  return filename.split(/[\\/]/).pop()?.replace(/\.(cbl|cob)$/i, '') || filename || 'Unknown module';
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function toRunRows(records: EvidenceRecord[]): RunRow[] {
  return records
    .filter((record) => !record.parent_evidence_id && (!record.repair_attempt || record.repair_attempt === 0))
    .map((record) => {
      const latestVerification = record.latest_verification || record.verification;
      const attempts = record.repair_history?.length || 0;
      const review = record.review;
      const failed = latestVerification.status?.includes('FAILED') || !record.execution?.cobol?.success || !record.execution?.python?.success;
      const verdict: RunRow['verdict'] = latestVerification.parity
        ? (review?.decision === 'APPROVED' ? 'achieved' : 'review')
        : (failed ? 'failed' : 'mismatch');
      const total = latestVerification.cobol_bytes ?? latestVerification.python_bytes;
      const parity = latestVerification.parity ? '100%' : (total ? `${latestVerification.total_differences ?? 0} byte diffs` : '—');
      return {
        id: record.run_id || record.evidence_id,
        module: moduleName(record.source_file),
        verdict,
        date: formatDate(record.timestamp),
        parity,
        attempts,
        reviewer: review?.reviewer || (review?.decision ? review.decision : 'pending'),
        status: latestVerification.status || 'UNKNOWN',
        record,
        latestVerification,
        latestFile: record.latest_generated_file || record.generated_file,
      };
    })
    .sort((a, b) => new Date(b.record.timestamp).getTime() - new Date(a.record.timestamp).getTime());
}

export default function HistoryApp() {
  const { state, openApp, toast } = usePg();
  const [filter, setFilter] = useState<'ALL' | RunRow['verdict']>('ALL');
  const [records, setRecords] = useState<EvidenceRecord[]>([]);
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const result = await getEvidence(state.activeProjectId || undefined);
      setRecords(result.evidence || []);
      setLoadError('');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load run history.');
    } finally {
      setLoading(false);
    }
  }, [state.activeProjectId]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const allRows = useMemo(() => toRunRows(records), [records]);
  const rows = filter === 'ALL' ? allRows : allRows.filter((row) => row.verdict === filter);
  const current = allRows.find((row) => row.id === selected) || rows[0] || allRows[0];

  useEffect(() => {
    if (current && current.id !== selected) setSelected(current.id);
  }, [current?.id, selected]);

  const approved = allRows.filter((row) => row.verdict === 'achieved').length;
  const pending = allRows.filter((row) => row.verdict === 'review').length;
  const unresolved = allRows.filter((row) => row.verdict === 'mismatch' || row.verdict === 'failed').length;
  const repairTotal = allRows.reduce((sum, row) => sum + row.attempts, 0);
  const avgRepairs = allRows.length ? (repairTotal / allRows.length).toFixed(1) : '0.0';

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>ARCHIVE · LIVE RUN HISTORY</Eyebrow>
          <h1>Every real verification, recorded.</h1>
          <p className="surface-lede">
            Runs are loaded from the backend evidence store. Each row reflects an actual execution, its latest repair result, and its recorded human review.
          </p>
        </div>
        <div className="surface-head-side">
          <MetaRow items={[
            ['TOTAL RUNS', String(allRows.length)],
            ['APPROVED', String(approved)],
            ['AWAITING REVIEW', String(pending)],
            ['UNRESOLVED', String(unresolved)],
          ]} />
          <button className="btn btn-red sm" onClick={() => { setLoading(true); void refresh(); }} disabled={loading}>
            <Glyph name="history" size={12} /> {loading ? 'REFRESHING…' : 'REFRESH HISTORY'}
          </button>
        </div>
      </header>

      <div className="history-stats">
        <Stat label="TOTAL RUNS" value={String(allRows.length)} note="live evidence records" />
        <Stat label="PARITY REACHED" value={String(allRows.filter((row) => row.latestVerification.parity).length)} note="exact-byte matches" tone="ok" />
        <Stat label="PENDING REVIEW" value={String(pending)} note="human decision required" tone="warn" />
        <Stat label="REPAIR ATTEMPTS" value={String(repairTotal)} note={`${avgRepairs} average per run`} />
        <Stat label="UNRESOLVED" value={String(unresolved)} note="mismatch or execution failure" tone="err" />
      </div>

      <div className="filter-row is-tight">
        <span className="filter-label">VERDICT</span>
        <span className="filter-bar">|</span>
        <div className="filter-links">
          {(['ALL', 'achieved', 'review', 'mismatch', 'failed'] as const).map((value) => (
            <button key={value} className={filter === value ? 'is-active' : ''} onClick={() => setFilter(value)}>
              {value.toUpperCase()}
            </button>
          ))}
        </div>
        <span className="showing">SHOWING <b>[{String(rows.length).padStart(2, '0')}]</b> OF <b>[{String(allRows.length).padStart(2, '0')}]</b></span>
      </div>

      {loadError && <div className="dt-fail">History could not refresh: {loadError}</div>}

      <div className="history-grid">
        <div className="panel">
          <div className="history-table">
            <div className="ht-head">
              <span>RUN</span><span>MODULE</span><span>DATE</span><span>PARITY</span><span>REPAIRS</span><span>STATUS</span><span>VERDICT</span><span />
            </div>
            {rows.map((run) => (
              <button key={run.id} className={`ht-row${selected === run.id ? ' is-selected' : ''}`} onClick={() => setSelected(run.id)}>
                <span className="mono">{run.id.slice(0, 8)}</span>
                <span className="mono">{run.module}</span>
                <span className="mono">{run.date}</span>
                <span className="mono">{run.parity}</span>
                <span className="mono">{run.attempts}/3</span>
                <span className="mono">{run.status}</span>
                <span><Chip tone={TONE[run.verdict]}>{run.verdict}</Chip></span>
                <span className="ht-open"><Glyph name="arrow" size={13} /></span>
              </button>
            ))}
            {!loading && rows.length === 0 && (
              <div className="rail-note" style={{ padding: 24 }}>
                {allRows.length ? 'No runs match this verdict filter.' : 'No live runs have been recorded yet. Verify a COBOL/Python pair in Execute and it will appear here.'}
              </div>
            )}
            {loading && rows.length === 0 && <div className="rail-note" style={{ padding: 24 }}>Loading live evidence…</div>}
          </div>
        </div>

        <div className="stack">
          {current ? (
            <>
              <div className="rail-card">
                <span className="rail-kicker">SELECTED LIVE RUN</span>
                <h3 className="rail-title">{current.module}</h3>
                <p className="rail-sub">{current.id} · {current.date}</p>
                <MetaRow items={[
                  ['VERDICT', current.verdict.toUpperCase()],
                  ['LATEST STATUS', current.status],
                  ['PARITY', current.latestVerification.parity ? '100% · BYTE IDENTICAL' : current.parity],
                  ['REPAIR ATTEMPTS', `${current.attempts} of 3`],
                  ['REVIEWER', current.reviewer],
                  ['PYTHON CANDIDATE', current.latestFile],
                ]} />
                <div className="history-actions">
                  <button className="btn btn-red sm full" onClick={() => { openApp('execute'); toast('Open Execute to rerun the selected source and candidate.', 'warn'); }}>OPEN EXECUTE</button>
                  <button className="link-arrow" onClick={() => openApp('logs')}>View audit record <Glyph name="arrow" size={13} /></button>
                </div>
              </div>
              <div className="rail-card">
                <span className="rail-kicker">ACTUAL RUN SUMMARY</span>
                <p className="rail-note">{current.latestVerification.parity
                  ? 'Exact stdout-byte parity was reached for this recorded input. Human approval is still required unless an approval is recorded.'
                  : current.attempts >= 3
                    ? 'Three repair attempts were recorded and parity was not reached. This run remains unresolved; no automatic approval was made.'
                    : current.attempts > 0
                      ? `Parity has not been reached. ${current.attempts} repair attempt(s) were recorded; the run can be investigated further.`
                      : 'The original verification did not reach parity. No repair attempts have been recorded for this run yet.'}</p>
                <div className="rail-mini">
                  <Stat label="REPAIR ATTEMPTS" value={String(current.attempts)} note="recorded" />
                  <Stat label="DIFFERING BYTES" value={String(current.latestVerification.total_differences ?? 0)} />
                  <Stat label="COBOL BYTES" value={String(current.latestVerification.cobol_bytes ?? '—')} />
                </div>
                {current.record.repair_history?.length ? (
                  <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
                    <strong>Repair timeline</strong>
                    {current.record.repair_history.map((attempt) => (
                      <div key={`${attempt.attempt}-${attempt.evidence_id || attempt.timestamp}`} className="rail-note">
                        Attempt {attempt.attempt}/3 · {attempt.status} · {attempt.parity ? 'parity reached' : 'still mismatched'} · {formatDate(attempt.timestamp)}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <div className="rail-card"><span className="rail-kicker">NO RUN SELECTED</span><p className="rail-note">Live run details will appear here after the first verification.</p></div>
          )}
          <div className="rail-card rail-warn">
            <span className="rail-kicker"><Glyph name="lock" size={12} /> EVIDENCE POLICY</span>
            <p className="rail-note">History is sourced from backend execution evidence. A mismatch remains unresolved until exact-byte parity is achieved and a human reviewer makes a decision.</p>
          </div>
        </div>
      </div>

      <Panel title="Run history source" meta="BACKEND EVIDENCE STORE">
        <p className="panel-note">{records.length} evidence record(s) loaded. This view no longer uses the demonstration HISTORY array.</p>
      </Panel>
    </div>
  );
}
