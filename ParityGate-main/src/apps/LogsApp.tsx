import { useMemo, useState } from 'react';
import { COBOL_EXECUTION, COSTINGS, MODULE, PYTHON_EXECUTION_V2 } from '../data/demo';
import { usePg } from '../state/store';
import Glyph from '../components/Glyph';
import { Chip, DemoTag, Eyebrow, MetaRow, Panel, Stat, Terminal } from '../components/ui';

export default function LogsApp() {
  const { state, toast } = usePg();
  const [tab, setTab] = useState<'audit' | 'stream' | 'provenance'>('audit');
  const [filter, setFilter] = useState('ALL');

  const kinds = useMemo(() => ['ALL', ...Array.from(new Set(state.audit.map((event) => event.kind)))], [state.audit]);
  const events = filter === 'ALL' ? state.audit : state.audit.filter((event) => event.kind === filter);

  const exportRecord = () => {
    const payload = {
      generatedAt: new Date().toISOString(),
      module: MODULE.name,
      run: 'RUN-2481',
      note: 'Demonstration record. Execution replay; not a live compiler run.',
      configuration: {
        model: state.settings.model,
        temperature: state.settings.temperature,
        maxRepairs: state.settings.maxRepairs,
        strictBytes: state.settings.strictBytes,
      },
      geminiMode: state.gemini.mode,
      parity: {
        achieved: state.parityAchieved,
        verdict: state.verdict,
        records: 8,
        bytes: 640,
        checksum: COBOL_EXECUTION.checksum,
        candidateChecksum: PYTHON_EXECUTION_V2.checksum,
        mismatches: state.pythonVersion === 1 ? 2 : 0,
      },
      approval: state.approvedBy ? { reviewer: state.approvedBy, at: state.approvedAt } : null,
      usage: COSTINGS,
      audit: state.audit,
      stream: state.logs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'paritygate-RUN-2481-audit.json';
    link.click();
    URL.revokeObjectURL(url);
    toast('Audit record exported with its stated limitations attached.');
  };

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>AUDITABILITY · IMMUTABLE RECORD</Eyebrow>
          <h1>Every operation leaves a trace.</h1>
          <ul className="brief-list">
            <li>Sources, prompts and model configuration retained.</li>
            <li>Outputs, checksums and repair attempts pinned.</li>
            <li>Failures and rejections kept, not hidden.</li>
          </ul>
        </div>
        <div className="surface-head-side">
          <div className="head-actions">
            <button className="btn btn-red" onClick={exportRecord}>
              <Glyph name="download" size={12} /> EXPORT JSON
            </button>
          </div>
          <MetaRow
            items={[
              ['RUN', '2481'],
              ['EVENTS', String(state.audit.length)],
              ['RETENTION', 'until approval + 90d'],
              ['ENCRYPTION', 'at rest (server)'],
            ]}
          />
        </div>
      </header>

      <div className="log-stats">
        <Stat label="EVENTS RECORDED" value={String(state.audit.length)} note="this run" />
        <Stat label="TOKENS" value={COSTINGS.runTokens.toLocaleString()} note="prompt + completion" tone="warn" />
        <Stat label="EST. COST" value={COSTINGS.runCost} note="illustrative" />
        <Stat label="DURATION" value={COSTINGS.duration} note="wall clock" />
        <Stat label="APPROVAL" value={state.approvedBy ? 'RECORDED' : 'PENDING'} note={state.approvedBy ?? 'awaiting reviewer'} tone={state.approvedBy ? 'ok' : 'warn'} />
      </div>

      <Panel
        title="Evidence ledger"
        meta="RUN 2481 · PAYROLL-CALC"
        action={
          <div className="seg-control">
            {(['audit', 'stream', 'provenance'] as const).map((value) => (
              <button key={value} className={tab === value ? 'is-active' : ''} onClick={() => setTab(value)}>
                {value === 'audit' ? 'Audit' : value === 'stream' ? 'Stream' : 'Provenance'}
              </button>
            ))}
          </div>
        }
      >
        {tab === 'audit' ? (
          <>
            <div className="filter-row is-tight">
              <span className="filter-label">KIND</span>
              <span className="filter-bar">|</span>
              <div className="filter-links">
                {kinds.map((kind) => (
                  <button key={kind} className={filter === kind ? 'is-active' : ''} onClick={() => setFilter(kind)}>
                    {kind}
                  </button>
                ))}
              </div>
              <span className="showing">
                SHOWING <b>[{String(events.length).padStart(2, '0')}]</b> EVENTS
              </span>
            </div>
            <div className="audit-table">
              <div className="at-head">
                <span>TIME</span>
                <span>KIND</span>
                <span>ACTOR</span>
                <span>DETAIL</span>
              </div>
              {events.map((event, index) => (
                <div className="at-row" key={`${event.at}-${event.kind}-${index}`}>
                  <span className="mono">{event.at}</span>
                  <span>
                    <Chip tone={event.kind === 'VERIFY' ? 'warn' : event.kind === 'REPAIR' ? 'red' : 'neutral'}>
                      {event.kind}
                    </Chip>
                  </span>
                  <span className="mono at-actor">{event.actor}</span>
                  <span className="at-detail">{event.detail}</span>
                </div>
              ))}
              {state.approvedBy ? (
                <div className="at-row is-approval">
                  <span className="mono">{state.approvedAt}</span>
                  <span>
                    <Chip tone="ok">APPROVE</Chip>
                  </span>
                  <span className="mono at-actor">{state.approvedBy}</span>
                  <span className="at-detail">candidate v2 approved · parity 8/8 · decision recorded</span>
                </div>
              ) : null}
            </div>
          </>
        ) : tab === 'stream' ? (
          <>
            <Terminal lines={state.logs} title="paritygate / full stream" height={420} />
            <div className="panel-actions">
              <span className="panel-note">
                {state.logs.length} lines retained in this session. Streaming output is replayed by the
                demonstration runner.
              </span>
            </div>
          </>
        ) : (
          <div className="provenance-grid">
            <div className="prov-card">
              <span className="mono-label">PROMPT · TRANSLATION</span>
              <pre className="prompt-box">
{`SYSTEM: Translate COBOL to typed Python 3.11.
Preserve fixed-width layout, PIC semantics and
decimal behaviour. Annotate each statement with
the originating COBOL line. Return source only.

USER: module PAYROLL-CALC · copybook PAYROLL.cpy
target Python 3.11 (typed) · temperature 0.20`}
              </pre>
              <MetaRow
                items={[
                  ['MODEL', state.settings.model],
                  ['PROMPT TOKENS', COSTINGS.promptTokens.toLocaleString()],
                  ['COMPLETION', COSTINGS.completionTokens.toLocaleString()],
                ]}
              />
            </div>
            <div className="prov-card">
              <span className="mono-label">ARTEFACT CHECKSUMS</span>
              <div className="hash-row compact">
                <span>COBOL SRC</span>
                <code>6b91a4d2…</code>
              </div>
              <div className="hash-row compact">
                <span>COPYBOOK</span>
                <code>d3f0c7aa…</code>
              </div>
              <div className="hash-row compact">
                <span>INPUT DATA</span>
                <code>0a72bb19…</code>
              </div>
              <div className="hash-row compact">
                <span>COBOL OUT</span>
                <code>9f2c41d8…</code>
              </div>
              <div className="hash-row compact">
                <span>PYTHON OUT</span>
                <code>{PYTHON_EXECUTION_V2.checksum.slice(0, 10)}…</code>
              </div>
              <DemoTag>Recorded demonstration artefacts</DemoTag>
            </div>
            <div className="prov-card">
              <span className="mono-label">MODE AND LIMITS</span>
              <ul className="rail-list">
                <li>Gemini calls are proxied server-side; the key never enters this bundle.</li>
                <li>Bounded retries: 3 attempts, exponential backoff, Retry-After honoured.</li>
                <li>Repairs capped at {state.settings.maxRepairs} attempts.</li>
                <li>Demonstration output is replayed, not freshly compiled.</li>
                <li>No equivalence claim beyond the executed dataset.</li>
              </ul>
            </div>
            <div className="prov-card">
              <span className="mono-label">HUMAN DECISIONS</span>
              {state.approvedBy ? (
                <div className="decision-log">
                  <strong>{state.approvedBy}</strong>
                  <span>APPROVED · {state.approvedAt}</span>
                  <p>Candidate v2 approved after reviewing 4 changes and byte-level evidence.</p>
                </div>
              ) : (
                <div className="decision-log is-pending">
                  <strong>No approval recorded</strong>
                  <span>PENDING</span>
                  <p>The machine cannot approve its own output. Open the review workspace to decide.</p>
                </div>
              )}
              <div className="hash-row compact">
                <span>GATE</span>
                <code>{state.parityAchieved ? 'PARITY ACHIEVED' : state.verdict.toUpperCase()}</code>
              </div>
            </div>
          </div>
        )}
      </Panel>

      <div className="grid-2">
        <Panel title="Record contents" meta="WHAT IS RETAINED">
          <ul className="check-list">
            <li>
              <Glyph name="check" size={13} /> Original COBOL, copybook and input dataset with checksums
            </li>
            <li>
              <Glyph name="check" size={13} /> Generated candidates v1 and v2, plus the repair diff
            </li>
            <li>
              <Glyph name="check" size={13} /> Model name, temperature, prompts and attempt metadata
            </li>
            <li>
              <Glyph name="check" size={13} /> Raw stdout, return codes, compile warnings and checksums
            </li>
            <li>
              <Glyph name="check" size={13} /> Token usage, estimated cost and wall-clock duration
            </li>
            <li>
              <Glyph name="check" size={13} /> Reviewer identity, decision and rejection notes
            </li>
          </ul>
        </Panel>
        <Panel title="Retention and access" meta="GOVERNANCE">
          <p className="panel-note">
            Keys live only in the server process and are redacted from responses. Prompts are evidence, so they
            are retained.
          </p>
          <MetaRow
            items={[
              ['RETENTION', 'approval + 90 days'],
              ['EXPORT', 'JSON · this run'],
              ['ACCESS', 'runner operators, reviewers'],
              ['REDACTION', 'keys, tokens, session secrets'],
            ]}
          />
        </Panel>
      </div>
    </div>
  );
}
