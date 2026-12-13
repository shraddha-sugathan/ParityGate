import { useMemo, useState } from 'react';
import {
  COBOL_EXECUTION,
  COBOL_OUTPUT,
  DEFECT,
  PYTHON_OUTPUT_V1,
  PYTHON_OUTPUT_V2,
  PYTHON_EXECUTION_V1,
  PYTHON_EXECUTION_V2,
  type OutputRow,
} from '../data/demo';
import { usePg, gateStatus } from '../state/store';
import Glyph from '../components/Glyph';
import { Chip, DemoTag, Eyebrow, GateStamp, MetaRow, Panel, SectionHead, Stat } from '../components/ui';

const fmt = (row: OutputRow) =>
  `${row.id.padStart(6)} ${row.name.padEnd(20)}${row.gross.padStart(10)}${row.tax.padStart(10)}${row.net.padStart(10)}`.padEnd(80);

const REPORT_FIELDS = [
  { name: 'EMP-ID', offset: 0, len: 6, pic: 'X(06)', rule: 'Zero-padded employee key.' },
  { name: 'EMP-NAME', offset: 6, len: 20, pic: 'X(20)', rule: 'Space padded, uppercase.' },
  { name: 'WS-GROSS', offset: 27, len: 10, pic: '9(7)V99', rule: 'Rounded gross · COBOL ROUNDED.' },
  { name: 'WS-TAX', offset: 37, len: 10, pic: '9(7)V99', rule: '5.00% levy · half-up at .xx5.' },
  { name: 'WS-NET', offset: 47, len: 10, pic: '9(7)V99', rule: 'Gross minus rounded levy.' },
];

const hex = (slice: string) =>
  Array.from(slice)
    .map((char) => char.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase())
    .join(' ');

function ByteLine({ text, highlight, tone }: { text: string; highlight: [number, number]; tone: 'base' | 'candidate' }) {
  return (
    <div className={`byte-line byte-${tone}`}>
      {Array.from(text).map((char, index) => {
        const inRange = index >= highlight[0] && index < highlight[1];
        return (
          <span key={index} className={inRange ? 'byte-hi' : ''}>
            {char === ' ' ? '\u00b7' : char}
          </span>
        );
      })}
    </div>
  );
}

