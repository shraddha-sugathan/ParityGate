import { useState } from 'react';
import { usePg } from '../state/store';
import Glyph from '../components/Glyph';
import { Chip, DemoTag, Eyebrow, MetaRow, Panel, SectionHead, Stat } from '../components/ui';

const EMPTY = {
  name: '',
  kind: 'normal' as 'normal' | 'boundary' | 'edge',
  hours: '40.00',
  rate: '25.00',
  dept: 'FIN1',
  status: 'A' as 'A' | 'T',
  expected: '',
  expectation: '',
};

export default function TestsApp() {
  const { state, addTest, removeTest, updateTest, runDemo, addUpload, openApp, generateBoundaryCases } = usePg();
  const [draft, setDraft] = useState(EMPTY);
  const [editing, setEditing] = useState<string | null>(null);

  const counts = {
    total: state.tests.length,
    boundary: state.tests.filter((t) => t.kind === 'boundary').length,
    edge: state.tests.filter((t) => t.kind === 'edge').length,
    custom: state.tests.filter((t) => t.origin !== 'generated').length,
  };

  const submit = () => {
    if (!draft.name.trim() || !draft.expected.trim()) return;
    addTest({
      name: draft.name.trim(),
      kind: draft.kind,
      hours: draft.hours,
      rate: draft.rate,
      dept: draft.dept,
      status: draft.status,
      expected: draft.expected.trim(),
      expectation: draft.expectation.trim() || 'Added by reviewer',
    });
    setDraft(EMPTY);
  };

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>EVIDENCE · INPUT DATASETS</Eyebrow>
          <h1>Tests that try to break the translation.</h1>
          <p className="surface-lede">
            Cases are derived from the copybook: normal batches, boundary values at the implied-decimal edges,
            and the awkward records that expose float arithmetic. Inspect, edit, add or remove them before the
            suite runs.
          </p>
        </div>
        <div className="surface-head-side">
          <MetaRow
            items={[
              ['DATASET', 'EMPLOYEE.DAT'],
              ['RECORDS', String(state.tests.length)],
              ['TARGET', '8 / 8 executing'],
              ['ORIGIN', 'copybook + uploaded'],
            ]}
          />
          <DemoTag>Generated cases are sample data</DemoTag>
        </div>
      </header>

      <div className="test-stats">
        <Stat label="TOTAL CASES" value={String(counts.total)} note="in the active suite" />
        <Stat label="BOUNDARY" value={String(counts.boundary)} note="edge of PIC ranges" />
        <Stat label="EDGE" value={String(counts.edge)} note="short-circuit paths" />
        <Stat label="CUSTOM" value={String(counts.custom)} note="uploaded or manual" />
        <Stat label="LAST EXECUTION" value="8 / 8" note="records compared" tone="ok" />
      </div>

      <Panel
        title="Test suite"
        meta="EDITABLE · RE-RUNS THE FULL SET"
        action={
          <div className="panel-actions">
            <button className="btn btn-outline sm" onClick={generateBoundaryCases}>
              <Glyph name="spark" size={12} /> GENERATE BOUNDARY CASES
            </button>
            <label className="btn btn-outline sm file-btn">
              <Glyph name="upload" size={12} /> UPLOAD DATASET
              <input
                type="file"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) addUpload(file.name, file.size);
                }}
              />
            </label>
            <button className="btn btn-red sm" onClick={runDemo} disabled={state.running}>
              <Glyph name="play" size={11} /> RUN SUITE
            </button>
          </div>
        }
      >
        <div className="test-table">
          <div className="tt-head">
            <span>ID</span>
            <span>CASE</span>
            <span>KIND</span>
            <span>HOURS</span>
            <span>RATE</span>
            <span>DEPT</span>
            <span>STATUS</span>
            <span>EXPECTED · GROSS / TAX / NET</span>
            <span>ORIGIN</span>
            <span />
          </div>
          {state.tests.map((test) => (
            <div className="tt-wrap" key={test.id}>
              <div className={`tt-row${test.id === 'T-03' ? ' is-critical' : ''}${editing === test.id ? ' is-editing' : ''}`}>
                <span className="mono">{test.id}</span>
                <button className="tt-name" onClick={() => setEditing(editing === test.id ? null : test.id)}>
                  {test.name}
                  {test.id === 'T-03' ? <em>DEFECT TRAP</em> : null}
                </button>
                <span>
                  <Chip tone={test.kind === 'boundary' ? 'warn' : test.kind === 'edge' ? 'red' : 'neutral'}>
                    {test.kind}
                  </Chip>
                </span>
                <span className="mono">{test.hours}</span>
                <span className="mono">{test.rate}</span>
                <span className="mono">{test.dept}</span>
                <span className="mono">{test.status}</span>
                <span className="mono tt-expected">{test.expected}</span>
                <span className="tt-origin">{test.origin}</span>
                <span className="tt-actions">
                  <button
                    onClick={() => setEditing(editing === test.id ? null : test.id)}
                    aria-label={`Edit ${test.id}`}
                    title="Edit case"
                  >
                    <Glyph name="workspace" size={13} />
                  </button>
                  <button
                    onClick={() => removeTest(test.id)}
                    aria-label={`Remove ${test.id}`}
                    title="Remove case"
                    disabled={state.tests.length <= 1}
                  >
                    <Glyph name="close" size={12} />
                  </button>
                </span>
              </div>
              {editing === test.id ? (
                <div className="tt-editor">
                  <label>
                    <span>CASE NAME</span>
                    <input value={test.name} onChange={(e) => updateTest(test.id, { name: e.target.value })} />
                  </label>
                  <label>
                    <span>KIND</span>
                    <select
                      value={test.kind}
                      onChange={(e) => updateTest(test.id, { kind: e.target.value as typeof test.kind })}
                    >
                      <option value="normal">normal</option>
                      <option value="boundary">boundary</option>
                      <option value="edge">edge</option>
                    </select>
                  </label>
                  <label>
                    <span>HOURS</span>
                    <input value={test.hours} onChange={(e) => updateTest(test.id, { hours: e.target.value })} />
                  </label>
                  <label>
                    <span>RATE</span>
                    <input value={test.rate} onChange={(e) => updateTest(test.id, { rate: e.target.value })} />
                  </label>
                  <label>
                    <span>STATUS</span>
                    <select
                      value={test.status}
                      onChange={(e) => updateTest(test.id, { status: e.target.value as 'A' | 'T' })}
                    >
                      <option value="A">A · active</option>
                      <option value="T">T · terminated</option>
                    </select>
                  </label>
                  <label className="wide">
                    <span>EXPECTED · GROSS / TAX / NET</span>
                    <input value={test.expected} onChange={(e) => updateTest(test.id, { expected: e.target.value })} />
                  </label>
                  <button className="btn btn-red sm" onClick={() => setEditing(null)}>
                    DONE
                  </button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
        <p className="panel-note">
          <Glyph name="warn" size={12} /> Editing a case changes the expectation, not the COBOL baseline. Any
          edited case must be executed again before parity is re-declared.
        </p>
      </Panel>

      <div className="grid-2">
        <Panel title="Add a test case" meta="MANUAL INPUT">
          <div className="test-form">
            <label className="wide">
              <span>CASE NAME</span>
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                placeholder="e.g. Weekend overtime boundary"
              />
            </label>
            <label>
              <span>KIND</span>
              <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as typeof draft.kind })}>
                <option value="normal">normal</option>
                <option value="boundary">boundary</option>
                <option value="edge">edge</option>
              </select>
            </label>
            <label>
              <span>HOURS</span>
              <input value={draft.hours} onChange={(e) => setDraft({ ...draft, hours: e.target.value })} />
            </label>
            <label>
              <span>RATE</span>
              <input value={draft.rate} onChange={(e) => setDraft({ ...draft, rate: e.target.value })} />
            </label>
            <label>
              <span>DEPT</span>
              <input value={draft.dept} onChange={(e) => setDraft({ ...draft, dept: e.target.value })} />
            </label>
            <label>
              <span>STATUS</span>
              <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as 'A' | 'T' })}>
                <option value="A">A · active</option>
                <option value="T">T · terminated</option>
              </select>
            </label>
            <label className="wide">
              <span>EXPECTED · GROSS / TAX / NET</span>
              <input
                value={draft.expected}
                onChange={(e) => setDraft({ ...draft, expected: e.target.value })}
                placeholder="1000.00 / 50.00 / 950.00"
              />
            </label>
            <label className="wide">
              <span>WHY IT MATTERS</span>
              <input
                value={draft.expectation}
                onChange={(e) => setDraft({ ...draft, expectation: e.target.value })}
                placeholder="What behaviour should this prove?"
              />
            </label>
            <div className="form-foot">
              <span>New cases run with the next execution.</span>
              <button className="btn btn-red" onClick={submit} disabled={!draft.name.trim() || !draft.expected.trim()}>
                <Glyph name="plus" size={12} /> ADD CASE
              </button>
            </div>
          </div>
        </Panel>

        <Panel title="Coverage notes" meta="WHAT THE SUITE DOES NOT PROVE">
          <ul className="rail-list roomy">
            <li>Only 8 of the copybook's numeric boundaries are exercised. Values above 999.99 hours are out of scope.</li>
            <li>One terminated employee exists, so that branch is covered but not stress-tested.</li>
            <li>No malformed or short records are included. GnuCOBOL would fail; the candidate skips blank lines.</li>
            <li>Parity is established for this dataset, not for every possible input.</li>
          </ul>
          <div className="panel-actions">
            <button className="link-arrow" onClick={() => openApp('execute')}>
              Open execution evidence <Glyph name="arrow" size={13} />
            </button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
