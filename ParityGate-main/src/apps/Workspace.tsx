import { useRef, useState } from 'react';
import { MODULE, WORKFLOW, COSTINGS, PY_VERSION_LABEL } from '../data/demo';
import { usePg, gateStatus } from '../state/store';
import Glyph from '../components/Glyph';
import { Chip, DemoTag, Field, MetaRow, Panel, Stat, Terminal, Toggle, Eyebrow, SectionHead } from '../components/ui';

const TARGETS = ['Python 3.11 (typed)'];
const MODELS = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'];

export default function Workspace() {
  const {
    state,
    runDemo,
    resetRun,
    addUpload,
    setSource,
    updateSettings,
    translateWithGemini,
    openApp,
  } = usePg();
  const [tab, setTab] = useState<'upload' | 'editor'>('upload');
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const gate = gateStatus(state);
  const edited = state.source.trim() !== '';

  const onFiles = (files: FileList | null) => {
    if (!files) return;
    Array.from(files).forEach((file) => addUpload(file.name, file.size));
  };

  const doneCount = Object.values(state.steps).filter((s) => s === 'done').length;

  return (
    <div className="surface-pad workspace">
      <header className="surface-head">
        <div>
          <Eyebrow red>RUN 2481 · MODERNIZATION WORKSPACE</Eyebrow>
          <h1>
            Configure the module.
            <br />
            Then let the gate do the arguing.
          </h1>
          <ul className="brief-list">
            <li>Register COBOL, copybook and dataset.</li>
            <li>Choose the target language and model.</li>
            <li>Output stays untrusted until bytes match.</li>
          </ul>
        </div>
        <div className="surface-head-side">
          <span className={`big-gate gate-${gate.tone}`}>
            <i />
            <span>PARITY GATE</span>
            <strong>{gate.label}</strong>
          </span>
          <div className="head-actions">
            <button className="btn btn-red" onClick={runDemo} disabled={state.running}>
              <Glyph name="play" size={12} /> {state.running ? 'PIPELINE RUNNING' : 'RUN PIPELINE'}
            </button>
            <button className="btn btn-outline" onClick={resetRun} disabled={state.running}>
              Reset run
            </button>
          </div>
        </div>
      </header>

      <div className="workspace-grid">
        <div className="ws-main">
          <Panel
            title="Artefacts"
            meta={`${state.uploads.length} REGISTERED`}
            action={
              <div className="seg-control">
                <button className={tab === 'upload' ? 'is-active' : ''} onClick={() => setTab('upload')}>
                  Upload
                </button>
                <button className={tab === 'editor' ? 'is-active' : ''} onClick={() => setTab('editor')}>
                  Paste source
                </button>
              </div>
            }
          >
            {tab === 'upload' ? (
              <>
                <div
                  className={`dropzone${drag ? ' is-drag' : ''}`}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setDrag(true);
                  }}
                  onDragLeave={() => setDrag(false)}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDrag(false);
                    onFiles(event.dataTransfer.files);
                  }}
                  onClick={() => fileRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') fileRef.current?.click();
                  }}
                >
                  <input
                    ref={fileRef}
                    type="file"
                    multiple
                    className="sr-only"
                    onChange={(event) => onFiles(event.target.files)}
                  />
                  <span className="dz-icon">
                    <Glyph name="upload" size={20} />
                  </span>
                  <span className="dz-copy">
                    <strong>Drop COBOL, copybooks or test data</strong>
                    <em>.cbl · .cob · .cpy · .dat — or click to browse this device</em>
                  </span>
                  <span className="dz-cta">SELECT FILES</span>
                </div>

                <div className="file-table">
                  <div className="ft-head">
                    <span>FILE</span>
                    <span>KIND</span>
                    <span>FORMAT</span>
                    <span>SIZE</span>
                    <span>STATUS</span>
                  </div>
                  {state.uploads.map((file) => (
                    <div className="ft-row" key={`${file.name}-${file.size}`}>
                      <span className="ft-name">
                        <Glyph name="code" size={13} /> {file.name}
                      </span>
                      <span>{file.kind}</span>
                      <span className="ft-dim">{file.format}</span>
                      <span className="ft-dim">{file.size}</span>
                      <span className="ft-status">
                        <i /> {file.status}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="panel-note">
                  <Glyph name="lock" size={12} /> Files are held in this browser session for the demonstration.
                  Server-side ingestion and GnuCOBOL compilation are represented by recorded run output.
                </p>
              </>
            ) : (
              <div className="editor-pane">
                <div className="editor-bar">
                  <span className="editor-file">PAYROLL-CALC.cbl</span>
                  <span className="editor-state">{edited ? 'EDITED · NOT YET REGISTERED' : 'SAMPLE SOURCE'}</span>
                  <button className="link-btn" onClick={() => setSource('')}>
                    Clear
                  </button>
                </div>
                <textarea
                  className="source-editor"
                  spellCheck={false}
                  value={state.source}
                  onChange={(event) => setSource(event.target.value)}
                  aria-label="COBOL source editor"
                />
                <div className="editor-foot">
                  <span>{state.source.split('\n').length} lines · fixed format · ASCII</span>
                  <div>
                    <button className="btn btn-outline sm" onClick={() => openApp('source')}>
                      Open viewer
                    </button>
                    <button
                      className="btn btn-red sm"
                      onClick={() => {
                        addUpload('PASTED-SOURCE.cbl', state.source.length);
                        openApp('source');
                      }}
                    >
                      Register source
                    </button>
                  </div>
                </div>
              </div>
            )}
          </Panel>

          <Panel
            title="Modernization configuration"
            meta="TARGET · MODEL · GUARDRAILS"
            action={<span className="panel-tag">UNTRUSTED UNTIL VERIFIED</span>}
          >
            <div className="config-grid">
              <Field label="Target language" hint="Additional targets are not enabled in this build.">
                <select value={TARGETS[0]} disabled>
                  {TARGETS.map((target) => (
                    <option key={target}>{target}</option>
                  ))}
                </select>
              </Field>
              <Field label="Translation model" hint={state.gemini.mode === 'live' ? 'Server key detected.' : 'No server key: demonstration candidates.'}>
                <select
                  value={state.settings.model}
                  onChange={(event) => updateSettings({ model: event.target.value })}
                >
                  {MODELS.map((model) => (
                    <option key={model}>{model}</option>
                  ))}
                </select>
              </Field>
              <Field label="Temperature" hint="Lower values keep translations closer to the source.">
                <div className="range-row">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={state.settings.temperature}
                    onChange={(event) => updateSettings({ temperature: Number(event.target.value) })}
                  />
                  <span className="range-value">{state.settings.temperature.toFixed(2)}</span>
                </div>
              </Field>
              <Field label="Repair attempt ceiling" hint="Hard bound. The loop never exceeds three attempts.">
                <select
                  value={state.settings.maxRepairs}
                  onChange={(event) => updateSettings({ maxRepairs: Number(event.target.value) })}
                >
                  {[1, 2, 3].map((n) => (
                    <option key={n} value={n}>
                      {n} attempt{n > 1 ? 's' : ''}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="config-toggles">
              <Toggle
                checked={state.settings.strictBytes}
                onChange={(next) => updateSettings({ strictBytes: next })}
                label="Require byte-identical output"
                hint="Parity requires matching checksums, record counts and return codes."
              />
              <Toggle
                checked={state.settings.autoRepair}
                onChange={(next) => updateSettings({ autoRepair: next })}
                label="Automatic repair within the ceiling"
                hint="Repairs are proposed automatically. Approval is never automatic."
              />
            </div>
            <div className="config-actions">
              <button
                className="btn btn-outline"
                onClick={() => void translateWithGemini()}
                disabled={state.gemini.busy || state.running}
              >
                {state.gemini.busy ? <span className="spin dark" /> : <Glyph name="spark" size={13} />}
                {state.gemini.busy ? 'CALLING GEMINI…' : 'Translate with Gemini'}
              </button>
              <span className="config-note">
                {state.gemini.mode === 'live'
                  ? 'Requests are proxied server-side. The key never reaches this browser.'
                  : 'Demonstration mode: no server-side key. Sample candidates are labelled.'}
              </span>
            </div>
          </Panel>

          <Panel
            title="Pipeline"
            meta={`${doneCount} / 10 STEPS COMPLETE`}
            action={
              <span className={`run-state ${state.running ? 'is-running' : ''}`}>
                <i /> {state.running ? state.activity : state.activity}
              </span>
            }
          >
            <div className="pipeline">
              <div className="pipeline-track" aria-hidden="true">
                <span style={{ width: `${state.progress}%` }} />
              </div>
              <ol className="pipeline-steps">
                {WORKFLOW.map((step, index) => {
                  const stepState = state.steps[step.key];
                  return (
                    <li key={step.n} className={`ps step-${stepState}`}>
                      <span className="ps-num">{String(index + 1).padStart(2, '0')}</span>
                      <span className="ps-copy">
                        <strong>{step.title}</strong>
                        <em>{step.meta}</em>
                      </span>
                      <span className={`ps-state step-${stepState}`}>
                        {stepState === 'done'
                          ? 'DONE'
                          : stepState === 'active'
                            ? 'RUNNING'
                            : stepState === 'flagged'
                              ? 'FLAGGED'
                              : stepState === 'failed'
                                ? 'FAILED'
                                : 'PENDING'}
                      </span>
                      <button className="ps-open" onClick={() => openApp(step.app as never)} aria-label={`Open ${step.title}`}>
                        <Glyph name="arrow" size={13} />
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          </Panel>

          <Panel title="Live runner output" meta="STREAM · DEMONSTRATION" action={<Chip tone={state.gemini.mode === 'live' ? 'live' : 'demo'}>{state.gemini.mode === 'live' ? 'LIVE MODEL' : 'DEMO DATA'}</Chip>}>
            <Terminal lines={state.logs.slice(-14)} height={230} title="paritygate / runner" />
          </Panel>
        </div>

        <aside className="ws-rail">
          <div className="rail-card">
            <span className="rail-kicker">MODULE</span>
            <h3>{MODULE.name}</h3>
            <p className="rail-sub">{MODULE.plan}</p>
            <MetaRow
              items={[
                ['SOURCE', MODULE.file],
                ['COPYBOOK', MODULE.copybook],
                ['DATASET', MODULE.dataset],
                ['LINES', `${MODULE.lines} fixed-format`],
                ['RECORD', `${MODULE.width} bytes · ${MODULE.records} records`],
                ['TARGET', MODULE.target],
              ]}
            />
          </div>

          <div className="rail-card">
            <span className="rail-kicker">GATE STATUS</span>
            <div className={`rail-gate gate-${gate.tone}`}>
              <i />
              <strong>{gate.label}</strong>
              <span>
                {state.parityAchieved
                  ? 'Output bytes matched after Repair 01.'
                  : state.verdict === 'mismatch'
                    ? 'WS-TAX diverges at record 000003.'
                    : 'No verification evidence yet for this session.'}
              </span>
            </div>
            <div className="rail-mini">
              <Stat label="VERSION" value={PY_VERSION_LABEL[state.pythonVersion].split(' · ')[0]} note="candidate" />
              <Stat label="ATTEMPTS" value={`${state.attempts} / ${state.settings.maxRepairs}`} note="repair budget" />
              <Stat label="RECORDS" value="8 / 8" note="compared" />
            </div>
            <button className="link-arrow" onClick={() => openApp('parity')}>
              Inspect parity evidence <Glyph name="arrow" size={13} />
            </button>
          </div>

          <div className="rail-card">
            <span className="rail-kicker">RUN ECONOMICS</span>
            <MetaRow
              items={[
                ['TOKENS', COSTINGS.runTokens.toLocaleString()],
                ['EST. COST', COSTINGS.runCost],
                ['WALL CLOCK', COSTINGS.duration],
                ['MODEL', state.settings.model],
              ]}
            />
            <p className="rail-note">Illustrative accounting. Live calls report their own usage.</p>
          </div>

          <div className="rail-card rail-warn">
            <span className="rail-kicker">
              <Glyph name="warn" size={12} /> LIMITS
            </span>
            <ul className="rail-list">
              <li>Translation is a candidate, not a proof.</li>
              <li>Compilation alone is never reported as parity.</li>
              <li>Only sequential fixed-width batch logic is in scope.</li>
              <li>No universal equivalence guarantee is made.</li>
            </ul>
            <DemoTag>Recorded demo output</DemoTag>
          </div>
        </aside>
      </div>

      <section className="block">
        <SectionHead title="Module history" right={<button className="link-arrow" onClick={() => openApp('history')}>All runs <Glyph name="arrow" size={13} /></button>} />
        <div className="mini-history">
          {[
            ['RUN-2481', 'PAYROLL-CALC', 'in verification', '08 Dec 2026'],
            ['RUN-2479', 'INTEREST-ACCRUAL', 'approved', '05 Dec 2026'],
            ['RUN-2474', 'PREMIUM-RENEWAL', 'review required', '04 Dec 2026'],
          ].map(([id, name, status, date]) => (
            <button key={id} onClick={() => openApp('history')}>
              <span>{id}</span>
              <strong>{name}</strong>
              <em>{status}</em>
              <span>{date}</span>
              <Glyph name="arrow" size={13} />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
