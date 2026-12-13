import { useMemo, useState } from 'react';
import {
  COBOL_LINE_COUNT,
  COPYBOOK,
  COPYBOOK_FIELDS,
  DEFECT,
  MODULE,
  cobolLine,
} from '../data/demo';
import { pythonForVersion, usePg } from '../state/store';
import CodeBlock from '../components/CodeBlock';
import Glyph from '../components/Glyph';
import { Chip, Eyebrow, MetaRow, Panel, Stat } from '../components/ui';

const LOGIC = [
  { label: 'Read-until-EOF loop', needle: 'PERFORM UNTIL WS-EOF' },
  { label: 'Terminated employee short-circuit', needle: 'IF EMP-STATUS = "T"' },
  { label: 'Gross calculation', needle: 'COMPUTE WS-GROSS' },
  { label: 'Levied tax · ROUNDED', needle: 'COMPUTE WS-TAX' },
  { label: 'Net calculation', needle: 'COMPUTE WS-NET' },
  { label: 'Report record write', needle: 'WRITE REPORT-RECORD' },
];

export default function SourceApp() {
  const { state, setSourceLine, openApp } = usePg();
  const [tab, setTab] = useState<'fields' | 'copybook' | 'rules'>('fields');
  const selected = state.sourceLine;
  const python = pythonForVersion(state);

  const traced = useMemo(() => {
    if (!selected) return [] as Array<{ line: number; text: string }>;
    const token = `COBOL ${String(selected).padStart(4, '0')}`;
    return python
      .split('\n')
      .map((text, index) => ({ line: index + 1, text }))
      .filter((row) => row.text.includes(token));
  }, [python, selected]);

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>ORIGINAL · IMMUTABLE · COBOL</Eyebrow>
          <h1>Source, offsets and business rules.</h1>
          <p className="surface-lede">
            The original module is never rewritten. Select a line to see which generated statements claim to
            replace it and which copybook field an output byte belongs to.
          </p>
        </div>
        <div className="surface-head-side">
          <Chip tone="neutral">READ ONLY</Chip>
          <MetaRow
            items={[
              ['FILE', MODULE.file],
              ['LINES', String(Math.max(COBOL_LINE_COUNT, state.source.split('\n').length))],
              ['ENCODING', 'ASCII · fixed 80'],
              ['CHECKSUM', '6b91a4…'],
            ]}
          />
        </div>
      </header>

      <div className="split-64">
        <Panel
          title="PAYROLL-CALC.cbl"
          meta="FIXED FORMAT · IBM ENTERPRISE COBOL"
          action={
            <div className="seg-control">
              <button className="is-active">Source</button>
              <button onClick={() => openApp('python')}>Candidate</button>
            </div>
          }
        >
          <div className="code-toolbar">
            <span className="mono-label">SEQUENCE · A · B · INDICATOR</span>
            <span className="mono-label">
              {selected ? `LINE ${String(selected).padStart(4, '0')} SELECTED` : 'CLICK A LINE TO TRACE'}
            </span>
          </div>
          <CodeBlock
            code={state.source}
            language="cobol"
            highlight={selected ? [selected, DEFECT.cobolLine] : [DEFECT.cobolLine]}
            onLineClick={(line) => setSourceLine(line === selected ? null : line)}
            maxHeight={560}
          />
          <div className="code-legend">
            <span>
              <i className="lg-red" /> Selected line
            </span>
            <span>
              <i className="lg-amber" /> Line cited by the current candidate
            </span>
            <span>Sequence numbers preserved from the original listing.</span>
          </div>
        </Panel>

        <div className="stack">
          <div className="rail-card">
            <span className="rail-kicker">TRACE</span>
            <h3 className="rail-title">
              {selected ? `COBOL line ${String(selected).padStart(4, '0')}` : 'No line selected'}
            </h3>
            {selected ? (
              <>
                <pre className="trace-source">{state.source.split('\n')[selected - 1] ?? '—'}</pre>
                <span className="mono-label">GENERATED STATEMENTS CITING THIS LINE</span>
                {traced.length ? (
                  <ul className="trace-list">
                    {traced.map((row) => (
                      <li key={row.line}>
                        <span>{String(row.line).padStart(3, '0')}</span>
                        <code>{row.text.trim()}</code>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="rail-note">
                    No generated statement cites this line. Structural lines (divisions, paragraphs) are not
                    emitted one-to-one — this is a provenance gap worth reviewing.
                  </p>
                )}
              </>
            ) : (
              <p className="rail-note">
                Click any numbered line in the viewer. Traceability is statement-level, not decorative: every
                citation is a real COBOL line number.
              </p>
            )}
            {selected ? (
              <button className="link-arrow" onClick={() => openApp('python')}>
                Open candidate mapper <Glyph name="arrow" size={13} />
              </button>
            ) : null}
          </div>

          <div className="rail-card">
            <span className="rail-kicker">LOGIC MAP</span>
            <ul className="logic-list">
              {LOGIC.map((item) => {
                const line = cobolLine(item.needle);
                return (
                  <li key={item.label}>
                    <button onClick={() => setSourceLine(line === selected ? null : line)}>
                      <span>{String(line).padStart(4, '0')}</span>
                      <strong>{item.label}</strong>
                      {line === DEFECT.cobolLine ? <em>DEFECT</em> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>

      <div className="grid-3">
        <Panel title="Copybook fields" meta="PAYROLL.cpy" className="span-2">
          <div className="seg-control inline">
            {(['fields', 'copybook', 'rules'] as const).map((value) => (
              <button key={value} className={tab === value ? 'is-active' : ''} onClick={() => setTab(value)}>
                {value === 'fields' ? 'Field layout' : value === 'copybook' ? 'Raw copybook' : 'Business rules'}
              </button>
            ))}
          </div>
          {tab === 'fields' ? (
            <div className="data-table">
              <div className="dt-head">
                <span>FIELD</span>
                <span>PICTURE</span>
                <span>OFFSET</span>
                <span>LEN</span>
                <span>KIND</span>
                <span>NOTE</span>
              </div>
              {COPYBOOK_FIELDS.map((field) => (
                <div className="dt-row" key={field.name}>
                  <span className="mono">{field.name}</span>
                  <span className="mono">{field.pic}</span>
                  <span className="mono">{String(field.offset).padStart(2, '0')}</span>
                  <span className="mono">{field.length}</span>
                  <span>
                    <Chip tone={field.kind === 'decimal' ? 'warn' : field.kind === 'flag' ? 'red' : 'neutral'}>
                      {field.kind}
                    </Chip>
                  </span>
                  <span className="dt-dim">{field.note}</span>
                </div>
              ))}
            </div>
          ) : tab === 'copybook' ? (
            <CodeBlock code={COPYBOOK} language="cobol" maxHeight={260} />
          ) : (
            <ul className="rule-list">
              <li>
                <span>RULE 01</span>
                <p>
                  Gross pay for an active employee is <code>EMP-HOURS × EMP-RATE</code>, rounded on the implied
                  decimal field.
                </p>
              </li>
              <li>
                <span>RULE 02</span>
                <p>
                  A <code>5.00%</code> payroll levy is applied with COBOL <code>ROUNDED</code> semantics —
                  half-up, not banker's rounding.
                </p>
              </li>
              <li>
                <span>RULE 03</span>
                <p>
                  <code>EMP-STATUS = T</code> settles gross, levy and net to zero and does not increment the
                  processed count.
                </p>
              </li>
              <li>
                <span>RULE 04</span>
                <p>
                  Output is one 80-byte line per record, written in source order, with no header or trailer.
                </p>
              </li>
            </ul>
          )}
        </Panel>

        <div className="stack">
          <div className="rail-card">
            <span className="rail-kicker">STRUCTURE</span>
            <div className="rail-mini">
              <Stat label="DIVISIONS" value="4" />
              <Stat label="PARAGRAPHS" value={String(MODULE.paragraphs)} />
              <Stat label="COPYBOOKS" value="1" />
            </div>
            <ul className="struct-list">
              <li>
                <span>IDENTIFICATION</span>
                <em>3 statements</em>
              </li>
              <li>
                <span>ENVIRONMENT</span>
                <em>file control</em>
              </li>
              <li>
                <span>DATA</span>
                <em>FD + copybook</em>
              </li>
              <li>
                <span>PROCEDURE</span>
                <em>0000 · 2000 · 3000</em>
              </li>
            </ul>
          </div>
          <div className="rail-card">
            <span className="rail-kicker">RISK FLAGS</span>
            <ul className="rail-list">
              <li>Implied-decimal arithmetic — never represent as float.</li>
              <li>Half-up rounding at a half-cent boundary.</li>
              <li>Terminated-employee branch has one sample record.</li>
            </ul>
            <button className="link-arrow" onClick={() => openApp('parity')}>
              See field evidence <Glyph name="arrow" size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
