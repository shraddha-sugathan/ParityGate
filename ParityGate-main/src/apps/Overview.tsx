import { useMemo, useState } from 'react';
import { BENCHMARK_ROWS, DEFECT, GATES, MODULE, WORKFLOW, DIFFERENTIATORS, COSTINGS } from '../data/demo';
import { usePg, gateStatus, STAGE_TONE } from '../state/store';
import Glyph from '../components/Glyph';
import { Chip, DemoTag, SectionHead, useClock, stamp } from '../components/ui';

const TAGS = ['ALL', 'TRANSLATE', 'EXECUTE', 'COMPARE', 'REPAIR', 'REVIEW', 'EVALUATE'];

const GATE_ICONS: Record<string, string> = {
  translate: 'python',
  execute: 'terminal',
  parity: 'gate',
  repair: 'repair',
  review: 'review',
  benchmarks: 'chart',
};

export default function Overview() {
  const { state, openApp, runDemo } = usePg();
  const [filter, setFilter] = useState('ALL');
  const now = useClock();
  const time = stamp(now);
  const gate = gateStatus(state);

  const gates = useMemo(
    () => (filter === 'ALL' ? GATES : GATES.filter((item) => item.tag === filter)),
    [filter],
  );

  return (
    <article className="overview">
      <section className="hero">
        <div className="hero-dither" aria-hidden="true">
          <i className="dither-blob" />
          <i className="dither-grid" />
          <i className="dither-slash" />
        </div>

        <div className="ov-meta">
          <div>
            <span>LOCATION :</span> MODERNIZATION FLOOR
            <br />
            <span>ESTATE :</span> BANKING BATCH · SYNTHETIC
          </div>
          <div className="ov-meta-mark" aria-hidden="true">
            ✳
          </div>
          <div>
            <span>TIME ZONE :</span> EASTERN STANDARD TIME
            <br />
            <span>LOCAL TIME :</span> {time.time} {time.seconds}
          </div>
        </div>

        <div className="transcript-line">
          <span>ENCRYPTED EVIDENCE : TRUE</span>
          <span>FROM : PARITYGATE / VERIFICATION LAYER</span>
        </div>

        <h1 className="hero-title">
          Others <mark>translate</mark> legacy code.
          <br />
          ParityGate <mark>proves</mark> it still
          <br />
          behaves the same.
        </h1>

        <div className="hero-lower">
          <ul className="hero-brief">
            <li>AI-assisted COBOL to typed Python modernization.</li>
            <li>Both implementations execute on identical input bytes.</li>
            <li>Raw-byte parity, bounded repair, human sign-off.</li>
          </ul>
          <div className="hero-actions">
            <button className="btn btn-red" onClick={() => openApp('workspace')}>
              Open workspace <Glyph name="arrow" size={14} />
            </button>
            <button className="btn btn-outline" onClick={runDemo} disabled={state.running}>
              <Glyph name="play" size={12} /> {state.running ? 'Pipeline running…' : 'Run demonstration'}
            </button>
            <span className={`hero-gate gate-${gate.tone}`}>
              <i /> {gate.label}
            </span>
          </div>
        </div>

        <div className="transcript-line is-foot">
          <span>--- BEGIN TRANSCRIPT ---</span>
          <span>SENT FROM A VERIFIED DEVICE</span>
        </div>

        <p className="hero-disclaimer">
          FIGURES ILLUSTRATE THE SYNTHETIC DEMONSTRATION SET — NOT A PRODUCTION MEASUREMENT
        </p>
        <div className="hero-stats">
          <div>
            <strong>12 / 12</strong>
            <span>SYNTHETIC MODULES AT BYTE PARITY</span>
          </div>
          <div>
            <strong>1,284</strong>
            <span>TEST RECORDS EXECUTED</span>
          </div>
          <div>
            <strong>3</strong>
            <span>REPAIR ATTEMPTS, MAXIMUM</span>
          </div>
          <div>
            <strong>100%</strong>
            <span>HUMAN APPROVAL REQUIRED</span>
          </div>
        </div>
      </section>

      <section className="block gates-block" id="gates">
        <SectionHead
          title="The Gates"
          right={
            <span className="showing">
              SHOWING <b>[{String(gates.length).padStart(2, '0')}]</b> OF{' '}
              <b>[{String(GATES.length).padStart(2, '0')}]</b> GATES
            </span>
          }
        />
        <div className="filter-row">
          <span className="filter-label">STAGES</span>
          <span className="filter-bar">|</span>
          <div className="filter-links">
            {TAGS.map((tag) => (
              <button
                key={tag}
                className={filter === tag ? 'is-active' : ''}
                onClick={() => setFilter(tag)}
              >
                {tag}
              </button>
            ))}
          </div>
        </div>

        <div className="gate-grid">
          {gates.map((item, index) => (
            <button key={item.id} className="gate-card" onClick={() => openApp(item.app as never)}>
              <span className={`gate-thumb tone-${item.tone}`}>
                <span className="gt-noise" aria-hidden="true" />
                <span className="gt-index">
                  [{String(GATES.findIndex((gateItem) => gateItem.id === item.id) + 1).padStart(2, '0')}]
                </span>
                <Glyph name={GATE_ICONS[item.id] ?? 'gate'} size={26} className="gt-glyph" />
                <span className="gt-stamp">{item.tag}</span>
              </span>
              <span className="gate-card-body">
                <span className="gate-tag">{item.tag}</span>
                <strong>{item.title}</strong>
                <span className="gate-copy">{item.body}</span>
                <span className="gate-foot">
                  <em>{item.meta}</em>
                  <Glyph name="arrow" size={13} />
                </span>
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="block defect-block">
        <SectionHead
          title="The Evidence"
          right={<DemoTag>Demonstration dataset</DemoTag>}
        />
        <div className="defect-panel">
          <div className="defect-head">
            <div>
              <span className="defect-kicker">RECORD {DEFECT.record} · {DEFECT.employee}</span>
              <h3>
                A single half-cent levy. One field. Two runtimes.
              </h3>
            </div>
            <span className="defect-pin">
              COPYBOOK OFFSET {DEFECT.byteOffset} · LEN {DEFECT.byteLength}
            </span>
          </div>

          <div className="defect-grid">
            <div className="defect-input">
              <span className="mono-label">INPUT</span>
              <p>{DEFECT.input}</p>
              <span className="mono-label">COBOL RULE</span>
              <p>{DEFECT.rule}</p>
              <span className="mono-label">ROOT CAUSE</span>
              <p>{DEFECT.cause}</p>
            </div>

            <div className="defect-values">
              <div className="dv">
                <span>ORIGINAL COBOL</span>
                <strong>{DEFECT.cobol}</strong>
                <em>COMPUTE ... ROUNDED</em>
              </div>
              <div className="dv is-bad">
                <span>PYTHON v1</span>
                <strong>{DEFECT.python}</strong>
                <em>float round() · MISMATCH</em>
              </div>
              <div className="dv is-good">
                <span>PYTHON v2 · REPAIRED</span>
                <strong>{DEFECT.corrected}</strong>
                <em>Decimal · ROUND_HALF_UP</em>
              </div>
            </div>
          </div>

          <div className="defect-foot">
            <p>
              <Glyph name="check" size={13} /> Repair 01 re-ran the entire suite: 8/8 records,
              640 bytes, checksum <code>9f2c41d8…</code> matched. Verification is executable, not narrative.
            </p>
            <button className="link-arrow" onClick={() => openApp('parity')}>
              Open the byte diff <Glyph name="arrow" size={13} />
            </button>
          </div>
        </div>
      </section>

      <section className="block workflow-block">
        <SectionHead
          title="The Workflow"
          right={
            <span className="showing">
              TEN STEPS · <b>9</b> AUTOMATED · <b>1</b> HUMAN
            </span>
          }
        />
        <ol className="workflow-list">
          {WORKFLOW.map((item) => (
            <li key={item.n} className={`accent-${STAGE_TONE[item.key]}`}>
              <button onClick={() => openApp(item.app as never)}>
                <span className="wf-num">[{item.n}]</span>
                <span className="wf-main">
                  <strong>{item.title}</strong>
                  <span className="wf-body">{item.body}</span>
                  <span className="wf-meta">
                    <span>{item.meta.toUpperCase()}</span>
                    <span className={`wf-state step-${state.steps[item.key]}`}>
                      {state.steps[item.key] === 'done'
                        ? 'COMPLETE'
                        : state.steps[item.key] === 'active'
                          ? 'IN PROGRESS'
                          : state.steps[item.key] === 'flagged'
                            ? 'FLAGGED'
                            : state.steps[item.key] === 'failed'
                              ? 'FAILED'
                              : 'PENDING'}
                    </span>
                  </span>
                </span>
                <span className="wf-go">
                  INSPECT <Glyph name="arrow" size={13} />
                </span>
              </button>
            </li>
          ))}
        </ol>
      </section>

      <section className="block differentiators-block">
        <SectionHead title="Why it is different" right={<span className="showing">SIX COMMITMENTS</span>} />
        <div className="diff-grid">
          {DIFFERENTIATORS.map((item) => (
            <div className="diff-card" key={item.n}>
              <span className="diff-num">{item.n}</span>
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="block benchmark-block">
        <SectionHead
          title="The Numbers"
          right={<DemoTag>Illustrative · 12 synthetic modules</DemoTag>}
        />
        <div className="bench-grid">
          <div className="bench-stats">
            <div>
              <span>OUTPUT PARITY · VERIFIED</span>
              <strong>100%</strong>
              <em>baseline 68.2%</em>
            </div>
            <div>
              <span>MANUAL FIXES PER MODULE</span>
              <strong>0.4</strong>
              <em>baseline 4.6</em>
            </div>
            <div>
              <span>ESTIMATED COST PER MODULE</span>
              <strong>$0.046</strong>
              <em>baseline $0.014 · ParityGate costs more</em>
            </div>
            <div>
              <span>MODEL CONFIGURATION</span>
              <strong>GEMINI 2.5</strong>
              <em>swappable provider layer</em>
            </div>
          </div>
          <div className="bench-table">
            <div className="bt-head">
              <span>METRIC</span>
              <span>SINGLE-SHOT</span>
              <span>PARITYGATE</span>
            </div>
            {BENCHMARK_ROWS.slice(0, 4).map((row) => (
              <div className="bt-row" key={row.metric}>
                <span>{row.metric}</span>
                <span className="bt-base">{row.baseline}</span>
                <span className="bt-pg">{row.paritygate}</span>
              </div>
            ))}
            <button className="link-arrow" onClick={() => openApp('benchmarks')}>
              Full benchmark dashboard <Glyph name="arrow" size={13} />
            </button>
          </div>
        </div>
        <p className="bench-note">
          Baseline = single-shot Gemini, no execution loop. Illustrative synthetic set, not a guarantee.
          Demo run used {COSTINGS.runTokens.toLocaleString()} tokens.
        </p>
      </section>

      <section className="block industries-block">
        <div className="ind-head">
          <span>BUILT FOR REGULATED ENGINEERING TEAMS</span>
          <span className="ind-index">[ 06 ]</span>
        </div>
        <div className="marquee">
          <div className="marquee-track">
            {[0, 1].map((pass) => (
              <span key={pass} aria-hidden={pass === 1}>
                BANKING / INSURANCE / PAYMENTS / IT SERVICES / CAPITAL MARKETS / PUBLIC SECTOR /
              </span>
            ))}
          </div>
        </div>
      </section>

      <section className="block cta-block">
        <div className="cta-copy">
          <span className="cta-kicker">PARITYGATE · VERIFIED MODERNIZATION</span>
          <h2>
            Others translate.
            <br />
            We <em>prove</em>.
          </h2>
          <p>
            Open the workspace and run a full COBOL-to-Python modernization with evidence attached to every
            claim.
          </p>
          <div className="cta-actions">
            <button className="btn btn-red" onClick={() => openApp('workspace')}>
              Start a modernization <Glyph name="arrow" size={14} />
            </button>
            <button className="btn btn-ghost" onClick={() => openApp('review')}>
              See a review gate
            </button>
          </div>
        </div>
        <div className="cta-side">
          <div className="cta-card">
            <span className="mono-label">CURRENT MODULE</span>
            <strong>{MODULE.file}</strong>
            <dl>
              <div>
                <dt>TARGET</dt>
                <dd>{MODULE.target}</dd>
              </div>
              <div>
                <dt>RECORDS</dt>
                <dd>{MODULE.records} · {MODULE.width} bytes</dd>
              </div>
              <div>
                <dt>REPAIR CEILING</dt>
                <dd>3 attempts</dd>
              </div>
              <div>
                <dt>MODEL</dt>
                <dd>{state.settings.model}</dd>
              </div>
            </dl>
            <span className={`cta-chip gate-${gate.tone}`}>
              <i /> {gate.label}
            </span>
          </div>
        </div>
      </section>

      <footer className="ov-footer">
        <div className="ov-footer-grid">
          <div>
            <span className="mono-label">ENCRYPTED MESSAGE :</span>
            <strong>TRUE</strong>
          </div>
          <div>
            <span className="mono-label">FROM :</span>
            <strong>PARITYGATE</strong>
          </div>
          <div>
            <span className="mono-label">SIGNAL STRENGTH :</span>
            <strong>STRONG</strong>
          </div>
          <div>
            <span className="mono-label">STATUS :</span>
            <strong>COMPLETE</strong>
          </div>
        </div>
        <div className="ov-footer-bottom">
          <span>© 2026 PARITYGATE · SYNTHETIC DEMONSTRATION ENVIRONMENT</span>
          <span>NO GUARANTEE OF UNIVERSAL EQUIVALENCE · HUMAN APPROVAL REQUIRED</span>
          <button onClick={() => openApp('logs')}>AUDIT TRAIL</button>
        </div>
      </footer>
    </article>
  );
}
