import { useCallback, useEffect, useState } from 'react';
import { usePg } from '../state/store';
import {
  getAllProjectEvidence,
  getUserAudit,
  listProjectFiles,
  listProjects,
  type BackendAuditEvent,
  type EvidenceRecord,
  type Project,
  type ProjectFile,
} from '../services/paritygate';
import Glyph from '../components/Glyph';
import { Chip, Eyebrow, MetaRow, Panel, Stat } from '../components/ui';

export default function Overview() {
  const { state, openApp } = usePg();
  const [projects, setProjects] = useState<Project[]>([]);
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [evidence, setEvidence] = useState<EvidenceRecord[]>([]);
  const [audit, setAudit] = useState<BackendAuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [projList, fileRes, evList, auditList] = await Promise.all([
        listProjects(),
        listProjectFiles(state.activeProjectId || undefined).catch(() => ({ files: [] as ProjectFile[] })),
        getAllProjectEvidence().catch(() => [] as EvidenceRecord[]),
        getUserAudit().catch(() => [] as BackendAuditEvent[]),
      ]);
      setProjects(projList);
      setFiles(fileRes.files || []);
      setEvidence(evList);
      setAudit(auditList.slice(0, 8));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }, [state.activeProjectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const cobolCount = files.filter((f) => f.kind === 'COBOL').length;
  const pythonCount = files.filter((f) => f.kind === 'PYTHON').length;
  const passedCount = evidence.filter((e) => e.verification?.parity === true).length;
  const failedCount = evidence.filter((e) => e.verification && !e.verification.parity).length;
  const pendingReviewCount = evidence.filter((e) => e.verification?.parity && !e.invalidated_at && !e.review).length;
  const approvedCount = evidence.filter((e) => e.review?.decision === 'APPROVED').length;
  const activeProject = projects.find((p) => p.id === state.activeProjectId) || projects[0];

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>PARITYGATE · MODERNIZATION OVERVIEW</Eyebrow>
          <h1>Understand legacy code. Verify every change.</h1>
          <p className="surface-lede">
            Real-time posture across your private projects, COBOL sources, Python candidates, sandboxed executions, and
            human approval evidence.
          </p>
        </div>
        <div className="surface-head-side">
          <div className="button-row">
            <button type="button" className="btn btn-red" onClick={() => openApp('workspace')}>
              Open Workspace <Glyph name="arrow" size={13} />
            </button>
            <button type="button" className="btn btn-outline sm" onClick={() => void load()} disabled={loading}>
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          <MetaRow
            items={[
              ['ACTIVE PROJECT', activeProject?.name || 'None yet'],
              ['GEMINI', state.gemini.mode === 'live' ? 'Live proxy' : 'Not configured'],
            ]}
          />
        </div>
      </header>

      {error ? (
        <div className="banner banner-warn" role="alert">
          <Glyph name="warn" size={13} /> {error}
          <button type="button" className="btn btn-outline sm" onClick={() => void load()}>
            Retry
          </button>
        </div>
      ) : null}

      <div className="bench-stats is-wide">
        <Stat label="TOTAL PROJECTS" value={loading ? '—' : String(projects.length)} note="private to account" />
        <Stat label="COBOL SOURCES" value={loading ? '—' : String(cobolCount)} note="active project" />
        <Stat label="PYTHON CANDIDATES" value={loading ? '—' : String(pythonCount)} note="versioned artefacts" />
        <Stat label="PARITY PASSES" value={loading ? '—' : String(passedCount)} note="exact byte matches" tone="ok" />
        <Stat label="FAILED / MISMATCH" value={loading ? '—' : String(failedCount)} note="needs repair or fix" tone={failedCount ? 'err' : undefined} />
        <Stat label="PENDING REVIEWS" value={loading ? '—' : String(pendingReviewCount)} note={`${approvedCount} approved`} tone={pendingReviewCount ? 'warn' : 'ok'} />
      </div>

      <div className="grid-2">
        <Panel
          title="Recent executions"
          meta="REAL BACKEND EVIDENCE"
          action={
            <button type="button" className="link-btn" onClick={() => openApp('execute')}>
              Run verification
            </button>
          }
        >
          {loading ? (
            <p className="panel-note">Loading execution evidence…</p>
          ) : !evidence.length ? (
            <div className="live-empty-state">
              <strong>No executions recorded yet.</strong>
              <p>Upload a COBOL module and Python candidate in Workspace, then run Dual Execution to generate verifiable parity evidence.</p>
              <button type="button" className="btn btn-red sm" onClick={() => openApp('workspace')}>
                Go to Workspace
              </button>
            </div>
          ) : (
            <div className="change-list">
              {evidence.slice(0, 5).map((ev) => (
                <button
                  type="button"
                  key={ev.evidence_id}
                  className="change-card"
                  onClick={() => openApp(ev.verification?.parity ? 'review' : 'parity')}
                >
                  <span className="cc-id">{ev.verification?.parity ? 'PASS' : 'DIFF'}</span>
                  <span className="cc-copy">
                    <strong>
                      {ev.source_file} → {ev.generated_file}
                    </strong>
                    <em>{ev.verification?.message || ev.verification?.status}</em>
                    <span className="cc-meta">
                      {new Date(ev.timestamp).toLocaleString()} · {ev.review?.decision || (ev.invalidated_at ? 'STALE' : 'UNREVIEWED')}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </Panel>

        <Panel
          title="Recent activity"
          meta="ACCOUNT AUDIT TRAIL"
          action={
            <button type="button" className="link-btn" onClick={() => openApp('logs')}>
              Evidence vault
            </button>
          }
        >
          {loading ? (
            <p className="panel-note">Loading activity…</p>
          ) : !audit.length ? (
            <p className="panel-note">No account audit events recorded yet.</p>
          ) : (
            <ul className="rail-list roomy">
              {audit.map((ev) => (
                <li key={ev.id}>
                  <Chip tone={ev.outcome === 'SUCCESS' ? 'ok' : ev.outcome === 'FAILURE' || ev.outcome === 'DENIED' ? 'err' : 'neutral'}>
                    {ev.action}
                  </Chip>{' '}
                  <span>{ev.outcome}</span> · <span className="mono">{new Date(ev.created_at).toLocaleString()}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Verification pipeline & honesty boundary" meta="SUPPORTED WORKFLOW">
        <ol className="brief-list">
          <li>Upload COBOL source (`.cbl` / `.cob`), copybooks (`.cpy`), and test datasets (`.dat` / `.txt`) into a private project.</li>
          <li>Translate with Gemini (explicit consent required) or upload an existing Python candidate — candidates remain untrusted until executed.</li>
          <li>Execute COBOL (GnuCOBOL) and Python inside the isolated sandbox on identical inputs and compare exact stdout bytes.</li>
          <li>Use mismatch evidence for up to 3 bounded repair attempts, then require a human reviewer to approve or reject the exact candidate version.</li>
        </ol>
        <p className="panel-note">
          Passing parity proves byte-identical output only for the tested inputs and datasets; it is not a formal proof of universal equivalence.
        </p>
      </Panel>
    </div>
  );
}
