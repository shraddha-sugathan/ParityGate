import { useCallback, useEffect, useState } from 'react';
import { getEvidence } from '../services/paritygate';
import { usePg } from '../state/store';
import { Chip, Eyebrow, Panel } from '../components/ui';

type Evidence = {
  evidence_id: string;
  timestamp: string;
  source_file: string;
  generated_file: string;
  verification?: { parity?: boolean; status?: string; message?: string; likely_cause?: string; total_differences?: number };
};

export default function RepairApp() {
  const { state, openApp } = usePg();
  const [records, setRecords] = useState<Evidence[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getEvidence(state.activeProjectId || undefined);
      setRecords(result.evidence as unknown as Evidence[]);
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to load repair evidence.'); }
    finally { setLoading(false); }
  }, [state.activeProjectId]);
  useEffect(() => { void refresh(); }, [refresh]);
  const latest = records[0];
  const needsRepair = Boolean(latest && !latest.verification?.parity);

  return <div className="surface-pad repair-surface">
    <header className="surface-head compact"><div><Eyebrow red>TEAM IGNITE · MISMATCH RESOLUTION</Eyebrow><h1>{needsRepair ? 'Investigate the latest mismatch.' : 'Repair only when verification finds a problem.'}</h1><p className="surface-lede">This screen is for failed or mismatching executions. A passing run does not need repair and is routed separately to the human approval queue.</p></div><div className="surface-head-side"><Chip tone="neutral">Maximum 3 attempts per run</Chip></div></header>
    {error && <div className="banner banner-warn">{error}</div>}
    {loading ? <Panel title="Loading execution evidence" meta="LIVE BACKEND"><p className="panel-note">Checking the latest recorded run…</p></Panel> : !latest ? <Panel title="No repair needed yet" meta="NO EXECUTION RECORDED"><p className="panel-note">There is no execution evidence to repair. Upload a COBOL module, translate it and run verification first.</p><button className="btn btn-red" onClick={() => openApp('execute')}>Open Execute</button></Panel> : !needsRepair ? <Panel title="No repair required" meta="LATEST RUN PASSED"><div className="repair-pass-state"><Chip tone="ok">PARITY PASS</Chip><strong>The latest recorded COBOL and Python outputs match.</strong><p>{latest.source_file} → {latest.generated_file}</p><p className="panel-note">No mismatch was detected, so the repair workflow is not applicable. This run can move to the separate human approval step.</p><button className="btn btn-red" onClick={() => openApp('review')}>Open human review</button></div></Panel> : <div className="stack">
      <Panel title="Latest mismatch evidence" meta="BACKEND RECORD">
        <div className="config-grid"><div><span className="field-label">COBOL SOURCE</span><p>{latest.source_file}</p></div><div><span className="field-label">PYTHON CANDIDATE</span><p>{latest.generated_file}</p></div><div><span className="field-label">VERDICT</span><p>{latest.verification?.status || 'MISMATCH / FAILED'}</p></div><div><span className="field-label">BYTE DIFFERENCES</span><p>{latest.verification?.total_differences ?? 'Not recorded'}</p></div></div>
        <p className="panel-note">{latest.verification?.message || 'No verification details were recorded.'}</p>
        {latest.verification?.likely_cause && <p className="panel-note">Likely cause: {latest.verification.likely_cause}</p>}
      </Panel>
      <Panel title="Repair workflow" meta="BOUNDED CORRECTION">
        <ul className="brief-list"><li>Use the recorded mismatch evidence to guide the Python correction.</li><li>Keep the original COBOL source unchanged as the reference.</li><li>Re-run both programs with the same input after each candidate change.</li><li>Stop when parity passes or after three repair attempts.</li></ul>
        <p className="panel-note">Repair is only appropriate for this failed or mismatching run. A new passing execution will move to Review; it will not remain in this repair queue.</p>
        <div className="button-row"><button className="btn btn-red" onClick={() => openApp('execute')}>Open Execute to repair and re-run</button><button className="btn btn-outline" onClick={() => void refresh()}>Refresh evidence</button></div>
      </Panel>
    </div>}
  </div>;
}
