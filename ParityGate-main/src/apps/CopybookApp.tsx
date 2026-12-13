import { useState } from 'react';
import { COPYBOOK, COPYBOOK_FIELDS, MODULE } from '../data/demo';
import { usePg } from '../state/store';
import CodeBlock from '../components/CodeBlock';
import Glyph from '../components/Glyph';
import { Chip, Eyebrow, MetaRow, Panel, SectionHead } from '../components/ui';

const SAMPLE = `${'000003'.padEnd(6)}${'P. RAGHAVAN'.padEnd(20)}${'01070'}${'00500'}${'FIN1'}A`;

const PYTHON_SLICE: Record<string, string> = {
  'EMP-ID': "line[0:6].strip()",
  'EMP-NAME': "line[6:26].rstrip()",
  'EMP-HOURS': 'Decimal(line[26:31]) / 100',
  'EMP-RATE': 'Decimal(line[31:36]) / 100',
  'EMP-DEPT': 'line[36:40].strip()',
  'EMP-STATUS': 'line[40:41].strip()',
};

const hex = (slice: string) =>
  Array.from(slice)
    .map((char) => char.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase())
    .join(' ');

export default function CopybookApp() {
  const { openApp } = usePg();
  const [selected, setSelected] = useState('EMP-HOURS');
  const field = COPYBOOK_FIELDS.find((f) => f.name === selected) ?? COPYBOOK_FIELDS[0];
  const raw = SAMPLE.slice(field.offset, field.offset + field.length);

  return (
    <div className="surface-pad">
      <header className="surface-head compact">
        <div>
          <Eyebrow red>COPYBOOK INSPECTOR · BYTE EXACT</Eyebrow>
          <h1>Every field has an address.</h1>
          <p className="surface-lede">
            Offsets come from the copybook, not from the generated code. Click a field to see its bytes.
          </p>
        </div>
        <div className="surface-head-side">
          <Chip tone="neutral">41-BYTE RECORD</Chip>
          <MetaRow
            items={[
              ['COPYBOOK', MODULE.copybook],
              ['FIELDS', String(COPYBOOK_FIELDS.length)],
              ['RECORDS', String(MODULE.records)],
              ['FORMAT', 'line sequential'],
            ]}
          />
        </div>
      </header>

      <Panel title="Field map" meta="CLICK A FIELD TO INSPECT ITS BYTES">
        <div className="cb-ruler" role="group" aria-label="Copybook field byte ruler">
          {COPYBOOK_FIELDS.map((item) => (
            <button
              key={item.name}
              className={`cb-seg${item.name === selected ? ' is-active' : ''} kind-${item.kind}`}
              style={{ flexGrow: item.length }}
              onClick={() => setSelected(item.name)}
              title={`${item.name} · offset ${item.offset} · ${item.length} bytes`}
            >
              <span>{item.name}</span>
              <em>{item.length}B</em>
            </button>
          ))}
        </div>
        <div className="cb-scale" aria-hidden="true">
          {Array.from({ length: 9 }).map((_, index) => (
            <span key={index}>{String(index * 5).padStart(2, '0')}</span>
          ))}
        </div>

        <div className="cb-detail">
          <div>
            <span className="mono-label">FIELD</span>
            <h3>{field.name}</h3>
            <Chip tone={field.kind === 'decimal' ? 'warn' : field.kind === 'flag' ? 'err' : 'neutral'}>
              {field.pic}
            </Chip>
            <p className="rail-note">{field.note}</p>
          </div>
          <div>
            <span className="mono-label">OFFSET / LENGTH</span>
            <strong className="cb-big">
              {field.offset}–{field.offset + field.length - 1}
            </strong>
            <span className="mono-label">SAMPLE SLICE</span>
            <code className="cb-code">{raw.replace(/ /g, '·')}</code>
            <span className="mono-label">HEX BYTES</span>
            <code className="cb-code">{hex(raw)}</code>
          </div>
          <div>
            <span className="mono-label">COBOL PIC RULE</span>
            <p className="rail-note">
              {field.kind === 'decimal'
                ? 'Implied decimal · V is not stored. Two decimal places, display numeric.'
                : field.kind === 'flag'
                  ? 'Single character · A = active, T = terminated.'
                  : 'Fixed-width alphanumeric · space padded.'}
            </p>
            <span className="mono-label">PYTHON READ</span>
            <code className="cb-code">{PYTHON_SLICE[field.name]}</code>
          </div>
        </div>
      </Panel>

      <div className="grid-2">
        <Panel title="PAYROLL.cpy" meta="FIXED WIDTH · 41 BYTES">
          <CodeBlock code={COPYBOOK} language="cobol" maxHeight={280} />
        </Panel>
        <Panel title="Fixed-width hazards" meta="WHAT BREAKS TRANSLATIONS">
          <ul className="rail-list roomy">
            <li>Implied decimals: never parse PIC 9(03)V99 as a float.</li>
            <li>Space padding shifts offsets if trimmed in the wrong order.</li>
            <li>COMP-3 fields arrive packed, not as ASCII digits.</li>
            <li>Record width is contractual: 41 bytes, not trimmed length.</li>
          </ul>
          <button className="link-arrow" onClick={() => openApp('parity')}>
            See byte-level parity <Glyph name="arrow" size={13} />
          </button>
        </Panel>
      </div>

      <section className="block">
        <SectionHead title="Field layout" right={<span className="showing">6 FIELDS · 41 BYTES</span>} />
        <div className="data-table">
          <div className="dt-head">
            <span>FIELD</span>
            <span>PICTURE</span>
            <span>OFFSET</span>
            <span>LEN</span>
            <span>KIND</span>
            <span>NOTE</span>
          </div>
          {COPYBOOK_FIELDS.map((item) => (
            <button
              key={item.name}
              className={`dt-row is-button${item.name === selected ? ' is-selected' : ''}`}
              onClick={() => setSelected(item.name)}
            >
              <span className="mono">{item.name}</span>
              <span className="mono">{item.pic}</span>
              <span className="mono">{String(item.offset).padStart(2, '0')}</span>
              <span className="mono">{item.length}</span>
              <span className={`dt-${item.kind === 'decimal' ? 'warn' : item.kind === 'flag' ? 'fail' : 'dim'}`}>
                {item.kind}
              </span>
              <span className="dt-dim">{item.note}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
