import { useMemo, useState } from 'react';
import { DEFECT, MODULE, REVIEW_ITEMS, cobolLine } from '../data/demo';
import { gateStatus, pythonForVersion, usePg } from '../state/store';
import CodeBlock from '../components/CodeBlock';
import Glyph from '../components/Glyph';
import { Chip, DemoTag, Eyebrow, MetaRow, Panel, Stat } from '../components/ui';

const RISK_LABEL = { high: 'HIGH RISK', medium: 'REVIEW', low: 'LOW RISK' } as const;

export default function ReviewApp() {
  const {
    state,
    setDecision,
    acceptAll,
    approve,
    reject,
    updateSettings,
    openApp,
    setRejectionNote,
    toast,
    exportCertificate,
  } = usePg();
  const gate = gateStatus(state);
  const [selected, setSelected] = useState('C-01');
  const [confirmReject, setConfirmReject] = useState(false);
  const [attested, setAttested] = useState(false);
  const [role, setRole] = useState(state.settings.reviewerRole);

  const decisions = Object.values(state.decisions);
  const accepted = decisions.filter((d) => d === 'accepted').length;
  const rejected = decisions.filter((d) => d === 'rejected').length;
  const pending = decisions.filter((d) => d === 'pending').length;

  const python = pythonForVersion(state);
  const pyLines = python.split('\n');
  const pyStart = Math.max(1, pyLines.findIndex((line) => line.includes('def calculate')) + 1);
  const pyExcerpt = pyLines.slice(pyStart - 1, pyStart + 12).join('\n');
  const pyMarks = [pyStart + 5, pyStart + 6, pyStart + 7];

  const cobolLines = state.source.split('\n');
  const cobolStart = cobolLine('2000-CALCULATE.');
  const cobolExcerpt = cobolLines.slice(cobolStart - 1, cobolStart + 10).join('\n');
  const cobolMarks = [cobolLine('COMPUTE WS-GROSS'), cobolLine('COMPUTE WS-TAX'), cobolLine('COMPUTE WS-NET')];

  const current = REVIEW_ITEMS.find((item) => item.id === selected) ?? REVIEW_ITEMS[0];
  const canApprove = state.parityAchieved && pending === 0 && rejected === 0;

  const requirementList = useMemo(
    () => [
      { label: 'Executable parity achieved', ok: state.parityAchieved, detail: '8/8 records · checksum match' },
      { label: 'All changes reviewed', ok: pending === 0, detail: `${accepted} accepted · ${pending} pending` },
      { label: 'No rejected changes', ok: rejected === 0, detail: rejected ? `${rejected} rejected` : 'none' },
      { label: 'Named reviewer recorded', ok: Boolean(state.settings.reviewer.trim()), detail: state.settings.reviewer || 'not set' },
    ],
    [state.parityAchieved, pending, accepted, rejected, state.settings.reviewer],
  );

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>HUMAN REVIEW · EXPLICIT DECISION</Eyebrow>
          <h1>Nothing ships until a person says so.</h1>
          <ul className="brief-list">
            <li>Inspect COBOL, candidate and byte evidence.</li>
            <li>Accept or reject each of the four changes.</li>
            <li>Approval needs a named reviewer, always.</li>
          </ul>
        </div>
        <div className="surface-head-side">
          <span className={`big-gate gate-${gate.tone}`}>
            <i />
            <span>PARITY GATE</span>
            <strong>{gate.label}</strong>
          </span>
          <MetaRow
            items={[
              ['MODULE', MODULE.name],
              ['CANDIDATE', `v${state.pythonVersion}`],
              ['REVIEWER', state.settings.reviewer || 'unassigned'],
              ['DECISION', state.approvedBy ? 'APPROVED' : rejected ? 'REJECTED' : 'PENDING'],
            ]}
          />
        </div>
      </header>

      {state.approvedBy ? (
        <div className="approval-stamp">
          <div className="as-seal">
            <Glyph name="check" size={20} />
          </div>
          <div>
            <span>APPROVED FOR DEPLOYMENT REVIEW</span>
            <strong>{state.approvedBy}</strong>
            <em>
              {state.approvedAt} · candidate v2 · 8/8 records · sha256 9f2c41d8… · decision logged
            </em>
          </div>
          <button className="link-arrow" onClick={() => openApp('logs')}>
            Audit entry <Glyph name="arrow" size={13} />
          </button>
        </div>
      ) : rejected ? (
        <div className="banner banner-warn">
          <Glyph name="warn" size={15} />
          <div>
            <strong>Candidate rejected — held for revision.</strong>
            <span>{state.rejectionNote || 'No rejection note was supplied.'} The module is not deployable.</span>
          </div>
          <button className="link-btn" onClick={() => openApp('repair')}>
            Re-open repair
          </button>
        </div>
      ) : null}

      <div className="review-summary">
        <Stat label="CHANGES ACCEPTED" value={`${accepted} / 4`} note="reviewed items" tone={accepted === 4 ? 'ok' : undefined} />
        <Stat label="REJECTED" value={String(rejected)} note="blocks approval" tone={rejected ? 'err' : undefined} />
        <Stat label="PENDING" value={String(pending)} note="needs a decision" tone={pending ? 'warn' : 'ok'} />
        <Stat label="EVIDENCE" value={state.parityAchieved ? '8 / 8' : '0 / 8'} note="records at parity" tone={state.parityAchieved ? 'ok' : 'warn'} />
        <Stat label="RISK ITEMS" value="2" note="security-sensitive" tone="warn" />
      </div>

      <div className="roi-strip">
        <div>
          <span>ENGINEER-DAYS SAVED</span>
          <strong>~2.5</strong>
          <em>vs manual rewrite</em>
        </div>
        <div>
          <span>AI COST THIS RUN</span>
          <strong>$0.014</strong>
          <em>9,480 tokens</em>
        </div>
        <div>
          <span>REPAIR ATTEMPTS</span>
          <strong>1 / 3</strong>
          <em>attempt 1 failed · 2 passed</em>
        </div>
        <div>
          <span>RECORDS AT PARITY</span>
          <strong>{state.parityAchieved ? '8 / 8' : '0 / 8'}</strong>
          <em>byte-identical</em>
        </div>
      </div>

      <div className="review-grid">
        <div className="stack">
          <Panel
            title="Change set"
            meta="ACCEPT OR REJECT EACH ITEM"
            action={
              <button className="btn btn-outline sm" onClick={acceptAll} disabled={!state.parityAchieved}>
                ACCEPT ALL
              </button>
            }
          >
            <div className="change-list">
              {REVIEW_ITEMS.map((item) => {
                const decision = state.decisions[item.id];
                return (
                  <div
                    key={item.id}
                    className={`change-card is-${decision}${selected === item.id ? ' is-selected' : ''}`}
                  >
                    <button className="cc-main" onClick={() => setSelected(item.id)}>
                      <span className="cc-id">{item.id}</span>
                      <span className="cc-copy">
                        <strong>{item.title}</strong>
                        <em>{item.area}</em>
                        <span className="cc-meta">
                          <span className={`cc-risk risk-${item.risk}`}>{RISK_LABEL[item.risk]}</span>
                          <span>COBOL {item.cobolLines}</span>
                          <span>PY {item.pythonLines}</span>
                          {item.requiresHuman ? <span className="cc-human">HUMAN REQUIRED</span> : null}
                        </span>
                      </span>
                    </button>
                    <div className="cc-actions">
                      <button
                        className={`dec-btn accept${decision === 'accepted' ? ' is-on' : ''}`}
                        onClick={() => setDecision(item.id, 'accepted')}
                        aria-pressed={decision === 'accepted'}
                      >
                        <Glyph name="check" size={11} /> ACCEPT
                      </button>
                      <button
                        className={`dec-btn reject${decision === 'rejected' ? ' is-on' : ''}`}
                        onClick={() => setDecision(item.id, 'rejected')}
                        aria-pressed={decision === 'rejected'}
                      >
                        <Glyph name="close" size={10} /> REJECT
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="change-foot">
              <span>
                <Glyph name="warn" size={12} /> Rejecting any change blocks approval until it is revised and re-verified.
              </span>
              <span>
                {accepted} accepted · {rejected} rejected · {pending} pending
              </span>
            </div>
          </Panel>

          <Panel
            title={current.title}
            meta={current.area.toUpperCase()}
            action={<Chip tone={current.risk === 'high' ? 'err' : 'warn'}>{RISK_LABEL[current.risk]}</Chip>}
          >
            <p className="review-note">{current.note}</p>
            <div className="review-code-grid">
              <div>
                <span className="mono-label">COBOL {current.cobolLines}</span>
                <CodeBlock code={cobolExcerpt} language="cobol" startLine={cobolStart} highlight={cobolMarks} maxHeight={230} />
              </div>
              <div>
                <span className="mono-label">PYTHON {current.pythonLines}</span>
                <CodeBlock code={pyExcerpt} language="python" startLine={pyStart} highlight={pyMarks} maxHeight={230} />
              </div>
            </div>
            <div className="review-evidence">
              <div>
                <span>EVIDENCE</span>
                <p>
                  Record <code>{DEFECT.record}</code> · field <code>{DEFECT.field}</code> · bytes{' '}
                  {DEFECT.byteOffset}–{DEFECT.byteOffset + DEFECT.byteLength - 1} · COBOL{' '}
                  <code>{DEFECT.cobol}</code> vs Python <code>{DEFECT.corrected}</code> after repair.
                </p>
              </div>
              <div>
                <span>RESIDUAL RISK</span>
                <p>{current.note}</p>
              </div>
            </div>
          </Panel>
        </div>

        <aside className="stack">
          <div className="rail-card">
            <span className="rail-kicker">APPROVAL REQUIREMENTS</span>
            <ul className="req-list">
              {requirementList.map((req) => (
                <li key={req.label} className={req.ok ? 'is-ok' : 'is-pending'}>
                  <Glyph name={req.ok ? 'check' : 'warn'} size={13} />
                  <div>
                    <strong>{req.label}</strong>
                    <em>{req.detail}</em>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="rail-card">
            <span className="rail-kicker">REVIEWER</span>
            <label className="field">
              <span className="field-label">IDENTITY (REQUIRED)</span>
              <input
                value={state.settings.reviewer}
                onChange={(event) => updateSettings({ reviewer: event.target.value })}
                placeholder="name@bank.example"
              />
            </label>
            <p className="rail-note">
              Recorded verbatim in the audit trail. No approval can be issued anonymously or by the model.
            </p>

            <label className="field">
              <span className="field-label">REJECTION NOTE</span>
              <textarea
                rows={3}
                value={state.rejectionNote}
                onChange={(event) => setRejectionNote(event.target.value)}
                placeholder="What must change before re-review?"
              />
            </label>

            <div className="decision-actions">
              <button className="btn btn-red full" onClick={approve} disabled={!canApprove}>
                <Glyph name="check" size={13} /> APPROVE CANDIDATE
              </button>
              {!canApprove ? (
                <p className="decision-reason">
                  {!state.parityAchieved
                    ? 'Blocked: no verified parity for this session.'
                    : rejected
                      ? 'Blocked: a rejected change must be revised and re-verified.'
                      : pending
                        ? `Blocked: ${pending} change${pending > 1 ? 's' : ''} still pending review.`
                        : 'Blocked: record your reviewer identity.'}
                </p>
              ) : (
                <p className="decision-reason is-ready">
                  All requirements met. Approval is recorded with this run's evidence.
                </p>
              )}
              {confirmReject ? (
                <div className="reject-confirm">
                  <p>Reject candidate v2 and hold the module for revision?</p>
                  <button
                    className="btn btn-outline sm"
                    onClick={() => {
                      reject(state.rejectionNote);
                      setConfirmReject(false);
                    }}
                  >
                    CONFIRM REJECTION
                  </button>
                  <button className="link-btn" onClick={() => setConfirmReject(false)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  className="btn btn-ghost full"
                  onClick={() => {
                    if (!state.parityAchieved) {
                      toast('Nothing to reject yet — run verification first.', 'warn');
                      return;
                    }
                    setConfirmReject(true);
                  }}
                >
                  REJECT AND HOLD
                </button>
              )}
            </div>
          </div>

          <div className="rail-card signoff-card">
            <span className="rail-kicker">SIGN-OFF CERTIFICATE</span>
            <label className="field">
              <span className="field-label">REVIEWER ROLE</span>
              <select
                value={role}
                onChange={(event) => {
                  setRole(event.target.value);
                  updateSettings({ reviewerRole: event.target.value });
                }}
              >
                <option>Senior engineer</option>
                <option>Technical lead</option>
                <option>Compliance reviewer</option>
                <option>Platform architect</option>
              </select>
            </label>
            <button
              className={`attest${attested ? ' is-on' : ''}`}
              onClick={() => setAttested(!attested)}
              aria-pressed={attested}
            >
              <Glyph name="check" size={12} />
              I attest this evidence matches the reviewed candidate.
            </button>
            <button
              className="btn btn-outline sm full"
              disabled={!attested || !state.settings.reviewer.trim()}
              onClick={() => exportCertificate(role)}
            >
              <Glyph name="download" size={12} /> DOWNLOAD CERTIFICATE
            </button>
            <p className="rail-note">JSON · SHA-256 hashes · repair log · ROI strip.</p>
          </div>

          <div className="rail-card rail-warn">
            <span className="rail-kicker">
              <Glyph name="lock" size={12} /> SECURITY SENSITIVE
            </span>
            <ul className="rail-list">
              <li>Decimal rounding affects statutory payroll figures.</li>
              <li>Blank-line handling differs from COBOL semantics.</li>
              <li>Approval does not assert equivalence beyond executed inputs.</li>
            </ul>
            <DemoTag>Demonstration approval flow</DemoTag>
          </div>
        </aside>
      </div>
    </div>
  );
}
