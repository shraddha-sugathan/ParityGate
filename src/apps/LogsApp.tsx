import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getEvidence,
  getUserAudit,
  type BackendAuditEvent,
  type EvidenceRecord,
} from '../services/paritygate';
import { usePg } from '../state/store';
import Glyph from '../components/Glyph';
import { Chip, Eyebrow, MetaRow, Panel, Stat, Terminal } from '../components/ui';

export default function LogsApp() {
  const { state, toast } = usePg();
  const [tab, setTab] = useState<'audit' | 'stream' | 'provenance'>('audit');
  const [filter, setFilter] = useState('ALL');
  const [auditEvents, setAuditEvents] = useState<BackendAuditEvent[]>([]);
  const [evidence, setEvidence] = useState<EvidenceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [events, evRes] = await Promise.all([
        getUserAudit(),
        getEvidence(state.activeProjectId || undefined).catch(() => ({ evidence: [] as EvidenceRecord[] })),
      ]);
      setAuditEvents(events);
      setEvidence(evRes.evidence || []);
      setError('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to load audit trail.');
    } finally {
      setLoading(false);
    }
  }, [state.activeProjectId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const kinds = useMemo(
    () => ['ALL', ...Array.from(new Set(auditEvents.map((event) => event.action)))],
    [auditEvents],
  );
  const filteredEvents =
    filter === 'ALL' ? auditEvents : auditEvents.filter((event) => event.action === filter);
  const latestEvidence = evidence[0];
  const activeProject = state.projects.find((p) => p.id === state.activeProjectId);

  const exportRecord = () => {
    const payload = {
      generatedAt: new Date().toISOString(),
      project: activeProject ? { id: activeProject.id, name: activeProject.name } : null,
      gemini: {
        mode: state.gemini.mode,
        model: state.gemini.model,
        calls: state.gemini.usage.calls,
        totalTokens: state.gemini.usage.totalTokens,
      },
      evidenceCount: evidence.length,
      latestEvidence: latestEvidence || null,
      auditEvents,
      sessionLogs: state.logs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `paritygate-audit-${activeProject?.id?.slice(0, 8) || 'account'}.json`;
    link.click();
    URL.revokeObjectURL(url);
    toast('Real backend audit & evidence bundle exported.');
  };

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>AUDITABILITY · IMMUTABLE POSTGRESQL LEDGER</Eyebrow>
          <h1>Every security and verification event, recorded.</h1>
          <ul className="brief-list">
            <li>Append-only database audit events protected against modification.</li>
            <li>Source, candidate, and input SHA-256 hashes captured per run.</li>
            <li>Credentials, passwords, and verification tokens are never logged.</li>
          </ul>
        </div>
        <div className="surface-head-side">
          <div className="head-actions">
            <button type="button" className="btn btn-outline sm" onClick={() => void refresh()} disabled={loading}>
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
            <button type="button" className="btn btn-red" onClick={exportRecord}>
              <Glyph name="download" size={12} /> EXPORT JSON
            </button>
          </div>
          <MetaRow
            items={[
              ['PROJECT', activeProject?.name || '—'],
              ['AUDIT EVENTS', String(auditEvents.length)],
              ['EVIDENCE', String(evidence.length)],
            ]}
          />
        </div>
      </header>

      {error ? (
        <div className="banner banner-warn" role="alert">
          {error}
        </div>
      ) : null}

      <div className="log-stats">
        <Stat label="AUDIT EVENTS" value={String(auditEvents.length)} note="append-only DB" />
        <Stat label="EVIDENCE RUNS" value={String(evidence.length)} note="active project" />
        <Stat
          label="AI CALLS"
          value={String(state.gemini.usage.calls)}
          note={`${state.gemini.usage.totalTokens.toLocaleString()} tokens`}
        />
        <Stat
          label="LATEST VERDICT"
          value={latestEvidence?.verification?.status || 'NONE'}
          note={latestEvidence ? latestEvidence.source_file : 'no runs yet'}
          tone={latestEvidence?.verification?.parity ? 'ok' : latestEvidence ? 'warn' : undefined}
        />
        <Stat
          label="LATEST REVIEW"
          value={latestEvidence?.review?.decision || 'PENDING'}
          note={latestEvidence?.review?.reviewer || 'awaiting reviewer'}
          tone={latestEvidence?.review?.decision === 'APPROVED' ? 'ok' : 'warn'}
        />
      </div>

      <Panel
        title="Evidence ledger"
        meta={activeProject ? activeProject.name.toUpperCase() : 'ACCOUNT LEDGER'}
        action={
          <div className="seg-control">
            {(['audit', 'stream', 'provenance'] as const).map((value) => (
              <button
                type="button"
                key={value}
                className={tab === value ? 'is-active' : ''}
                onClick={() => setTab(value)}
              >
                {value === 'audit' ? 'Audit' : value === 'stream' ? 'Session Stream' : 'Provenance'}
              </button>
            ))}
          </div>
        }
      >
        {tab === 'audit' ? (
          <>
            <div className="filter-row is-tight">
              <span className="filter-label">ACTION</span>
              <span className="filter-bar">|</span>
              <div className="filter-links">
                {kinds.slice(0, 12).map((kind) => (
                  <button
                    type="button"
                    key={kind}
                    className={filter === kind ? 'is-active' : ''}
                    onClick={() => setFilter(kind)}
                  >
                    {kind}
                  </button>
                ))}
              </div>
              <span className="showing">
                SHOWING <b>[{String(filteredEvents.length).padStart(2, '0')}]</b> EVENTS
              </span>
            </div>
            <div className="table-wrap">
              <div className="audit-table">
                <div className="at-head">
                  <span>TIME</span>
                  <span>ACTION</span>
                  <span>OUTCOME</span>
                  <span>METADATA</span>
                </div>
                {!filteredEvents.length ? (
                  <div className="rail-note" style={{ padding: 18 }}>
                    {loading ? 'Loading audit events…' : 'No audit events match this filter.'}
                  </div>
                ) : (
                  filteredEvents.map((event) => (
                    <div className="at-row" key={event.id}>
                      <span className="mono">{new Date(event.created_at).toLocaleString()}</span>
                      <span>
                        <Chip
                          tone={
                            event.outcome === 'FAILURE' || event.outcome === 'DENIED'
                              ? 'red'
                              : event.outcome === 'SUCCESS'
                                ? 'ok'
                                : 'neutral'
                          }
                        >
                          {event.action}
                        </Chip>
                      </span>
                      <span className="mono at-actor">{event.outcome}</span>
                      <span className="at-detail mono">
                        {event.resource_type ? `${event.resource_type} ` : ''}
                        {event.metadata && Object.keys(event.metadata).length
                          ? JSON.stringify(event.metadata)
                          : '—'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </>
        ) : tab === 'stream' ? (
          <>
            {state.logs.length ? (
              <Terminal lines={state.logs} title="paritygate / session stream" height={420} />
            ) : (
              <p className="panel-note">No session log entries recorded yet.</p>
            )}
          </>
        ) : !latestEvidence ? (
          <p className="panel-note">No verification evidence has been recorded for this project yet.</p>
        ) : (
          <div className="provenance-grid">
            <div className="prov-card">
              <span className="mono-label">LATEST RUN CHECKSUMS</span>
              <div className="hash-row compact">
                <span>COBOL SRC</span>
                <code>{latestEvidence.source_sha256?.slice(0, 16) || '—'}…</code>
              </div>
              <div className="hash-row compact">
                <span>PYTHON CAND</span>
                <code>{latestEvidence.generated_sha256?.slice(0, 16) || '—'}…</code>
              </div>
              <div className="hash-row compact">
                <span>INPUT SHA</span>
                <code>{latestEvidence.input_sha256?.slice(0, 16) || '—'}…</code>
              </div>
              <div className="hash-row compact">
                <span>COBOL OUT</span>
                <code>{latestEvidence.verification?.cobol_sha256?.slice(0, 16) || '—'}…</code>
              </div>
              <div className="hash-row compact">
                <span>PYTHON OUT</span>
                <code>{latestEvidence.verification?.python_sha256?.slice(0, 16) || '—'}…</code>
              </div>
            </div>

            <div className="prov-card">
              <span className="mono-label">HUMAN DECISIONS</span>
              {latestEvidence.review ? (
                <div className="decision-log">
                  <strong>{latestEvidence.review.reviewer}</strong>
                  <span>
                    {latestEvidence.review.decision} · {new Date(latestEvidence.review.reviewed_at).toLocaleString()}
                  </span>
                  <p>{latestEvidence.review.comments || 'No comments recorded.'}</p>
                </div>
              ) : (
                <div className="decision-log is-pending">
                  <strong>No approval recorded</strong>
                  <span>PENDING</span>
                  <p>Open Human Review to approve or reject the latest passing candidate.</p>
                </div>
              )}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
