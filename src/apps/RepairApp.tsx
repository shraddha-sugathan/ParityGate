import { DEFECT, REPAIR_ATTEMPTS, REPAIR_DIFF } from '../data/demo';
import { usePg } from '../state/store';
import Glyph from '../components/Glyph';
import { Chip, DemoTag, Eyebrow, MetaRow, Panel, SectionHead, Stat, Terminal } from '../components/ui';

export default function RepairApp() {
  const { state, runDemo, requestGeminiRepair, openApp } = usePg();
  const attempt = REPAIR_ATTEMPTS[0];
  const used = state.attempts;
  const live = state.gemini.mode === 'live';

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>REPAIR LOOP · MAXIMUM THREE ATTEMPTS</Eyebrow>
          <h1>Evidence goes back in. A revision comes out.</h1>
          <p className="surface-lede">
            Verification failures are not hidden and not retried forever. The mismatch, the record and the
            byte offsets are submitted to Gemini, a revised candidate is generated, and the complete suite is
            executed again.
          </p>
        </div>
        <div className="surface-head-side">
          <MetaRow
            items={[
              ['MODEL', state.settings.model],
              ['CEILING', `${state.settings.maxRepairs} attempts`],
              ['USED', `${used} of ${state.settings.maxRepairs}`],
              ['STATUS', used ? 'PARITY ACHIEVED' : 'AWAITING RUN'],
            ]}
          />
          <div className="head-actions">
            <button className="btn btn-red" onClick={runDemo} disabled={state.running}>
              <Glyph name="play" size={12} /> RUN REPAIR LOOP
            </button>
          </div>
        </div>
      </header>

      <div className="attempt-budget">
        {[1, 2, 3].map((n) => (
          <div key={n} className={`budget-slot${n <= used ? ' is-used' : ''}`}>
            <span>ATTEMPT {String(n).padStart(2, '0')}</span>
            <strong>{n <= used ? (n === 1 ? 'VERIFIED' : 'AVAILABLE') : 'UNUSED'}</strong>
            <em>{n <= used ? 'evidence recorded' : 'within ceiling'}</em>
          </div>
        ))}
        <div className="budget-note">
          <Glyph name="lock" size={13} />
          <p>
            Bounded by design: the loop stops at parity or at three attempts. It never starts an unbounded
            retry cycle and never self-approves.
          </p>
        </div>
      </div>

      {used === 0 ? (
        <div className="banner banner-neutral">
          <Glyph name="warn" size={15} />
          <div>
            <strong>No repair attempted in this session yet.</strong>
            <span>
              The attempt below is the recorded demonstration history. Run the pipeline (or submit the
              mismatch to Gemini with a configured key) to create a session attempt.
            </span>
          </div>
          <button className="btn btn-outline sm" onClick={runDemo}>
            RUN PIPELINE
          </button>
        </div>
      ) : null}

      <div className="repair-grid">
        <Panel
          title="Attempt 01"
          meta="EVIDENCE-DRIVEN · FULL SUITE RE-RUN"
          action={<Chip tone="ok">{attempt.status.toUpperCase()}</Chip>}
          className="attempt-panel"
        >
          <div className="attempt-meta">
            <span>
              <em>MODEL</em> {attempt.model}
            </span>
            <span>
              <em>AT</em> {attempt.at}
            </span>
            <span>
              <em>DURATION</em> {attempt.duration}
            </span>
            <span>
              <em>TOKENS</em> {attempt.tokens.toLocaleString()}
            </span>
            <span>
              <em>COST</em> {attempt.cost}
            </span>
          </div>

          <div className="attempt-section">
            <span className="mono-label">MISMATCH SUBMITTED</span>
            <pre className="evidence-box">
{`record    : ${DEFECT.record} (${DEFECT.employee})
field     : ${DEFECT.field}  ·  report bytes ${DEFECT.byteOffset}-${DEFECT.byteOffset + DEFECT.byteLength - 1}
expected  : "${DEFECT.cobol}"   (COBOL, ROUNDED)
actual    : "${DEFECT.python}"   (Python v1, float round)
net       : ${DEFECT.netCobol} vs ${DEFECT.netPython}
input     : EMP-HOURS 10.70 × EMP-RATE 5.00 = WS-GROSS 53.50
suite     : 8 records, 640 bytes, exit 0`}
            </pre>
          </div>

          <div className="attempt-section">
            <span className="mono-label">HYPOTHESIS RETURNED</span>
            <p className="attempt-hypothesis">{attempt.hypothesis}</p>
            <span className="mono-label">CHANGE APPLIED</span>
            <p className="attempt-hypothesis">{attempt.change}</p>
          </div>

          <div className="attempt-section">
            <span className="mono-label">RESULT</span>
            <div className="attempt-result">
              <Glyph name="check" size={16} />
              <div>
                <strong>{attempt.result}</strong>
                <span>Verification re-ran the entire suite, not only the failing record.</span>
              </div>
              <button className="link-arrow" onClick={() => openApp('parity')}>
                Inspect <Glyph name="arrow" size={13} />
              </button>
            </div>
          </div>
        </Panel>

        <div className="stack">
          <div className="rail-card">
            <span className="rail-kicker">WHAT CHANGED · v1 → v2</span>
            <div className="mini-diff">
              {REPAIR_DIFF.map((row, index) => (
                <div className={`mini-diff-row is-${row.kind}`} key={index}>
                  <span>{row.kind === 'added' ? '+' : row.kind === 'removed' ? '−' : ' '}</span>
                  <code>{row.text}</code>
                </div>
              ))}
            </div>
            <button className="link-arrow" onClick={() => openApp('python')}>
              Full candidate diff <Glyph name="arrow" size={13} />
            </button>
          </div>

          <div className="rail-card">
            <span className="rail-kicker">ATTEMPT ECONOMICS</span>
            <div className="rail-mini">
              <Stat label="TOKENS" value={attempt.tokens.toLocaleString()} />
              <Stat label="COST" value={attempt.cost} />
              <Stat label="TIME" value={attempt.duration} />
            </div>
            <p className="rail-note">
              Illustrative accounting for the recorded attempt. Live calls report token usage from the Gemini
              response, not an estimate.
            </p>
          </div>

          <div className="rail-card rail-warn">
            <span className="rail-kicker">
              <Glyph name="warn" size={12} /> GUARDRAILS
            </span>
            <ul className="rail-list">
              <li>Failure evidence is mandatory before a repair request.</li>
              <li>The full suite reruns after every attempt.</li>
              <li>No repair is accepted without executable parity.</li>
              <li>Approval remains a separate human act.</li>
            </ul>
            <button
              className="btn btn-outline sm full"
              onClick={() => void requestGeminiRepair()}
              disabled={state.gemini.busy}
            >
              {state.gemini.busy ? 'CALLING GEMINI…' : 'SUBMIT EVIDENCE TO GEMINI'}
            </button>
            <p className="rail-note">
              {live
                ? 'Live mode: the server will proxy this request with the configured key.'
                : 'Demonstration mode: the server has no key, so this is refused rather than faked.'}
            </p>
            <DemoTag>Repair history is recorded sample data</DemoTag>
          </div>
        </div>
      </div>

      <div className="grid-2">
        <Panel title="Verification re-run" meta="AFTER REPAIR 01" action={<Chip tone="ok">EXIT 0</Chip>}>
          <Terminal
            title="runner / post-repair"
            lines={[
              { text: 'candidate v2 loaded · decimal context prec=28 rounding=ROUND_HALF_UP', tone: 'dim' },
              { text: 'execute cobol   · 8 records · 640 bytes · 0.018 s', tone: 'ok' },
              { text: 'execute python  · 8 records · 640 bytes · 0.058 s', tone: 'ok' },
              { text: 'compare bytes   · sha256 9f2c41d8… = 9f2c41d8…', tone: 'ok' },
              { text: 'PARITY ACHIEVED · 0 mismatches · awaiting human review', tone: 'ok' },
            ]}
            height={190}
          />
        </Panel>
        <Panel title="Loop accounting" meta="THIS RUN">
          <div className="rail-mini">
            <Stat label="ATTEMPTS" value={`${used || 1} / ${state.settings.maxRepairs}`} note="ceiling respected" />
            <Stat label="SUITE RUNS" value={`${(used || 1) + 1}`} note="full re-execution" />
            <Stat label="STOPPED BECAUSE" value="PARITY" note="not a timeout" />
          </div>
          <p className="panel-note">
            If parity had failed on the third attempt, the gate would resolve to{' '}
            <code>Requires Human Review</code> with the unresolved mismatch preserved — never to a fabricated
            success.
          </p>
        </Panel>
      </div>
    </div>
  );
}
