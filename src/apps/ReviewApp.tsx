import { useCallback, useEffect, useState } from 'react';
import { getEvidence, submitReview } from '../services/paritygate';
import { usePg } from '../state/store';
import { useAuth } from '../auth/AuthContext';
import { Chip, Eyebrow, Panel } from '../components/ui';

type Evidence = {
  evidence_id: string;
  timestamp: string;
  source_file: string;
  generated_file: string;
  verification?: { parity?: boolean; status?: string; message?: string; cobol_sha256?: string; python_sha256?: string; cobol_bytes?: number; python_bytes?: number; cobol_records?: number; python_records?: number; total_differences?: number };
  execution?: { cobol?: { success?: boolean }; python?: { success?: boolean } };
  review?: { decision: string; reviewer: string; comments?: string; reviewed_at: string };
};

/** Treat the backend's explicit parity boolean as authoritative. For older evidence
 * records, accept PASS only when the saved execution and byte evidence corroborate it. */
function achievedParity(item: Evidence): boolean {
  const verification = item.verification;
  if (!verification) return false;
  if (verification.parity === true) return true;
  if (verification.parity === false) return false;
  const status = String(verification.status || '').trim().toUpperCase();
  const bothExecuted = item.execution?.cobol?.success === true && item.execution?.python?.success === true;
  const hashesMatch = Boolean(verification.cobol_sha256 && verification.python_sha256 && verification.cobol_sha256 === verification.python_sha256);
  const zeroDiff = verification.total_differences === 0;
  return status === 'PASS' && bothExecuted && (hashesMatch || zeroDiff);
}