export default function ParityApp() {
  const { state, openApp, runDemo, setSelectedRecord, requestGeminiRepair } = usePg();
  const gate = gateStatus(state);
  const candidateRows = state.pythonVersion === 2 ? PYTHON_OUTPUT_V2 : PYTHON_OUTPUT_V1;
  const candidateRun = state.pythonVersion === 2 ? PYTHON_EXECUTION_V2 : PYTHON_EXECUTION_V1;
  const selected = candidateRows.find((row) => row.id === state.selectedRecord) ?? candidateRows[2];
  const cobolSelected = COBOL_OUTPUT.find((row) => row.id === selected.id) ?? COBOL_OUTPUT[2];
  const mismatches = candidateRows.filter((row) => !row.match).length;
  const [scope, setScope] = useState<'all' | 'diff'>('all');
  const [byteField, setByteField] = useState('WS-TAX');
  const activeField = REPORT_FIELDS.find((field) => field.name === byteField) ?? REPORT_FIELDS[3];
  const cobolSlice = fmt(cobolSelected).slice(activeField.offset, activeField.offset + activeField.len);
  const pythonSlice = fmt(selected).slice(activeField.offset, activeField.offset + activeField.len);

  const rows = useMemo(
    () => (scope === 'diff' ? candidateRows.filter((row) => !row.match) : candidateRows),
    [candidateRows, scope],
  );

  const fieldRows = [
    { name: 'EMP-ID', offset: 0, len: 6, cobol: cobolSelected.id, py: selected.id },
    { name: 'EMP-NAME', offset: 6, len: 20, cobol: cobolSelected.name, py: selected.name },
    { name: 'WS-GROSS', offset: 27, len: 10, cobol: cobolSelected.gross, py: selected.gross },
    { name: 'WS-TAX', offset: DEFECT.byteOffset, len: DEFECT.byteLength, cobol: cobolSelected.tax, py: selected.tax },
    { name: 'WS-NET', offset: 47, len: 10, cobol: cobolSelected.net, py: selected.net },
  ];

  return (
    <div className="surface-pad">
      <header className="surface-head parity-head">
        <div>
          <Eyebrow red>PARITY VERIFICATION · RAW BYTES</Eyebrow>
          <h1>The gate that says no.</h1>
          <p className="surface-lede">
            Checksums first, then record counts, then field values at copybook offsets. Compilation is not
            evidence. A clean exit is not evidence. Only matching output bytes are.
          </p>
        </div>
        <GateStamp label={gate.label} tone={gate.tone} />
      </header>

      {state.verdict === 'pending' ? (
        <div className="banner banner-neutral">
          <Glyph name="warn" size={15} />
          <div>
            <strong>No session verification yet.</strong>
            <span>
              The evidence below is the recorded demonstration run that ships with this workspace. Run the
              pipeline to produce a verdict for this session.
            </span>
          </div>
          <button className="btn btn-outline sm" onClick={runDemo}>
            RUN PIPELINE
          </button>
        </div>
      ) : null}

      <div className="parity-stats">
        <Stat label="RECORDS COMPARED" value="8 / 8" note="fixed-width" />
        <Stat
          label="MISMATCHES"
          value={String(mismatches)}
          note={mismatches ? 'record 000003 · 2 fields' : 'byte-identical output'}
          tone={mismatches ? 'err' : 'ok'}
        />
        <Stat label="OUTPUT BYTES" value="640" note="8 × 80 bytes" />
        <Stat
          label="CHECKSUM"
          value={candidateRun.checksum === COBOL_EXECUTION.checksum ? 'MATCH' : 'DIFFERS'}
          note={`${candidateRun.checksum.slice(0, 12)}…`}
          tone={candidateRun.checksum === COBOL_EXECUTION.checksum ? 'ok' : 'err'}
        />
        <Stat label="RETURN CODES" value="0 / 0" note="both runtimes" tone="ok" />
      </div>

      <div className="parity-grid">
        <Panel
          title="Record comparison"
          meta={`${mismatches === 0 ? 'ALL RECORDS MATCH' : `${mismatches} RECORD DIFFERS`}`}
          className="parity-table-panel"
          action={
            <div className="seg-control">
              <button className={scope === 'all' ? 'is-active' : ''} onClick={() => setScope('all')}>
                All records
              </button>
              <button className={scope === 'diff' ? 'is-active' : ''} onClick={() => setScope('diff')}>
                Differences only
              </button>
            </div>
          }
        >
          <div className="parity-table">
            <div className="pt-head">
              <span>REC</span>
              <span>EMPLOYEE</span>
              <span>GROSS</span>
              <span>TAX</span>
              <span>NET</span>
              <span>BYTE 37-46</span>
              <span>STATUS</span>
            </div>
            {rows.map((row) => {
              const base = COBOL_OUTPUT.find((r) => r.id === row.id)!;
              const differs = !row.match;
              return (
                <button
                  key={row.id}
                  className={`pt-row${differs ? ' is-diff' : ''}${selected.id === row.id ? ' is-selected' : ''}`}
                  onClick={() => setSelectedRecord(row.id)}
                >
                  <span className="mono">{row.id}</span>
                  <span>{row.name}</span>
                  {(['gross', 'tax', 'net'] as const).map((key) => (
                    <span className="pt-cell" key={key}>
                      <b className="mono">{base[key]}</b>
                      <em className={`mono${base[key] !== row[key] ? ' is-diff' : ''}`}>{row[key]}</em>
                    </span>
                  ))}
                  <span className={`mono pt-bytes${differs ? ' is-diff' : ''}`}>{row.tax}</span>
                  <span className={`pt-status${differs ? ' is-diff' : ''}`}>
                    <i /> {differs ? 'MISMATCH' : 'MATCH'}
                  </span>
                </button>
              );
            })}
            {scope === 'diff' && rows.length === 0 ? (
              <p className="pt-empty">
                <Glyph name="check" size={14} /> No differing records in this candidate. All 8 records match
                the COBOL baseline byte for byte.
              </p>
            ) : null}
          </div>
          <div className="pt-legend">
            <span>
              <i className="lg-grey" /> COBOL baseline
            </span>
            <span>
              <i className="lg-red" /> Python candidate
            </span>
            <span>Click a record to inspect field-level evidence.</span>
          </div>
        </Panel>

        <div className="stack">
          <div className="rail-card">
            <span className="rail-kicker">SELECTED RECORD</span>
            <h3 className="rail-title">
              {selected.id} · {selected.name}
            </h3>
            <div className="record-vals">
              {(['gross', 'tax', 'net'] as const).map((key) => {
                const base = cobolSelected[key];
                const value = selected[key];
                return (
                  <div key={key} className={base !== value ? 'is-diff' : ''}>
                    <span>{key.toUpperCase()}</span>
                    <strong>{base}</strong>
                    <em>{value}</em>
                  </div>
                );
              })}
            </div>
            <p className="rail-note">
              {selected.match
                ? 'Field values are identical at every copybook offset for this record.'
                : 'The levy was rounded through a binary float. Net inherits the error.'}
            </p>
          </div>

          <div className="rail-card">
            <span className="rail-kicker">CHECKSUMS</span>
            <div className="hash-row">
              <span>COBOL</span>
              <code>{COBOL_EXECUTION.checksum}</code>
            </div>
            <div className={`hash-row${candidateRun.checksum !== COBOL_EXECUTION.checksum ? ' is-diff' : ''}`}>
              <span>PYTHON</span>
              <code>{candidateRun.checksum}</code>
            </div>
            <div className="hash-meta">
              <Chip tone={candidateRun.checksum === COBOL_EXECUTION.checksum ? 'ok' : 'err'}>
                {candidateRun.checksum === COBOL_EXECUTION.checksum ? 'BYTE-IDENTICAL' : 'CHECKSUM DIVERGENCE'}
              </Chip>
              <span>sha256 · 640 bytes · 8 records</span>
            </div>
          </div>

          <div className="rail-card">
            <span className="rail-kicker">NEXT ACTION</span>
            <p className="rail-note">
              {mismatches
                ? 'Submit the mismatch evidence to Gemini. The repair loop is bounded at three attempts and reruns the full suite.'
                : 'Parity is established for this dataset. A named human still has to approve the candidate.'}
            </p>
            {mismatches ? (
              <button
                className="btn btn-red sm full"
                onClick={() => {
                  void requestGeminiRepair();
                  openApp('repair');
                }}
              >
                <Glyph name="repair" size={12} /> INVESTIGATE WITH GEMINI
              </button>
            ) : (
              <button className="btn btn-red sm full" onClick={() => openApp('review')}>
                <Glyph name="review" size={12} /> OPEN HUMAN REVIEW
              </button>
            )}
            <button className="link-arrow" onClick={() => openApp('repair')}>
              Repair history <Glyph name="arrow" size={13} />
            </button>
            <DemoTag>Recorded run · illustrative evidence</DemoTag>
          </div>
        </div>
      </div>

      <Panel
        title="Field-level evidence"
        meta={`RECORD ${selected.id} · OFFSET ${DEFECT.byteOffset} · LEN ${DEFECT.byteLength} · INPUT 344 B`}
        action={
          <Chip tone={selected.match ? 'ok' : 'err'}>
            {selected.match ? 'FIELDS AGREE' : '2 FIELDS DIFFER'}
          </Chip>
        }
      >
        <div className="data-table">
          <div className="dt-head">
            <span>FIELD</span>
            <span>OFFSET</span>
            <span>LEN</span>
            <span>COBOL</span>
            <span>PYTHON</span>
            <span>RESULT</span>
          </div>
          {fieldRows.map((field) => {
            const same = field.cobol === field.py;
            return (
              <div className={`dt-row${same ? '' : ' is-diff'}`} key={field.name}>
                <span className="mono">{field.name}</span>
                <span className="mono">{field.offset}</span>
                <span className="mono">{field.len}</span>
                <span className="mono">{field.cobol}</span>
                <span className={`mono${same ? '' : ' dt-fail'}`}>{field.py}</span>
                <span className={same ? 'dt-pass' : 'dt-fail'}>{same ? 'MATCH' : 'MISMATCH'}</span>
              </div>
            );
          })}
        </div>

        <div className="byte-head">
          <span className="mono-label">REPORT RECORD · 80 BYTES · CLICK A FIELD TO HIGHLIGHT</span>
          <span className="mono-label">RECORD {selected.id}</span>
        </div>
        <div className="cb-ruler is-report" role="group" aria-label="Report byte ruler">
          {REPORT_FIELDS.map((field) => (
            <button
              key={field.name}
              className={`cb-seg${byteField === field.name ? ' is-active' : ''}${field.name === 'WS-TAX' ? ' is-defect' : ''}`}
              style={{ flexGrow: field.len }}
              onClick={() => setByteField(field.name)}
              title={`${field.name} · bytes ${field.offset}–${field.offset + field.len - 1}`}
            >
              <span>{field.name}</span>
              <em>
                {field.offset}–{field.offset + field.len - 1}
              </em>
            </button>
          ))}
        </div>
        <div className="cb-scale" aria-hidden="true">
          {Array.from({ length: 9 }).map((_, index) => (
            <span key={index}>{String(index * 10).padStart(2, '0')}</span>
          ))}
        </div>
        <ByteLine
          text={fmt(cobolSelected)}
          highlight={[activeField.offset, activeField.offset + activeField.len]}
          tone="base"
        />
        <ByteLine
          text={fmt(selected)}
          highlight={[activeField.offset, activeField.offset + activeField.len]}
          tone="candidate"
        />
        <div className="cb-detail is-ruler">
          <div>
            <span className="mono-label">FIELD</span>
            <h3>{activeField.name}</h3>
            <Chip tone={activeField.name === 'WS-TAX' ? 'err' : 'neutral'}>{activeField.pic}</Chip>
            <p className="rail-note">{activeField.rule}</p>
          </div>
          <div>
            <span className="mono-label">BYTE RANGE</span>
            <strong className="cb-big">
              {activeField.offset}–{activeField.offset + activeField.len - 1}
            </strong>
            <span className="mono-label">HEX BYTES · CANDIDATE</span>
            <code className="cb-code">{hex(pythonSlice)}</code>
          </div>
          <div>
            <span className="mono-label">COBOL OUTPUT</span>
            <code className="cb-code">{cobolSlice.replace(/ /g, '·')}</code>
            <span className="mono-label">PYTHON OUTPUT</span>
            <code className={`cb-code${cobolSlice !== pythonSlice ? ' is-diff' : ''}`}>
              {pythonSlice.replace(/ /g, '·')}
            </code>
          </div>
        </div>
        <p className="panel-note">
          Spaces are rendered as <code>·</code>. WS-TAX is bytes 37–46: COBOL emits <code>2.68</code>, v1
          emits <code>2.67</code>. Offsets come from the copybook and report layout.
        </p>
      </Panel>

      <section className="block">
        <SectionHead
          title="Verdict contract"
          right={<span className="showing">NOTHING IS VERIFIED BY ASSERTION</span>}
        />
        <div className="contract-grid">
          {[
            ['Byte identity', 'sha256 of the complete output stream must match.'],
            ['Record parity', 'Record count and record ordering must match.'],
            ['Field parity', 'Every copybook field must match at its offset.'],
            ['Exit parity', 'Both implementations must return the same code.'],
            ['Human approval', 'A named reviewer must accept the candidate.'],
            ['Scope honesty', 'Parity holds for executed inputs, not all possible ones.'],
          ].map(([title, body]) => (
            <div className="contract-card" key={title}>
              <Glyph name="check" size={13} />
              <strong>{title}</strong>
              <p>{body}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
