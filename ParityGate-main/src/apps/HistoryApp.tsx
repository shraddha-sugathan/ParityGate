import { useState } from 'react';
import { HISTORY } from '../data/demo';
import { usePg } from '../state/store';
import Glyph from '../components/Glyph';
import { Chip, DemoTag, Eyebrow, MetaRow, Panel, Stat } from '../components/ui';

const TONE: Record<string, 'ok' | 'warn' | 'err' | 'neutral'> = {
  achieved: 'ok',
  review: 'warn',
  mismatch: 'err',
  failed: 'err',
};

export default function HistoryApp() {
  const { openApp, toast } = usePg();
  const [filter, setFilter] = useState<'ALL' | 'achieved' | 'review' | 'mismatch' | 'failed'>('ALL');
  const [selected, setSelected] = useState(HISTORY[0].id);

  const rows = filter === 'ALL' ? HISTORY : HISTORY.filter((row) => row.verdict === filter);
  const current = HISTORY.find((row) => row.id === selected) ?? HISTORY[0];

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>ARCHIVE · MODULE HISTORY</Eyebrow>
          <h1>Six runs. Every verdict kept.</h1>
          <p className="surface-lede">
            Modernization runs are retained with their parity outcome, repair count, cost and reviewer. A run
            that failed stays failed in the record — history is not rewritten when a later attempt succeeds.
          </p>
        </div>
        <div className="surface-head-side">
          <MetaRow
            items={[
              ['TOTAL RUNS', String(HISTORY.length)],
              ['APPROVED', '2'],
              ['AWAITING REVIEW', '2'],
              ['LAST RUN', '08 Dec 2026'],
            ]}
          />
          <DemoTag>Recorded demonstration runs</DemoTag>
        </div>
      </header>

      <div className="history-stats">
        <Stat label="MODULES VERIFIED" value="4" note="byte-identical" tone="ok" />
        <Stat label="PENDING APPROVAL" value="2" note="parity reached" tone="warn" />
        <Stat label="FAILED / ESCALATED" value="2" note="retained" tone="err" />
        <Stat label="AVG REPAIRS" value="1.4" note="per module" />
        <Stat label="AVG COST" value="$0.011" note="per run" />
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
        <span className="showing">
          SHOWING <b>[{String(rows.length).padStart(2, '0')}]</b> OF <b>[{String(HISTORY.length).padStart(2, '0')}]</b>
        </span>
      </div>

      <div className="history-grid">
        <div className="panel">
          <div className="history-table">
            <div className="ht-head">
              <span>RUN</span>
              <span>MODULE</span>
              <span>DATE</span>
              <span>PARITY</span>
              <span>REPAIRS</span>
              <span>COST</span>
              <span>VERDICT</span>
              <span />
            </div>
            {rows.map((run) => (
              <button
                key={run.id}
                className={`ht-row${selected === run.id ? ' is-selected' : ''}`}
                onClick={() => setSelected(run.id)}
              >
                <span className="mono">{run.id}</span>
                <span className="mono">{run.module}</span>
                <span className="mono">{run.date}</span>
                <span className="mono">{run.parity}</span>
                <span className="mono">{run.attempts}</span>
                <span className="mono">{run.cost}</span>
                <span>
                  <Chip tone={TONE[run.verdict]}>{run.verdict}</Chip>
                </span>
                <span className="ht-open">
                  <Glyph name="arrow" size={13} />
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="stack">
          <div className="rail-card">
            <span className="rail-kicker">SELECTED RUN</span>
            <h3 className="rail-title">{current.module}</h3>
            <p className="rail-sub">
              {current.id} · {current.date}
            </p>
            <MetaRow
              items={[
                ['VERDICT', current.verdict.toUpperCase()],
                ['PARITY', current.parity],
                ['REPAIR ATTEMPTS', String(current.attempts)],
                ['REVIEWER', current.reviewer],
                ['COST', current.cost],
                ['TARGET', 'Python 3.11 typed'],
              ]}
            />
            <div className="history-actions">
              <button
                className="btn btn-red sm full"
                onClick={() => {
                  openApp('workspace');
                  toast(`${current.id} loaded as a demonstration reference. Session state is unchanged.`, 'warn');
                }}
              >
                LOAD INTO WORKSPACE
              </button>
              <button className="link-arrow" onClick={() => openApp('logs')}>
                View audit record <Glyph name="arrow" size={13} />
              </button>
            </div>
          </div>

          <div className="rail-card">
            <span className="rail-kicker">RUN SUMMARY</span>
            {current.verdict === 'failed' ? (
              <p className="rail-note">
                Compilation failed on an unsupported COPY REPLACING directive. No candidate was executed, and
                no parity claim was made.
              </p>
            ) : current.verdict === 'mismatch' ? (
              <p className="rail-note">
                Three repair attempts did not reach byte parity. The unresolved field mismatch is preserved
                and escalated rather than auto-approved.
              </p>
            ) : current.verdict === 'review' ? (
              <p className="rail-note">
                Byte parity was reached, but the run is waiting on a named human reviewer. Nothing is deployed.
              </p>
            ) : (
              <p className="rail-note">
                Byte-identical output, approved by {current.reviewer} with the full evidence record attached.
              </p>
            )}
            <div className="rail-mini">
              <Stat label="RECORDS" value={current.parity === '—' ? '0' : '8'} />
              <Stat label="BYTES" value={current.parity === '—' ? '0' : '640'} />
              <Stat label="MODEL" value="2.5" note="gemini flash" />
            </div>
          </div>

          <div className="rail-card rail-warn">
            <span className="rail-kicker">
              <Glyph name="lock" size={12} /> NOTE
            </span>
            <p className="rail-note">
              Historical approvals apply to the checksums recorded at that time. Re-running a module creates a
              new run and requires a new decision.
            </p>
          </div>
        </div>
      </div>

      <Panel title="Modules in the estate" meta="SYNTHETIC CATALOGUE">
        <div className="estate-grid">
          {[
            ['PAYROLL-CALC', 'Batch payroll', 'In verification'],
            ['INTEREST-ACCRUAL', 'Daily interest', 'Approved'],
            ['PREMIUM-RENEWAL', 'Insurance renewal', 'Review required'],
            ['CLAIM-SETTLEMENT', 'Claims batch', 'Escalated'],
            ['STATEMENT-GEN', 'Customer statements', 'Approved'],
            ['LOAN-AMORT', 'Amortization schedule', 'Compile failed'],
          ].map(([name, desc, status]) => (
            <div className="estate-card" key={name}>
              <span className="mono">{name}</span>
              <p>{desc}</p>
              <em>{status}</em>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}