export default function ReviewApp() {
  const { state, openApp } = usePg();
  const { user } = useAuth();
  const reviewer = user?.email || '';
  const [items, setItems] = useState<Evidence[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [comments, setComments] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const orderedItems = [...items].sort((a, b) => Date.parse(b.timestamp || '') - Date.parse(a.timestamp || ''));
  const latest = orderedItems[0];
  // Human review follows the latest execution only. An older PASS must not hide a newer mismatch.
  const reviewable = latest && achievedParity(latest) ? [latest] : [];
  const selected = reviewable.find((item) => item.evidence_id === selectedId) || reviewable[0];

  const refresh = useCallback(async () => {
    try {
      const result = await getEvidence(state.activeProjectId || undefined);
      const records = Array.isArray(result.evidence) ? result.evidence as unknown as Evidence[] : [];
      const ordered = [...records].sort((a, b) => Date.parse(b.timestamp || '') - Date.parse(a.timestamp || ''));
      setItems(ordered);
      const latestRecord = ordered[0];
      const latestPassing = latestRecord && achievedParity(latestRecord) ? latestRecord : undefined;
      setSelectedId(latestPassing?.evidence_id || '');
      setError('');
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not load verification evidence.'); }
  }, [state.activeProjectId]);

  useEffect(() => { void refresh(); }, [refresh]);

  const decide = async (decision: 'APPROVED' | 'REJECTED') => {
    if (!selected) return;
    if (!reviewer.trim()) { setError('Enter the reviewer name before recording a decision.'); return; }
    if (decision === 'APPROVED' && !achievedParity(selected)) { setError('A candidate can only be approved after a successful live parity run.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await submitReview(selected.evidence_id, decision, reviewer.trim(), comments.trim());
      setNotice(`Decision recorded: ${decision}.`);
      await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save the review decision.'); }
    finally { setBusy(false); }
  };

  return <div className="surface-pad">
    <header className="surface-head compact">
      <div><Eyebrow red>TEAM IGNITE · HUMAN REVIEW</Eyebrow><h1>Review real verification evidence.</h1><p className="surface-lede">Only runs that achieved exact stdout-byte parity appear here. Mismatches and failed executions belong in Repair, not the approval queue.</p></div>
      <div className="surface-head-side"><Chip tone="neutral">{reviewable.length} ready for review</Chip></div>
    </header>

    {error && <div className="banner banner-warn" role="alert">{error}</div>}
    {notice && <div className="banner" role="status">{notice}</div>}

    {!reviewable.length ? <Panel title="No candidates awaiting approval" meta="LATEST LIVE EXECUTION">
      <p className="panel-note">{!latest ? 'No verification run has been recorded yet. Start a live verification from Execute.' : `The latest run (${latest.source_file} → ${latest.generated_file}) did not establish successful parity${latest.verification?.status ? ` · ${latest.verification.status}` : ''}. Resolve the mismatch or execution error in Repair, then run verification again. Older passing runs do not override the latest result.`}</p>
      <div className="button-row">{latest && <button className="btn btn-outline" onClick={() => openApp('repair')}>Open Repair</button>}<button className="btn btn-red" onClick={() => openApp('execute')}>Open Execute</button><button className="btn btn-outline" onClick={() => void refresh()}>Refresh evidence</button></div>
    </Panel> : <div className="review-grid">
      <Panel title="Recorded runs" meta="NEWEST FIRST">
        <div className="change-list">{reviewable.map((item) => <button key={item.evidence_id} className={`change-card${selected?.evidence_id === item.evidence_id ? ' is-selected' : ''}`} onClick={() => { setSelectedId(item.evidence_id); setComments(item.review?.comments || ''); }}>
          <span className="cc-id">PASS</span><span className="cc-copy"><strong>{item.source_file}</strong><em>{item.generated_file}</em><span className="cc-meta">{new Date(item.timestamp).toLocaleString()} · {item.verification?.status || 'UNKNOWN'} · {item.review?.decision || 'PENDING REVIEW'}</span></span>
        </button>)}</div>
      </Panel>
      {selected && <div className="stack">
        <Panel title="Execution evidence" meta="SELECTED RUN">
          <div className="config-grid"><div><span className="field-label">COBOL SOURCE</span><p>{selected.source_file}</p></div><div><span className="field-label">PYTHON CANDIDATE</span><p>{selected.generated_file}</p></div><div><span className="field-label">VERDICT</span><p>{selected.verification?.status || 'UNKNOWN'}</p></div><div><span className="field-label">BYTE DIFFERENCES</span><p>{selected.verification?.total_differences ?? 'Not recorded'}</p></div><div><span className="field-label">COBOL OUTPUT</span><p>{selected.verification?.cobol_bytes ?? '—'} bytes · {selected.verification?.cobol_records ?? '—'} records</p></div><div><span className="field-label">PYTHON OUTPUT</span><p>{selected.verification?.python_bytes ?? '—'} bytes · {selected.verification?.python_records ?? '—'} records</p></div></div>
          <p className="panel-note">{selected.verification?.message || 'No verification message was saved.'}</p>
          <div className="config-grid"><div><span className="field-label">COBOL SHA-256</span><p className="mono">{selected.verification?.cobol_sha256 || 'Unavailable'}</p></div><div><span className="field-label">PYTHON SHA-256</span><p className="mono">{selected.verification?.python_sha256 || 'Unavailable'}</p></div></div>
        </Panel>
        <Panel title="Human approval" meta="ONLY AFTER SUCCESSFUL PARITY">
          {selected.review && <p className="panel-note">Last decision: {selected.review.decision} by {selected.review.reviewer} on {new Date(selected.review.reviewed_at).toLocaleString()}. {selected.review.comments}</p>}
          <p className="panel-note">Reviewer identity: <strong>{reviewer}</strong> · role {user?.role || '—'} (taken from your signed-in account; it cannot be typed in)</p>
          <label className="field-label" htmlFor="review-comments">COMMENTS</label><textarea id="review-comments" className="text-input" value={comments} onChange={(e) => setComments(e.target.value)} placeholder="Add review notes or limitations" rows={3} />
          <div className="button-row"><button className="btn btn-red" disabled={busy || !achievedParity(selected)} onClick={() => void decide('APPROVED')}>Approve candidate</button><button className="btn btn-outline" disabled={busy} onClick={() => void decide('REJECTED')}>Reject candidate</button><button className="btn btn-outline" disabled={busy} onClick={() => void refresh()}>Refresh</button></div>
          {!achievedParity(selected) && <p className="panel-note">Approval is unavailable because this run did not achieve parity. Resolve the mismatch and run verification again.</p>}
        </Panel>
      </div>}
    </div>}
  </div>;
}
